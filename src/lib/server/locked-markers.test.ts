// A locked world marker: on the map for the players as an unknown of its
// type, with nothing of what it says sent to them, until the GM unlocks it.

import { beforeEach, describe, expect, test } from 'bun:test';
import { exportCampaign, importCampaign } from './archive';
import { createGuest, registerUser } from './auth';
import { actorFor, createCampaign, getMembership, joinCampaign } from './campaigns';
import { openDb, type Db } from './db';
import { addToGallery, canLoadImage, newImageFile } from './gallery';
import { findable, getMapSnapshot } from './queries';
import { toLiveEvent } from './visibility';
import { ActionError, perform, viewerOf, type Actor } from './world';
import {
	LOCKED_DESCRIPTION,
	LOCKED_TITLE,
	type CommandOf,
	type Marker,
	type Patch,
	type StoredEvent
} from '../shared/types';

let db: Db;
let gm: Actor;
let mira: Actor;
let mapId: string;

beforeEach(async () => {
	db = openDb(':memory:');
	const owner = await registerUser(db, 'keeper', 'correct horse battery');
	const campaign = createCampaign(db, owner, 'The Sunless Reach');
	gm = actorFor(owner, getMembership(db, campaign.id, owner.id)!);
	const guest = createGuest(db, 'Mira');
	joinCampaign(db, campaign.id, guest.id);
	mira = actorFor(guest, getMembership(db, campaign.id, guest.id)!);
	mapId = campaign.rootMapId;
});

function refusal(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof ActionError) return err.code;
		throw err;
	}
	return 'allowed';
}

/** The GM puts down a world marker with a secret in every word of it. */
const place = (extra: Partial<CommandOf<'marker.create'>> = {}): StoredEvent =>
	perform(db, gm, {
		t: 'marker.create',
		mapId,
		kind: 'world',
		type: 'treasure',
		title: 'The Dragon Hoard',
		description: 'Gold under the black stair.',
		x: 0.5,
		y: 0.5,
		...extra
	})[0];

const markersFor = (who: Actor | 'player') =>
	getMapSnapshot(db, gm.campaignId, mapId, who === 'player' ? 'player' : viewerOf(who))!.markers;

const sent = (event: StoredEvent, who: Actor | 'player'): Patch | null =>
	toLiveEvent(db, event, who === 'player' ? 'player' : viewerOf(who))?.patch ?? null;

/** Nothing of what the marker says is in what was sent. Its type is. */
function keepsTheSecret(told: unknown) {
	const text = JSON.stringify(told);
	expect(text).not.toContain('Dragon');
	expect(text).not.toContain('black stair');
}

