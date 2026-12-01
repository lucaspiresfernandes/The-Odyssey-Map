import { afterAll, beforeAll, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { createGuest, registerUser } from './auth';
import { actorFor, createCampaign, getMembership, joinCampaign } from './campaigns';
import { openDb, type Db } from './db';
import { addToGallery, newImageFile } from './gallery';
import { campaignLegend, layoutOf, legendOf, plainName } from './legend';
import { SIDE } from './legend-draw';
import { getMapSnapshot } from './queries';
import { diskStorage, getStorage, setStorage } from './storage';
import { uploadKey } from './tiles';
import { perform, type Actor } from './world';
import type { Region } from '../shared/types';

// Inside the project, like the tiles' own tests: see src/lib/server/tiles.test.ts.
const dataDir = resolve('node_modules', '.cache', `odyssey-legend-test-${process.pid}`);

let db: Db;
let gm: Actor;
let player: Actor;
let campaign: { id: string; name: string; date: string; rootMapId: string };

beforeAll(async () => {
	setStorage(diskStorage(dataDir));
	db = openDb(':memory:');
	const owner = await registerUser(db, 'keeper', 'correct horse battery');
	campaign = createCampaign(db, owner, 'The Sunless Reach');
	gm = actorFor(owner, getMembership(db, campaign.id, owner.id)!);
	const guest = createGuest(db, 'Mira');
	joinCampaign(db, campaign.id, guest.id);
	player = actorFor(guest, getMembership(db, campaign.id, guest.id)!);
});

afterAll(() => {
	setStorage(undefined);
	rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** Lays a plain picture of this size under a map. */
async function paint(mapId: string, width: number, height: number) {
	const file = newImageFile('png');
	const png = await sharp({ create: { width, height, channels: 3, background: '#456' } }).png().toBuffer();
	await getStorage().put(uploadKey(file), png);
	addToGallery(db, gm, { kind: 'map', name: 'Sea', file, width, height });
	perform(db, gm, { t: 'map.update', id: mapId, image: file });
}

const legend = (mapId: string) => legendOf(getMapSnapshot(db, campaign.id, mapId, 'gm')!, campaign);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

test('the grid has twelve cells along the longer side, and a big map is worth close-ups', () => {
	// A map no bigger than one picture is shown whole.
	expect(layoutOf(1600, 1000, 1600)).toEqual({ cols: 12, rows: 8, across: 1, down: 1 });
	expect(layoutOf(1000, 1600, 0)).toEqual({ cols: 8, rows: 12, across: 1, down: 1 });
	// Every close-up is a whole number of cells.
	expect(layoutOf(16380, 12285, 16380)).toEqual({ cols: 12, rows: 9, across: 4, down: 3 });
	expect(layoutOf(3200, 2000, 3200)).toEqual({ cols: 12, rows: 8, across: 2, down: 1 });
});

test('a map comes out as a key and a picture, with everything on it numbered', async () => {
	const mapId = campaign.rootMapId;
	await paint(mapId, 1600, 1000);
	perform(db, gm, { t: 'map.update', id: mapId, miles: 1200 });
	perform(db, gm, {
		t: 'region.create',
		mapId,
		name: 'Port Varr',
		points: [
			[0.5, 0.3],
			[0.8, 0.3],
			[0.8, 0.6],
			[0.5, 0.6]
		]
	});
	perform(db, gm, {
		t: 'marker.create',
		mapId,
		kind: 'world',
		type: 'quest',
		title: 'The Drowned Bell',
		description: 'It still rings at low tide.\nNobody answers it twice.',
		x: 0.75,
		y: 0.5,
		hidden: true
	});
	perform(db, player, { t: 'marker.create', mapId, kind: 'player', title: 'We camped here', x: 0.1, y: 0.9 });

	const files = await legend(mapId);
	expect(files.map((file) => file.name)).toEqual(['key.md', 'overview.jpg']);

	const key = text(files[0].bytes);
	expect(key).toContain('columns A to L from left to right, rows 1 to 8 from top to bottom');
	expect(key).toContain('The map is 1,200 mi from its left edge to its right and 750 mi from top to bottom.');
	expect(key).toContain('**R1. Port Varr**: leads to a map of its own; cells G3 to J5;');
	expect(key).toContain('holds marker 1');
	expect(key).toContain(
		'**1. The Drowned Bell**: Quest; cell J5; 75.0% across, 50.0% down (900 mi from the left edge, 375 mi from the top); inside R1 “Port Varr”; hidden from the players.'
	);
	expect(key).toContain('    > It still rings at low tide.\n    > Nobody answers it twice.');
	expect(key).toContain('**2. We camped here**: a note written by Mira; cell B8;');

	const picture = await sharp(files[1].bytes).metadata();
	expect(picture.format).toBe('jpeg');
	expect(Math.max(picture.width, picture.height)).toBe(SIDE);
});

test('a big map has a close-up of each part that holds something small', async () => {
	const mapId = campaign.rootMapId;
	await paint(mapId, 6400, 4000);

	const files = await legend(mapId);
	// The marker stands on the line between two parts, and is in both. The
	// note is in the bottom left one. The region is too big to want a closer look.
	expect(files.map((file) => file.name)).toEqual([
		'key.md',
		'overview.jpg',
		'closeup-G4-I6.jpg',
		'closeup-J4-L6.jpg',
		'closeup-A7-C9.jpg'
	]);
	expect(text(files[0].bytes)).toContain('`closeup-J4-L6.jpg`: columns J to L, rows 4 to 6');
	for (const file of files.slice(1)) {
		const picture = await sharp(file.bytes).metadata();
		expect(Math.max(picture.width, picture.height)).toBe(SIDE);
	}
	// Cutting a map this size into tiles is the heaviest thing any test does:
	// two seconds on four fast cores, and past the five a test is given on a
	// slower machine with as few.
}, 30_000);

test('a map with no picture of its own is drawn on the part it borrows, and a battle map tells feet', async () => {
	const world = getMapSnapshot(db, campaign.id, campaign.rootMapId, 'gm')!;
	const port = world.regions[0] as Region;
	const borrowed = await legend(port.targetMapId);
	expect(text(borrowed[0].bytes)).toContain('The way to it, from the first map of the campaign: The Sunless Reach › Port Varr.');
	expect(text(borrowed[0].bytes)).toContain('Nothing has been put on this map yet');
	// Worked out from the map further out: three tenths of its 1,200 miles.
	expect(text(borrowed[0].bytes)).toContain('The map is 360 mi from its left edge to its right');

	perform(db, gm, {
		t: 'region.create',
		mapId: port.targetMapId,
		name: 'The Cellar',
		kind: 'battle',
		points: [
			[0.1, 0.1],
			[0.2, 0.1],
			[0.2, 0.2]
		]
	});
	const cellar = getMapSnapshot(db, campaign.id, port.targetMapId, 'gm')!.regions[0];
	perform(db, gm, { t: 'token.create', mapId: cellar.targetMapId, name: 'Brute', x: 0.5, y: 0.5, size: 2, hidden: true });
	const battle = await legend(cellar.targetMapId);
	const key = text(battle[0].bytes);
	expect(key).toContain('This describes the battle map “The Cellar”');
	expect(key).toMatch(/\*\*T1\. Brute\*\*: 16 ft across; cell [A-L]\d+; 5\d\.\d% across, 5\d\.\d% down \(.* ft from the left edge, .* ft from the top\); hidden from the players\./);
});

test('a campaign comes out as every map of it, each in a folder of its own, behind a list of them', async () => {
	const files: { name: string; bytes: Uint8Array }[] = [];
	for await (const file of campaignLegend(db, campaign)) files.push(file);
	// Each map before the maps its regions lead to.
	expect(files.map((file) => file.name)).toEqual([
		'maps.md',
		'01-The-Sunless-Reach/key.md',
		'01-The-Sunless-Reach/overview.jpg',
		'01-The-Sunless-Reach/closeup-G4-I6.jpg',
		'01-The-Sunless-Reach/closeup-J4-L6.jpg',
		'01-The-Sunless-Reach/closeup-A7-C9.jpg',
		'02-Port-Varr/key.md',
		'02-Port-Varr/overview.jpg',
		'03-The-Cellar/key.md',
		'03-The-Cellar/overview.jpg'
	]);

	const list = text(files[0].bytes);
	expect(list).toContain('## The maps (3)');
	expect(list).toContain(
		[
			'- `01-The-Sunless-Reach/`: The Sunless Reach, the first map of the campaign',
			'  - `02-Port-Varr/`: Port Varr',
			'    - `03-The-Cellar/`: The Cellar, a battle map'
		].join('\n')
	);
	// A key says where the map behind each region is.
	expect(text(files[1].bytes)).toContain(
		'**R1. Port Varr**: leads to a map of its own, in the folder `02-Port-Varr`; cells G3 to J6;'
	);
	expect(text(files[6].bytes)).toContain(
		'**R1. The Cellar**: leads to a battle map of its own, in the folder `03-The-Cellar`;'
	);
}, 30_000);

test('a folder is named so that any system takes it, and an archive has room for it', () => {
	expect(plainName('Port Varr: the Old Quay!', 'map')).toBe('Port-Varr-the-Old-Quay');
	expect(plainName('???', 'map')).toBe('map');
	expect(plainName('The Long Road '.repeat(10), 'map')).toBe('The-Long-Road-The-Long-Road-The-Long-Roa');
});
