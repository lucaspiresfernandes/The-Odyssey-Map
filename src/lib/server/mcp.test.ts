import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { createGuest, registerUser, type User } from './auth';
import {
	campaignForAiKey,
	createCampaign,
	dropAiKey,
	joinCampaign,
	listCampaigns,
	makeAiKey,
	setDate,
	type Campaign
} from './campaigns';
import { openDb, type Db } from './db';
import { addToGallery, canLoadImage, hideInGallery, listGallery, newImageFile } from './gallery';
import { settled } from './preparing';
import { diskStorage, setStorage } from './storage';
import { MCP_VERSIONS, answerMcp, faultIn, type McpAnswer, type McpTable } from './mcp';
import { TOOLS } from './mcp-tools';
import { getMapSnapshot } from './queries';
import { ActionError, performReceived } from './world';
import type { Point } from '../shared/types';

let db: Db;
let owner: User;
let mira: User;
let campaign: Campaign;
let table: McpTable;

const SQUARE: Point[] = [
	[0.1, 0.1],
	[0.4, 0.1],
	[0.4, 0.4],
	[0.1, 0.4]
];

// Where the one picture a test lays under a map is kept: inside the project,
// like the tiles' own tests. See src/lib/server/tiles.test.ts.
const dataDir = resolve('node_modules', '.cache', `odyssey-mcp-test-${process.pid}`);

beforeAll(() => setStorage(diskStorage(dataDir)));

