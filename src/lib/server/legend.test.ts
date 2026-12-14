import { afterAll, beforeAll, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { createGuest, registerUser } from './auth';
import { actorFor, createCampaign, getMembership, joinCampaign } from './campaigns';
import { openDb, type Db } from './db';
import { addToGallery, newImageFile } from './gallery';
import { gridOver, numbersOf, pictureOf } from './legend';
import { SIDE } from './legend-draw';
import { getMapSnapshot } from './queries';
import { diskStorage, getStorage, setStorage } from './storage';
import { uploadKey } from './tiles';
import { perform, type Actor } from './world';
import type { Rect, Region } from '../shared/types';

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

const seen = (mapId: string) => getMapSnapshot(db, campaign.id, mapId, 'gm')!;

/** A picture of a map, and how big it came out. */
async function drawn(mapId: string, view?: Rect) {
	const picture = await sharp(await pictureOf(seen(mapId), view)).metadata();
	return { format: picture.format, width: picture.width, height: picture.height };
}

test('the grid has twelve cells along the longer side, and near square ones along the other', () => {
	expect(gridOver(1600, 1000)).toEqual({ cols: 12, rows: 8 });
	expect(gridOver(1000, 1600)).toEqual({ cols: 8, rows: 12 });
	expect(gridOver(16380, 12285)).toEqual({ cols: 12, rows: 9 });
	expect(gridOver(1000, 1000)).toEqual({ cols: 12, rows: 12 });
	// However thin the map, there is a row to stand in.
	expect(gridOver(4000, 100)).toEqual({ cols: 12, rows: 1 });
});

test('everything on a map wears a number, and stands in a cell of the grid', async () => {
	const mapId = campaign.rootMapId;
	await paint(mapId, 1600, 1000);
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
		x: 0.75,
		y: 0.5,
		hidden: true
	});
	perform(db, player, { t: 'marker.create', mapId, kind: 'player', title: 'We camped here', x: 0.1, y: 0.9 });

	const snapshot = seen(mapId);
	const numbers = numbersOf(snapshot);
	expect(numbers).toMatchObject({ width: 1600, height: 1000, cols: 12, rows: 8 });
	// Regions are numbered apart from markers and notes, each in the order they were made.
	expect(numbers.labels.get(snapshot.regions[0].id)).toBe('R1');
	expect(snapshot.markers.map((marker) => numbers.labels.get(marker.id))).toEqual(['1', '2']);
	expect(numbers.cell([0.75, 0.5])).toBe('J5');
	expect(numbers.cell([0.1, 0.9])).toBe('B8');
	// The far edges of the map are in its last column and row, not beyond them.
	expect(numbers.cell([1, 1])).toBe('L8');

	expect(await drawn(mapId)).toEqual({ format: 'jpeg', width: SIDE, height: 990 });
});

test('a part of a big map is drawn as big as the whole of it', async () => {
	const mapId = campaign.rootMapId;
	await paint(mapId, 6400, 4000);

	const first = pictureOf(seen(mapId));
	expect(pictureOf(seen(mapId))).toBe(first);
	await first;
	const changed = seen(mapId);
	changed.map.imageFile = null;
	const fresh = pictureOf(changed);
	expect(fresh).not.toBe(first);
	expect(await fresh).not.toEqual(await first);
	const whole = await drawn(mapId);
	expect(Math.max(whole.width, whole.height)).toBe(SIDE);
	// A closer look is read from the map's tiles, and fills the picture the same.
	const part = await drawn(mapId, [0.5, 0.25, 0.75, 0.5]);
	expect(part.format).toBe('jpeg');
	expect(Math.max(part.width, part.height)).toBe(SIDE);
	// Cutting a map this size into tiles is the heaviest thing any test does:
	// two seconds on four fast cores, and past the five a test is given on a
	// slower machine with as few.
}, 30_000);

test('a map with no picture of its own is drawn on the part it borrows, and a battle map shows its tokens', async () => {
	const port = seen(campaign.rootMapId).regions[0] as Region;
	// The region is three tenths of a map 6400 by 4000 each way: that is the shape of what it borrows.
	const borrowed = numbersOf(seen(port.targetMapId));
	expect(borrowed.width / borrowed.height).toBeCloseTo(1.6);
	expect((await drawn(port.targetMapId)).format).toBe('jpeg');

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
	const cellar = seen(port.targetMapId).regions[0];
	perform(db, gm, { t: 'token.create', mapId: cellar.targetMapId, name: 'Brute', x: 0.5, y: 0.5, size: 2, hidden: true });
	const battle = seen(cellar.targetMapId);
	// A battle map is plain paper until it is given a picture, and its tokens are numbered with a T.
	expect(numbersOf(battle).labels.get(battle.tokens[0].id)).toBe('T1');
	expect((await drawn(cellar.targetMapId)).format).toBe('jpeg');
});