describe('a locked marker', () => {
	test('is an unknown of its type to the players, and itself to the GM', () => {
		const made = place({ locked: true }).after as Marker;
		expect(made).toMatchObject({ locked: true, type: 'treasure', title: 'The Dragon Hoard' });
		expect(markersFor(gm)[0]).toMatchObject({ locked: true, type: 'treasure', title: 'The Dragon Hoard' });

		for (const who of [mira, 'player'] as const) {
			const [seen] = markersFor(who);
			expect(seen).toMatchObject({
				id: made.id,
				locked: true,
				type: 'treasure',
				title: LOCKED_TITLE,
				description: LOCKED_DESCRIPTION,
				image: null,
				x: 0.5,
				y: 0.5
			});
			keepsTheSecret(seen);
		}
		expect(LOCKED_TITLE).toBe('Unknown');
		expect(LOCKED_DESCRIPTION).toBe('Who knows what you might find...?');
	});

	test('a marker is not locked unless it is said to be', () => {
		expect((place().after as Marker).locked).toBe(false);
		expect(markersFor(mira)[0]).toMatchObject({ locked: false, title: 'The Dragon Hoard', type: 'treasure' });
	});

	test('what a player is sent as it happens keeps the secret too', () => {
		const made = place({ locked: true });
		const patch = sent(made, mira);
		expect(patch).toMatchObject({ t: 'marker.upsert', marker: { type: 'treasure', title: LOCKED_TITLE } });
		keepsTheSecret(patch);
		expect(sent(made, gm)).toMatchObject({ marker: { title: 'The Dragon Hoard', locked: true } });
	});

	test('what the GM writes on it is no news to a player, and where it stands and its type are', () => {
		const id = (place({ locked: true }).after as Marker).id;
		const [reworded] = perform(db, gm, {
			t: 'marker.update',
			id,
			changes: { title: 'The Dragon Hoard, emptied', description: 'Nothing left.' }
		});
		expect(sent(reworded, mira)).toBeNull();
		expect(sent(reworded, gm)).toMatchObject({ marker: { title: 'The Dragon Hoard, emptied' } });

		const [moved] = perform(db, gm, { t: 'marker.update', id, changes: { x: 0.25 } });
		const patch = sent(moved, mira);
		expect(patch).toMatchObject({ t: 'marker.upsert', marker: { x: 0.25, type: 'treasure' } });
		keepsTheSecret(patch);

		const [retyped] = perform(db, gm, { t: 'marker.update', id, changes: { type: 'ruins' } });
		const told = sent(retyped, mira);
		expect(told).toMatchObject({ t: 'marker.upsert', marker: { type: 'ruins', title: LOCKED_TITLE } });
		keepsTheSecret(told);
	});

	test('unlocked, it is read by everyone, and locked again it is a question mark again', () => {
		const id = (place({ locked: true }).after as Marker).id;
		const [unlocked] = perform(db, gm, { t: 'marker.update', id, changes: { locked: false } });
		expect(sent(unlocked, mira)).toMatchObject({
			t: 'marker.upsert',
			marker: { locked: false, type: 'treasure', title: 'The Dragon Hoard', description: 'Gold under the black stair.' }
		});
		expect(markersFor(mira)[0].title).toBe('The Dragon Hoard');

		const [locked] = perform(db, gm, { t: 'marker.update', id, changes: { locked: true } });
		const patch = sent(locked, mira);
		expect(patch).toMatchObject({ t: 'marker.upsert', marker: { locked: true, title: LOCKED_TITLE } });
		keepsTheSecret(patch);
		// Saying it again changes nothing.
		expect(perform(db, gm, { t: 'marker.update', id, changes: { locked: true } })).toEqual([]);
	});

	test('undo takes a lock off, and puts one back', () => {
		const id = (place().after as Marker).id;
		const [locked] = perform(db, gm, { t: 'marker.update', id, changes: { locked: true } });
		expect(markersFor(mira)[0].title).toBe(LOCKED_TITLE);
		const [undone] = perform(db, gm, { t: 'history.revert', seq: locked.seq });
		expect(markersFor(mira)[0].title).toBe('The Dragon Hoard');
		perform(db, gm, { t: 'history.revert', seq: undone.seq });
		expect(markersFor(mira)[0].title).toBe(LOCKED_TITLE);
	});

	test('locking is the GM’s, and a world marker’s', () => {
		const id = (place().after as Marker).id;
		expect(refusal(() => perform(db, mira, { t: 'marker.update', id, changes: { locked: true } }))).toBe('forbidden');
		const locked = (place({ locked: true, x: 0.2 }).after as Marker).id;
		expect(refusal(() => perform(db, mira, { t: 'marker.update', id: locked, changes: { locked: false } }))).toBe('forbidden');

		// A table note is read by all who see it.
		const note = perform(db, mira, {
			t: 'marker.create',
			mapId,
			kind: 'player',
			title: 'Our camp',
			x: 0.7,
			y: 0.7,
			locked: true
		})[0].after as Marker;
		expect(note.locked).toBe(false);
		expect(refusal(() => perform(db, gm, { t: 'marker.update', id: note.id, changes: { locked: true } }))).toBe('invalid');
	});

	test('the finder has it for the GM, and not for the players until it is unlocked', () => {
		const id = (place({ locked: true }).after as Marker).id;
		const found = (who: Actor | 'player') =>
			findable(db, gm.campaignId, who === 'player' ? 'player' : viewerOf(who)).filter(
				(entry) => entry.kind === 'marker'
			);
		expect(found(gm)).toMatchObject([{ name: 'The Dragon Hoard', type: 'treasure' }]);
		expect(found(mira)).toEqual([]);
		expect(found('player')).toEqual([]);

		perform(db, gm, { t: 'marker.update', id, changes: { locked: false } });
		expect(found(mira)).toMatchObject([{ name: 'The Dragon Hoard', type: 'treasure' }]);
	});

	test('a secret shared with a player is still not theirs to find while it is locked', () => {
		place({ locked: true, hidden: true, seenBy: [mira.userId] });
		const found = findable(db, gm.campaignId, viewerOf(mira));
		expect(found.filter((entry) => entry.kind === 'marker')).toEqual([]);
		keepsTheSecret(found);
	});

	test('its picture is kept from the players as well', () => {
		const face = addToGallery(db, gm, {
			kind: 'token',
			name: 'The hoard',
			file: newImageFile('webp'),
			width: 512,
			height: 512
		});
		// The GM has not revealed it in the gallery: the marker is the only way to it.
		const id = (place({ locked: true, image: face.file }).after as Marker).id;
		expect(markersFor(gm)[0].image).toBe(face.file);
		expect(markersFor(mira)[0].image).toBeNull();
		expect(canLoadImage(db, gm.campaignId, viewerOf(mira), face.file)).toBe(false);
		expect(canLoadImage(db, gm.campaignId, viewerOf(gm), face.file)).toBe(true);

		perform(db, gm, { t: 'marker.update', id, changes: { locked: false } });
		expect(markersFor(mira)[0].image).toBe(face.file);
		expect(canLoadImage(db, gm.campaignId, viewerOf(mira), face.file)).toBe(true);
	});

	test('a hidden one that is a secret with a player is a question mark to them too', () => {
		place({ locked: true, hidden: true, seenBy: [mira.userId] });
		expect(markersFor('player')).toEqual([]);
		expect(markersFor(mira)[0]).toMatchObject({ hidden: true, locked: true, title: LOCKED_TITLE });
	});

	test('a campaign written to a file and read back keeps its locks', async () => {
		place({ locked: true });
		place({ title: 'The Inn', x: 0.3 });
		const out = exportCampaign(db, gm.campaignId);
		const file = new Uint8Array(await new Response(out.stream).arrayBuffer());
		const other = await registerUser(db, 'another', 'correct horse battery');
		const copy = await importCampaign(
			db,
			other,
			new Blob([file]).stream() as ReadableStream<Uint8Array>
		);
		const read = (who: 'gm' | 'player') =>
			getMapSnapshot(db, copy.id, copy.rootMapId, who)!.markers.map((m) => [m.title, m.locked]);
		expect(read('gm')).toEqual([
			['The Dragon Hoard', true],
			['The Inn', false]
		]);
		expect(read('player')).toEqual([
			[LOCKED_TITLE, true],
			['The Inn', false]
		]);
	});
});