afterAll(() => {
	setStorage(undefined);
	rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

beforeEach(async () => {
	db = openDb(':memory:');
	owner = await registerUser(db, 'keeper', 'correct horse battery');
	campaign = createCampaign(db, owner, 'The Sunless Reach');
	mira = createGuest(db, 'Mira');
	joinCampaign(db, campaign.id, mira.id);
	// Let in as the endpoint lets an AI in, but for telling the table: there is none here.
	const { actor } = campaignForAiKey(db, makeAiKey(db, owner, campaign.id))!;
	table = {
		db,
		campaign,
		actor,
		perform: async (command) => performReceived(db, actor, command),
		setDate: async (date) => setDate(db, actor, date)
	};
});

let nextId = 1;

/** Sends one request, and returns what it was answered with. */
async function ask(method: string, params?: unknown): Promise<McpAnswer> {
	const answer = await answerMcp(table, { jsonrpc: '2.0', id: nextId++, method, params });
	return answer as McpAnswer;
}

/** Calls a tool, and returns what it said: read as JSON, unless it was refused. */
async function call(name: string, args: Record<string, unknown> = {}) {
	const answer = await ask('tools/call', { name, arguments: args });
	const said = answer.result as { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
	const text = said.content.find((part) => part.type === 'text')?.text ?? '';
	return {
		refused: said.isError === true,
		text,
		value: (said.isError ? null : JSON.parse(text)) as any,
		picture: said.content.find((part) => part.type === 'image')
	};
}

describe('the key an AI is let in with', () => {
	test('lets its holder in as the GM who owns the campaign', () => {
		const key = makeAiKey(db, owner, campaign.id);
		const letIn = campaignForAiKey(db, key)!;
		expect(letIn.campaign.id).toBe(campaign.id);
		expect(letIn.actor).toEqual({
			userId: owner.id,
			name: 'keeper',
			campaignId: campaign.id,
			role: 'gm'
		});
	});

	test('a new key takes the place of the one before, and dropping it lets nobody in', () => {
		const first = makeAiKey(db, owner, campaign.id);
		const second = makeAiKey(db, owner, campaign.id);
		expect(campaignForAiKey(db, first)).toBeNull();
		expect(campaignForAiKey(db, second)).not.toBeNull();
		dropAiKey(db, owner, campaign.id);
		expect(campaignForAiKey(db, second)).toBeNull();
	});

	test('no key is no way in: not an empty one, not a guess', () => {
		dropAiKey(db, owner, campaign.id);
		expect(campaignForAiKey(db, '')).toBeNull();
		expect(campaignForAiKey(db, 'x'.repeat(40))).toBeNull();
	});

	test('is the GM’s to make and to drop', () => {
		const refusal = (fn: () => unknown) => {
			try {
				fn();
			} catch (err) {
				if (err instanceof ActionError) return err.code;
				throw err;
			}
			return 'allowed';
		};
		expect(refusal(() => makeAiKey(db, mira, campaign.id))).toBe('forbidden');
		expect(refusal(() => dropAiKey(db, mira, campaign.id))).toBe('forbidden');
		expect(refusal(() => makeAiKey(db, owner, 'no-such-campaign'))).toBe('not_found');
	});

	test('only its GM is told that a campaign has one', () => {
		expect(listCampaigns(db, owner.id)[0].aiKey).toBe(true);
		expect(listCampaigns(db, mira.id)[0].aiKey).toBe(false);
		dropAiKey(db, owner, campaign.id);
		expect(listCampaigns(db, owner.id)[0].aiKey).toBe(false);
	});
});

describe('the protocol', () => {
	test('a client is greeted in the version it speaks, and told what this is', async () => {
		const { result } = await ask('initialize', {
			protocolVersion: '2025-03-26',
			capabilities: {},
			clientInfo: { name: 'test', version: '1' }
		});
		expect(result).toMatchObject({
			protocolVersion: '2025-03-26',
			capabilities: { tools: {} },
			serverInfo: { name: 'wayfinder' }
		});
		expect((result as { instructions: string }).instructions).toContain('The Sunless Reach');
	});

	test('a version it has never heard of is answered with its newest', async () => {
		const { result } = await ask('initialize', { protocolVersion: '2031-01-01' });
		expect((result as { protocolVersion: string }).protocolVersion).toBe(MCP_VERSIONS[0]);
	});

	test('a notice wants no answer, and a ping gets an empty one', async () => {
		expect(await answerMcp(table, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
		expect((await ask('ping')).result).toEqual({});
	});

	test('what is not a request is refused in JSON-RPC’s own numbers', async () => {
		expect(((await answerMcp(table, 'hello')) as McpAnswer).error?.code).toBe(-32600);
		expect(((await answerMcp(table, { id: 1, method: 'ping' })) as McpAnswer).error?.code).toBe(-32600);
		expect((await ask('resources/list')).error?.code).toBe(-32601);
		expect((await ask('tools/call', { name: 'burn_it_all' })).error?.code).toBe(-32602);
	});

	test('several messages at once are answered together, the notices among them not at all', async () => {
		const answers = await answerMcp(table, [
			{ jsonrpc: '2.0', id: 'a', method: 'ping' },
			{ jsonrpc: '2.0', method: 'notifications/initialized' },
			{ jsonrpc: '2.0', id: 'b', method: 'tools/list' }
		]);
		expect((answers as McpAnswer[]).map((answer) => answer.id)).toEqual(['a', 'b']);
	});

	test('every tool is listed with what it takes, and whether it only reads', async () => {
		const { tools } = (await ask('tools/list')).result as {
			tools: { name: string; inputSchema: Record<string, unknown>; annotations: Record<string, unknown> }[];
		};
		expect(tools.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
		for (const tool of tools) {
			expect(tool.inputSchema.type).toBe('object');
			expect(tool.inputSchema.additionalProperties).toBe(false);
		}
		const by = (name: string) => tools.find((tool) => tool.name === name)!;
		expect(by('get_map').annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
		expect(by('measure_distance').annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
		expect(by('create_marker').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
		expect(by('delete_marker').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
		expect(by('assign_region_images').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
		// A value that can be cleared says so the way JSON Schema does.
		const miles = (by('update_map').inputSchema.properties as Record<string, { type: unknown }>).miles;
		expect(miles.type).toEqual(['number', 'null']);
	});
});

describe('what a tool is sent', () => {
	test('is held to what the tool takes, and a fault is said so it can be put right', async () => {
		const spot = { mapId: campaign.rootMapId, title: 'The Drowned Bell', x: 0.5, y: 0.5 };
		expect((await call('create_marker', { ...spot, title: undefined })).text).toBe('`title` is missing.');
		expect((await call('create_marker', { ...spot, x: 1.5 })).text).toBe('`x` must be at most 1.');
		expect((await call('create_marker', { ...spot, type: 'castle' })).text).toStartWith(
			'`type` must be one of: quest, treasure'
		);
		// A marker has a title, not a name: the answer says what there is.
		const named = await call('create_marker', { ...spot, name: 'Bell' });
		expect(named.refused).toBe(true);
		expect(named.text).toStartWith('There is no `name` to give here. What can be given: mapId, type, title');
		// Nothing was placed by any of it.
		expect(getMapSnapshot(db, campaign.id, campaign.rootMapId, 'gm')!.markers).toEqual([]);
	});

	test('a list is checked all the way in', () => {
		const points = TOOLS.find((tool) => tool.name === 'create_region')!.input.properties!.points;
		expect(faultIn(SQUARE, points, '`points`')).toBeNull();
		expect(faultIn([[0, 0], [1, 1]], points, '`points`')).toBe('`points` must have at least 3 in it.');
		expect(faultIn([[0, 0], [1, 1], [0.5, 2]], points, '`points`')).toBe('`points`[2][1] must be at most 1.');
		expect(faultIn([[0, 0], [1, 1], 'here'], points, '`points`')).toBe('`points`[2] must be a list.');
	});
});

describe('reading a campaign', () => {
	test('get_campaign lists the maps from the first one inwards, and the players', async () => {
		const coast = await call('create_region', { mapId: campaign.rootMapId, name: 'Port Varr', points: SQUARE });
		await call('create_region', {
			mapId: coast.value.region.leadsTo,
			name: 'The Smugglers’ Cellar',
			points: SQUARE,
			kind: 'battle',
			hidden: true
		});
		await call('create_marker', { mapId: campaign.rootMapId, title: 'The Drowned Bell', x: 0.5, y: 0.5 });

		const { value } = await call('get_campaign');
		expect(value.campaign).toEqual({ name: 'The Sunless Reach', date: null });
		expect(value.players).toEqual([{ id: mira.id, name: 'Mira' }]);
		expect(value.maps).toMatchObject([
			{ id: campaign.rootMapId, name: 'The Sunless Reach', kind: 'world', path: [], markers: 1, regions: 1 },
			{ name: 'Port Varr', kind: 'world', path: ['The Sunless Reach'], regions: 1 },
			{
				name: 'The Smugglers’ Cellar',
				kind: 'battle',
				path: ['The Sunless Reach', 'Port Varr'],
				hiddenFromPlayers: true
			}
		]);
		expect(value.maps[1].hiddenFromPlayers).toBeUndefined();
	});

	test('get_map tells everything on a map, what is hidden included, each with its number', async () => {
		await call('create_marker', {
			mapId: campaign.rootMapId,
			type: 'quest',
			title: 'The Drowned Bell',
			description: 'It still rings at low tide.',
			x: 0.5,
			y: 0.5
		});
		await call('create_marker', {
			mapId: campaign.rootMapId,
			title: 'A cache under the pier',
			x: 0.05,
			y: 0.95,
			hidden: true,
			seenBy: [mira.id]
		});
		await call('create_region', { mapId: campaign.rootMapId, name: 'Port Varr', points: SQUARE, closed: true });

		const { value } = await call('get_map', { mapId: campaign.rootMapId });
		expect(value.map).toMatchObject({
			id: campaign.rootMapId,
			name: 'The Sunless Reach',
			kind: 'world',
			path: ['The Sunless Reach'],
			miles: null,
			inEffect: { units: 'imperial', dayMiles: 24, milesAcross: null },
			width: 1600,
			height: 1000
		});
		expect(value.pictureGrid).toMatchObject({ cols: 12, rows: 8 });
		expect(value.markers).toMatchObject([
			{ label: '1', type: 'quest', title: 'The Drowned Bell', x: 0.5, y: 0.5, cell: 'G5', hidden: false },
			{ label: '2', type: 'note', title: 'A cache under the pier', cell: 'A8', hidden: true, seenBy: [mira.id] }
		]);
		expect(value.regions).toMatchObject([
			{ label: 'R1', name: 'Port Varr', kind: 'world', points: SQUARE, closed: true, hidden: false }
		]);
		// A world map has no tokens to tell of.
		expect(value.tokens).toBeUndefined();
	});

	test('get_map says what would otherwise have to be worked out from the positions', async () => {
		const root = campaign.rootMapId;
		const port = await call('create_region', { mapId: root, name: 'Port Varr', points: SQUARE });
		// A district of the port, drawn on the same map and wholly inside it.
		await call('create_region', {
			mapId: root,
			name: 'The Old Quay',
			points: [
				[0.2, 0.2],
				[0.3, 0.2],
				[0.3, 0.3]
			]
		});
		await call('create_marker', { mapId: root, title: 'The Gilded Eel', x: 0.25, y: 0.22 });
		await call('create_marker', { mapId: root, title: 'The Drowned Bell', x: 0.75, y: 0.5 });

		// With no scale, a region is sized as a part of the map, and no distances are given.
		const bare = (await call('get_map', { mapId: root })).value;
		expect(bare.scale).toBeNull();
		expect(bare.regions[0]).toMatchObject({
			cells: 'B1 to E4',
			middle: [0.25, 0.25],
			size: '30.0% of the map wide, 30.0% tall',
			holds: ['1']
		});
		expect(bare.regions[0].at).toBeUndefined();
		expect(bare.regions[0].inside).toBeUndefined();
		expect(bare.regions[1]).toMatchObject({ inside: ['R1 Port Varr'], holds: ['1'] });
		expect(bare.markers[0]).toMatchObject({ inside: ['R1 Port Varr', 'R2 The Old Quay'] });
		expect(bare.markers[1].inside).toBeUndefined();
		expect(bare.markers[1].at).toBeUndefined();

		// With one, everything is told in the map's own units: 1600 by 1000, so 1,200 miles across is 750 down.
		await call('update_map', { id: root, miles: 1200 });
		const scaled = (await call('get_map', { mapId: root })).value;
		expect(scaled.scale).toEqual({ across: '1,200 mi', down: '750 mi', dayTravel: '24 mi' });
		expect(scaled.markers[1].at).toBe('900 mi from the left edge, 375 mi from the top');
		expect(scaled.regions[0]).toMatchObject({
			at: '300 mi from the left edge, 188 mi from the top',
			size: '360 mi wide, 225 mi tall'
		});
		// In kilometres where the map says so, by the round numbers the table goes by.
		await call('update_map', { id: root, units: 'metric' });
		const metric = (await call('get_map', { mapId: root })).value;
		expect(metric.scale).toEqual({ across: '1,800 km', down: '1,125 km', dayTravel: '36 km' });
		expect(metric.markers[1].at).toBe('1,350 km from the left edge, 563 km from the top');
		// The map behind a region works its scale out from the region.
		expect((await call('get_map', { mapId: port.value.region.leadsTo })).value.scale.across).toBe('540 km');
	});

	test('measure_distance uses the map proportions, units and pace for markers and points', async () => {
		const mapId = campaign.rootMapId;
		const a = await call('create_marker', { mapId, title: 'Inn', x: 0, y: 0 });
		const b = await call('create_marker', { mapId, title: 'Pass', x: 0.375, y: 0.8 });
		const from = { markerId: a.value.marker.id };
		const to = { markerId: b.value.marker.id };
		expect((await call('measure_distance', { mapId, from, to })).text).toContain('no scale');
		await call('update_map', { id: mapId, miles: 80, dayMiles: 25, units: 'metric' });
		// 30 miles east and 40 south on a map 80 miles wide and 50 tall.
		const expected = { distance: '75 km', miles: 50, travelTime: 'about 2 days' };
		expect((await call('measure_distance', { mapId, from, to })).value).toEqual(expected);
		expect((await call('measure_distance', { mapId, from, to: { x: 0.375, y: 0.8 } })).value).toEqual(expected);
		expect((await call('measure_distance', { mapId, from, to: from })).value).toEqual({
			distance: '0 km', miles: 0, travelTime: null
		});
	});

	test('measure_distance rejects incomplete, ambiguous, off-map and foreign endpoints', async () => {
		const root = campaign.rootMapId;
		const pin = await call('create_marker', { mapId: root, title: 'Inn', x: 0.5, y: 0.5 });
		const child = await call('create_region', { mapId: root, name: 'Town', points: SQUARE });
		const mapId = child.value.region.leadsTo;
		await call('update_map', { id: mapId, miles: 10 });
		const to = { x: 0, y: 0 };
		const markerId = pin.value.marker.id;
		for (const from of [{}, { x: 0 }, { markerId, ...to }, { x: 2, y: 0 }, { markerId }]) {
			expect((await call('measure_distance', { mapId, from, to })).refused).toBe(true);
		}
	});

	test('measure_distance follows the battle grid diagonal rule', async () => {
		const room = await call('create_region', {
			mapId: campaign.rootMapId, name: 'Hall', points: SQUARE, kind: 'battle'
		});
		const mapId = room.value.region.leadsTo;
		const args = { mapId, from: { x: 0, y: 0 }, to: { x: 3 / 32, y: 4 / 20 } };
		await call('update_map', { id: mapId, diagonal: 'one' });
		expect((await call('measure_distance', args)).value).toEqual({ distance: '32 ft', feet: 32 });
		await call('update_map', { id: mapId, diagonal: 'true' });
		expect((await call('measure_distance', args)).value).toEqual({ distance: '40 ft', feet: 40 });
	});

	test('a battle map is told in feet, tokens and all', async () => {
		const cellar = await call('create_region', {
			mapId: campaign.rootMapId,
			name: 'The Cellar',
			points: SQUARE,
			kind: 'battle'
		});
		const mapId = cellar.value.region.leadsTo;
		await table.perform({ t: 'token.create', mapId, name: 'Brute', x: 0.5, y: 0.5, size: 2, hidden: true, count: 12 });
		const { value } = await call('get_map', { mapId });
		// 1600 by 1000 pixels, in cells of 50 that stand for 8 feet each.
		expect(value.scale).toEqual({ across: '256 ft', down: '160 ft', cell: '8 ft' });
		expect(value.tokens).toMatchObject([
			{
				label: 'T1',
				name: 'Brute',
				size: 2,
				across: '16 ft',
				count: 12,
				hidden: true,
				cell: 'G5',
				at: '128 ft from the left edge, 80 ft from the top'
			}
		]);
	});

	test('a note the players wrote is told as one, and whose', async () => {
		const player = { userId: mira.id, name: 'Mira', campaignId: campaign.id, role: 'player' as const };
		performReceived(db, player, {
			t: 'marker.create',
			mapId: campaign.rootMapId,
			kind: 'player',
			title: 'We camped here',
			x: 0.3,
			y: 0.3
		});
		const { value } = await call('get_map', { mapId: campaign.rootMapId });
		expect(value.markers).toMatchObject([{ note: true, author: 'Mira', title: 'We camped here' }]);
		expect(value.markers[0].type).toBeUndefined();
	});

	test('a map that is not there is said not to be, with where its id is to be had', async () => {
		const missing = await call('get_map', { mapId: 'nowhere' });
		expect(missing.refused).toBe(true);
		expect(missing.text).toContain('get_campaign');
	});

	test('view_map hands over a picture, with what get_map says beside it', async () => {
		await call('create_marker', { mapId: campaign.rootMapId, title: 'The Drowned Bell', x: 0.5, y: 0.5 });
		const whole = await call('view_map', { mapId: campaign.rootMapId });
		expect(whole.picture).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
		// A JPEG starts with these bytes, which in base64 is this.
		expect(whole.picture!.data).toStartWith('/9j/');
		expect(whole.value.shown).toEqual({ left: 0, top: 0, right: 1, bottom: 1 });
		expect(whole.value.markers).toMatchObject([{ label: '1', title: 'The Drowned Bell' }]);

		const part = await call('view_map', { mapId: campaign.rootMapId, area: [0.25, 0.25, 0.75, 0.75] });
		expect(part.picture!.data).toStartWith('/9j/');
		expect(part.value.shown).toEqual({ left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 });
		// A map on plain paper has no more to show than this.
		expect(whole.value.detail).toBeUndefined();

		const inside = await call('view_map', { mapId: campaign.rootMapId, area: [0.5, 0.5, 0.5, 0.9] });
		expect(inside.refused).toBe(true);
	});

	test('a closer look lists only what is in it, with the numbers the whole map gives', async () => {
		const root = campaign.rootMapId;
		await call('create_marker', { mapId: root, title: 'The Drowned Bell', x: 0.9, y: 0.9 });
		await call('create_marker', { mapId: root, title: 'The Gilded Eel', x: 0.25, y: 0.25 });
		await call('create_region', { mapId: root, name: 'Port Varr', points: SQUARE });
		await call('create_region', {
			mapId: root,
			name: 'The Far Shore',
			points: [
				[0.8, 0.1],
				[0.95, 0.1],
				[0.95, 0.3]
			]
		});
		// The top left quarter: the second marker, and the region that reaches into it.
		const { value } = await call('view_map', { mapId: root, area: [0, 0, 0.5, 0.5] });
		expect(value.markers).toMatchObject([{ label: '2', title: 'The Gilded Eel', inside: ['R1 Port Varr'] }]);
		expect(value.regions).toMatchObject([{ label: 'R1', name: 'Port Varr', holds: ['2'] }]);
		// The whole map lists all of it.
		const whole = (await call('view_map', { mapId: root })).value;
		expect(whole.markers).toHaveLength(2);
		expect(whole.regions).toHaveLength(2);
	});

	test('a big map shown whole says there is more to see', async () => {
		const png = await sharp({ create: { width: 3200, height: 2000, channels: 3, background: '#456' } })
			.png()
			.toBuffer();
		const { value: upload } = await call('upload_picture', { name: 'Sea.png', data: png.toString('base64') });
		expect(upload.ready).toBe(false);
		const { file } = upload;
		expect((await call('list_pictures')).value.preparing).toMatchObject([{ file }]);
		await settled(file);
		expect((await call('list_pictures')).value.pictures).toMatchObject([{ file, width: 3200, height: 2000 }]);
		await call('update_map', { id: campaign.rootMapId, image: file });

		const whole = (await call('view_map', { mapId: campaign.rootMapId })).value;
		expect(whole.detail).toStartWith('This part of the map’s image is 3200 pixels on its longer side, shown here at 49% of that.');
		// A part small enough is shown as sharp as the image is.
		const part = (await call('view_map', { mapId: campaign.rootMapId, area: [0, 0, 0.4, 0.4] })).value;
		expect(part.detail).toBeUndefined();
	}, 30_000);

	test('search finds maps and markers by name, and markers by what they say', async () => {
		await call('create_region', { mapId: campaign.rootMapId, name: 'Port Varr', points: SQUARE });
		await call('create_marker', {
			mapId: campaign.rootMapId,
			title: 'The Drowned Bell',
			description: 'It still rings at low tide, out past Port Varr.',
			x: 0.5,
			y: 0.5,
			hidden: true
		});
		const { value } = await call('search', { query: 'port varr' });
		expect(value.found).toMatchObject([
			{ kind: 'map', name: 'Port Varr', type: 'world', path: ['The Sunless Reach'] },
			{ kind: 'marker', name: 'The Drowned Bell', mapId: campaign.rootMapId, hiddenFromPlayers: true }
		]);
		expect((await call('search', { query: 'dragon' })).value.found).toEqual([]);
		expect((await call('search', { query: '   ' })).refused).toBe(true);
	});
});

describe('private Atlas assignments', () => {
	const picture = () => addToGallery(db, table.actor, {
		kind: 'map', name: 'Landscape', file: newImageFile('webp'), width: 1536, height: 1024
	});
	async function draw(name: string, mapId = campaign.rootMapId) {
		const made = await call('create_region', { mapId, name, points: SQUARE, closed: true });
		return made.value.region;
	}

	test('a private batch crosses maps, preserves access, retries cleanly and undoes together', async () => {
		const port = await draw('Port');
		const quay = await draw('Quay', port.leadsTo);
		await call('update_region', { id: quay.id, hidden: true, seenBy: [mira.id], description: 'Stone steps' });
		const assignments = [port, quay].map(({ id }) => ({ id, image: picture().file }));
		const result = await call('assign_region_images', { assignments });
		expect(result.value.assigned).toBe(2);
		expect(result.value.undo).toHaveLength(2);
		expect(result.value.regions).toMatchObject(assignments.map((pair) => ({ ...pair, imageRevealed: false })));
		expect((await call('get_map', { mapId: port.leadsTo })).value.regions[0]).toMatchObject({
			...assignments[1], closed: true, hidden: true, seenBy: [mira.id], description: 'Stone steps'
		});
		const outer = getMapSnapshot(db, campaign.id, campaign.rootMapId, 'player')!;
		expect(outer.regions[0]).toMatchObject({ image: null, imageRevealed: false, closed: true, hidden: false });
		expect(getMapSnapshot(db, campaign.id, port.leadsTo, 'player')).toBeNull();
		for (const { image } of assignments) expect(canLoadImage(db, campaign.id, 'player', image)).toBe(false);
		expect((await call('assign_region_images', { assignments })).value).toMatchObject({ assigned: 0, changed: false });
		await call('undo', { changes: result.value.undo });
		for (const mapId of [campaign.rootMapId, port.leadsTo]) {
			expect((await call('get_map', { mapId })).value.regions[0].image).toBeNull();
		}
	});

	test('the original update_region fields suffice for one private assignment only', async () => {
		const region = await draw('Port');
		const image = picture().file;
		const id = `atlas:${region.id}:${image}`;
		expect((await call('update_region', { id: region.id })).refused).toBe(true);
		expect((await call('update_region', { id, closed: false })).refused).toBe(true);
		expect((await call('update_region', { id, imageRevealed: true })).refused).toBe(true);
		expect((await call('update_region', { id: 'atlas:invalid' })).refused).toBe(true);
		const applied = await call('update_region', { id });
		expect(applied.value).toMatchObject({
			assigned: 1, regions: [{ id: region.id, name: 'Port', image, imageRevealed: false }]
		});
		expect((await call('update_region', { id })).value.changed).toBe(false);
		expect((await call('get_map', { mapId: campaign.rootMapId })).value.regions[0]).toMatchObject({
			closed: true, image, imageRevealed: false
		});
	});

	test('a conflict or invalid pair leaves the whole batch alone', async () => {
		const first = await draw('Port');
		const second = await draw('Hill');
		const art = picture();
		const pair = { id: first.id, image: art.file };
		const other = { id: second.id, image: picture().file };
		const shown = picture();
		hideInGallery(db, table.actor, shown.id, false);
		expect((await call('list_pictures')).value.pictures).toContainEqual(expect.objectContaining({
			file: shown.file, hidden: false
		}));
		for (const invalid of [
			pair, { ...other, image: shown.file }, { ...other, image: newImageFile('webp') },
			{ ...other, id: 'missing' }, { ...other, imageRevealed: true }, { ...other, closed: false }
		]) {
			expect((await call('assign_region_images', { assignments: [pair, invalid] })).refused).toBe(true);
		}
		await call('update_region', other);
		expect((await call('assign_region_images', { assignments: [pair, { ...other, image: art.file }] })).refused).toBe(true);
		await call('update_region', { id: second.id, imageRevealed: true });
		expect((await call('assign_region_images', { assignments: [pair, other] })).refused).toBe(true);
		expect((await call('get_map', { mapId: campaign.rootMapId })).value.regions).toMatchObject([
			{ image: null }, { image: other.image, imageRevealed: true }
		]);
	});
});

describe('gallery pictures', () => {
	test('a hidden upload can be used on maps and marker cards, replaced, cleared and restored', async () => {
		const mapId = campaign.rootMapId;
		const data = (await sharp({ create: { width: 80, height: 60, channels: 3, background: '#456' } })
			.png()
			.toBuffer()).toString('base64');
		const { value: art } = await call('upload_picture', { name: 'Old_port.png', data });
		expect(art).toMatchObject({ name: 'Old port', ready: true, kind: 'map', width: 80, height: 60 });
		expect(listGallery(db, table.actor)).toMatchObject([{ file: art.file, hidden: true }]);
		const map = await call('update_map', { id: mapId, image: art.file });
		expect(map.value.map.image).toBe(art.file);
		const { value: coast } = await call('create_region', {
			mapId, name: 'Old port', closed: true, points: [[0, 0], [0.5, 0], [0.5, 0.5]]
		});
		const illustrated = await call('update_region', {
			id: coast.region.id, image: art.file, description: 'Tidal flats', imageRevealed: true
		});
		expect(illustrated.value.region).toMatchObject({
			image: art.file, description: 'Tidal flats', imageRevealed: true, closed: true
		});
		expect((await call('update_region', { id: coast.region.id, image: null })).value.region.imageRevealed).toBe(false);
		const { value: made } = await call('create_marker', {
			mapId, title: 'Port', x: 0.2, y: 0.3, image: art.file
		});
		expect(made.marker.image).toBe(art.file);
		const { id } = made.marker;
		const { value: icon } = await call('upload_picture', { name: 'Bell.png', data, kind: 'token' });
		expect(icon.file).toEndWith('.webp');
		expect((await call('update_map', { id: mapId, image: icon.file })).refused).toBe(true);
		expect((await call('update_marker', { id, image: icon.file })).value.marker.image).toBe(icon.file);
		const cleared = await call('update_marker', { id, image: null });
		expect(cleared.value.marker.image).toBeNull();
		await call('undo', { changes: cleared.value.undo });
		expect((await call('get_map', { mapId })).value.markers[0].image).toBe(icon.file);
	});

	test('malformed base64 and non-images leave the gallery empty', async () => {
		for (const data of ['!!!', 'bm90IGFuIGltYWdl']) {
			expect((await call('upload_picture', { name: 'Sea.png', data })).refused).toBe(true);
		}
		expect((await call('list_pictures')).value).toEqual({ pictures: [], preparing: [] });
	});
});

describe('shaping the world', () => {
	const bell = () =>
		call('create_marker', {
			mapId: campaign.rootMapId,
			type: 'quest',
			title: 'The Drowned Bell',
			x: 0.5,
			y: 0.5
		});
	const onMap = () => getMapSnapshot(db, campaign.id, campaign.rootMapId, 'gm')!;

	test('a marker is placed as the GM’s, in plain sight unless it is said otherwise', async () => {
		const { value } = await bell();
		expect(value.marker).toMatchObject({ type: 'quest', title: 'The Drowned Bell', hidden: false, locked: false });
		expect(value.undo).toHaveLength(1);
		expect(onMap().markers).toMatchObject([
			{ id: value.marker.id, kind: 'world', authorId: owner.id, authorName: 'keeper' }
		]);
	});

	test('a marker is changed by what is given, and nothing else of it', async () => {
		const { value: made } = await bell();
		const { value } = await call('update_marker', {
			id: made.marker.id,
			description: 'It still rings at low tide.',
			x: 0.25,
			locked: true
		});
		expect(value.marker).toMatchObject({
			title: 'The Drowned Bell',
			type: 'quest',
			description: 'It still rings at low tide.',
			x: 0.25,
			y: 0.5,
			locked: true
		});
		// Said again, there is nothing to change, and nothing to undo.
		const again = await call('update_marker', { id: made.marker.id, locked: true });
		expect(again.value).toMatchObject({ changed: false });
		expect(again.value.undo).toBeUndefined();
		expect((await call('update_marker', { id: made.marker.id })).refused).toBe(true);
	});

	test('a marker is taken off the map, and undo puts it back', async () => {
		const { value: made } = await bell();
		const { value: gone } = await call('delete_marker', { id: made.marker.id });
		expect(gone.deleted).toEqual({ id: made.marker.id, title: 'The Drowned Bell' });
		expect(onMap().markers).toEqual([]);
		const { value: back } = await call('undo', { changes: gone.undo });
		expect(back.undone).toBe(1);
		expect(onMap().markers).toHaveLength(1);
		// Undoing the undo takes it off again.
		await call('undo', { changes: back.undo });
		expect(onMap().markers).toEqual([]);
	});

	test('what the world refuses, the AI is told in the world’s words', async () => {
		const cellar = await call('create_region', {
			mapId: campaign.rootMapId,
			name: 'The Cellar',
			points: SQUARE,
			kind: 'battle'
		});
		const refused = await call('create_marker', {
			mapId: cellar.value.region.leadsTo,
			title: 'A barrel',
			x: 0.5,
			y: 0.5
		});
		expect(refused.refused).toBe(true);
		expect(refused.text).toBe('Markers and notes go on world maps.');
		expect((await call('delete_marker', { id: 'nothing' })).text).toBe('That marker does not exist.');
	});

	test('a region is drawn with the map behind it, and renamed with it', async () => {
		const { value: drawn } = await call('create_region', {
			mapId: campaign.rootMapId,
			name: 'Port Varr',
			points: SQUARE
		});
		expect(drawn.region).toMatchObject({ name: 'Port Varr', kind: 'world', points: SQUARE, hidden: false });
		const inside = await call('get_map', { mapId: drawn.region.leadsTo });
		expect(inside.value.map).toMatchObject({ name: 'Port Varr', path: ['The Sunless Reach', 'Port Varr'] });

		const { value } = await call('update_region', {
			id: drawn.region.id,
			name: 'Varr’s Landing',
			hidden: true,
			seenBy: [mira.id]
		});
		expect(value.region).toMatchObject({ name: 'Varr’s Landing', hidden: true, seenBy: [mira.id] });
		expect((await call('get_map', { mapId: drawn.region.leadsTo })).value.map.name).toBe('Varr’s Landing');
		// The two changes are taken back together.
		await call('undo', { changes: value.undo });
		expect(onMap().regions).toMatchObject([{ name: 'Port Varr', hidden: false, seenBy: [] }]);
	});

	test('undoing a new region takes its empty map along, and leaves one that has been filled', async () => {
		const { value: first } = await call('create_region', { mapId: campaign.rootMapId, name: 'A', points: SQUARE });
		await call('undo', { changes: first.undo });
		expect(onMap().regions).toEqual([]);

		const { value: second } = await call('create_region', { mapId: campaign.rootMapId, name: 'B', points: SQUARE });
		await call('create_marker', { mapId: second.region.leadsTo, title: 'An inn', x: 0.5, y: 0.5 });
		const kept = await call('undo', { changes: second.undo });
		expect(kept.refused).toBe(true);
		expect(onMap().regions).toHaveLength(1);
	});

	test('a whole piece of work is taken back at once, or none of it', async () => {
		const one = (await bell()).value;
		const two = (await call('update_marker', { id: one.marker.id, title: 'The Sunken Bell' })).value;
		const three = (await call('create_marker', { mapId: campaign.rootMapId, title: 'An inn', x: 0.1, y: 0.1 })).value;
		// Handed over in any order, they go back last first.
		await call('undo', { changes: [...one.undo, ...three.undo, ...two.undo] });
		expect(onMap().markers).toEqual([]);

		// One that can't be undone holds the rest back with it.
		const four = (await bell()).value;
		expect((await call('undo', { changes: [...four.undo, 999999] })).refused).toBe(true);
		expect(onMap().markers).toHaveLength(1);
	});

	test('a map’s settings are changed, and told with what is in effect', async () => {
		const { value } = await call('update_map', {
			id: campaign.rootMapId,
			name: 'The Reach',
			miles: 600,
			units: 'metric'
		});
		expect(value.map).toMatchObject({
			name: 'The Reach',
			miles: 600,
			units: 'metric',
			inEffect: { milesAcross: 600, units: 'metric', dayMiles: 24 }
		});
		// A map inside works its scale out from the region that leads to it.
		const { value: drawn } = await call('create_region', { mapId: campaign.rootMapId, name: 'Port Varr', points: SQUARE });
		const inside = (await call('get_map', { mapId: drawn.region.leadsTo })).value.map;
		expect(inside.miles).toBeNull();
		expect(inside.inEffect.milesAcross).toBeCloseTo(180);
		expect(inside.inEffect.units).toBe('metric');

		// Null hands it back to the maps further out.
		const cleared = await call('update_map', { id: campaign.rootMapId, units: null });
		expect(cleared.value.map).toMatchObject({ units: null, inEffect: { units: 'imperial' } });
		expect((await call('update_map', { id: campaign.rootMapId })).refused).toBe(true);
		expect((await call('update_map', { id: campaign.rootMapId, cellFeet: 5, sight: 60 })).text).toBe(
			'The fog follows tokens on battle maps.'
		);
	});

	test('the date in the world is set, and cleared', async () => {
		expect((await call('set_date', { date: '  15th of Mirtul,   1492 DR ' })).value).toEqual({
			date: '15th of Mirtul, 1492 DR'
		});
		expect((await call('get_campaign')).value.campaign.date).toBe('15th of Mirtul, 1492 DR');
		expect((await call('set_date', { date: '' })).value).toEqual({ date: null });
	});
});
