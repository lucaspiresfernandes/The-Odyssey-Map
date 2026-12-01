import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { createGuest, registerUser } from './auth';
import { actorFor, createCampaign, getMembership, joinCampaign } from './campaigns';
import { openDb, type Db } from './db';
import { listGallery } from './gallery';
import { dismiss, prepare, preparingIn, settled, shelves } from './preparing';
import { diskStorage, setStorage } from './storage';
import { ActionError, type Actor } from './world';

// Inside the project on purpose: see tiles.test.ts.
const dataDir = resolve('node_modules', '.cache', `odyssey-preparing-test-${process.pid}`);
const uploads = join(dataDir, 'uploads');

let db: Db;
let gm: Actor;
let player: Actor;

beforeAll(() => {
	setStorage(diskStorage(dataDir));
	mkdirSync(uploads, { recursive: true });
});

afterAll(() => {
	setStorage(undefined);
	rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

beforeEach(async () => {
	db = openDb(':memory:');
	const owner = await registerUser(db, 'keeper', 'correct horse battery');
	const campaign = createCampaign(db, owner, 'The Sunless Reach');
	gm = actorFor(owner, getMembership(db, campaign.id, owner.id)!);
	const guest = createGuest(db, 'Mira');
	joinCampaign(db, campaign.id, guest.id);
	player = actorFor(guest, getMembership(db, campaign.id, guest.id)!);
});

/** Saves a map image the way an upload is, big enough to be cut into tiles. */
async function sent(file: string) {
	await sharp({ create: { width: 2400, height: 1500, channels: 3, background: '#345' } })
		.png()
		.toFile(join(uploads, file));
	return { kind: 'map' as const, name: file.split('.')[0], file, width: 2400, height: 1500 };
}

test('a map image joins the gallery once its tiles are cut, one image at a time', async () => {
	prepare(db, gm, await sent('first.png'));
	prepare(db, gm, await sent('second.png'));

	// Answered at once: neither is in the gallery yet, and the second waits for the first.
	expect(listGallery(db, gm)).toEqual([]);
	await Promise.resolve();
	expect(preparingIn(gm.campaignId).map((item) => [item.name, item.cutting])).toEqual([
		['first', true],
		['second', false]
	]);
	// Only the GM is told what is on its way.
	expect(shelves([], gm).preparing).toHaveLength(2);
	expect(shelves([], player)).toEqual({ ok: true, items: [] });

	await settled('first.png');
	expect(listGallery(db, gm).map((item) => item.name)).toEqual(['first']);
	expect(preparingIn(gm.campaignId).map((item) => item.name)).toEqual(['second']);

	await settled('second.png');
	expect(listGallery(db, gm).map((item) => item.name)).toEqual(['first', 'second']);
	expect(preparingIn(gm.campaignId)).toEqual([]);
	expect(existsSync(join(dataDir, 'tiles', 'second', 'done'))).toBe(true);
});

test('one that cannot be cut is gone, and says why until the GM dismisses it', async () => {
	writeFileSync(join(uploads, 'broken.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
	prepare(db, gm, { kind: 'map', name: 'Broken', file: 'broken.png', width: 2400, height: 1500 });
	// Not to be dismissed while it is still on its way.
	expect(() => dismiss(gm, 'broken.png')).toThrow(ActionError);

	const quiet = console.error;
	console.error = () => {};
	try {
		await settled('broken.png');
	} finally {
		console.error = quiet;
	}
	expect(listGallery(db, gm)).toEqual([]);
	expect(readdirSync(uploads)).not.toContain('broken.png');
	const [failed] = preparingIn(gm.campaignId);
	expect(failed).toMatchObject({ name: 'Broken', cutting: false });
	expect(failed.error).toContain("couldn't be prepared");

	// A player can't, and another campaign's file isn't one.
	expect(dismiss(player, 'broken.png')).toBe(false);
	expect(dismiss(gm, 'nothing.png')).toBe(false);
	expect(dismiss(gm, 'broken.png')).toBe(true);
	expect(preparingIn(gm.campaignId)).toEqual([]);
});
