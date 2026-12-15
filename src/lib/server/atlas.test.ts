import { beforeEach, expect, test } from 'bun:test';
import { atlasFor, presentation, present, publicPicture, refreshPresentation } from './atlas';
import { createGuest, registerUser } from './auth';
import { actorFor, createCampaign, getMembership, joinCampaign } from './campaigns';
import { openDb, type Db } from './db';
import { addToGallery, canLoadImage, newImageFile, removeFromGallery } from './gallery';
import { getMapSnapshot } from './queries';
import { toLiveEvent } from './visibility';
import { perform, viewerOf, type Actor } from './world';
import type { CommandOf, Region } from '../shared/types';

let db: Db;
let gm: Actor;
let player: Actor;
let root: string;
let door: Region;

function draw(mapId: string, name: string) {
	return perform(db, gm, {
		t: 'region.create',
		mapId,
		name,
		points: [
			[0, 0],
			[0.6, 0],
			[0.6, 0.6],
			[0, 0.6],
		],
	})[1].after as Region;
}

const picture = () =>
	addToGallery(db, gm, {
		file: newImageFile('webp'),
		name: 'Landscape',
		kind: 'map',
		width: 800,
		height: 600,
	});
const change = (changes: Partial<CommandOf<'region.update'>>) =>
	perform(db, gm, { t: 'region.update', id: door.id, ...changes })[0];
const seen = () => atlasFor(db, gm.campaignId, 'player');
const load = (file: string) => canLoadImage(db, gm.campaignId, 'player', file);

beforeEach(async () => {
	db = openDb(':memory:');
	const owner = await registerUser(db, 'keeper', 'correct horse battery');
	const campaign = createCampaign(db, owner, 'The Reach');
	gm = actorFor(owner, getMembership(db, campaign.id, owner.id)!);
	const guest = createGuest(db, 'Mira');
	joinCampaign(db, campaign.id, guest.id);
	player = actorFor(guest, getMembership(db, campaign.id, guest.id)!);
	root = campaign.rootMapId;
	door = draw(root, 'Old Port');
});

test('a private picture and caption stay out of snapshots, live patches, the Atlas and image requests', () => {
	const { file } = picture();
	const event = change({ image: file, description: 'Private caption' });
	expect(atlasFor(db, gm.campaignId, 'gm')[0]).toMatchObject({
		image: file, description: 'Private caption', imageRevealed: false
	});
	expect(canLoadImage(db, gm.campaignId, 'gm', file)).toBe(true);
	const snapshot = getMapSnapshot(db, gm.campaignId, root, 'player')!;
	expect(snapshot.regions[0]).toMatchObject({ image: null, description: '' });
	expect(toLiveEvent(db, event, 'player')).toBeNull();
	const closed = change({ closed: true });
	expect(toLiveEvent(db, closed, 'player')?.patch).toMatchObject({
		region: { image: null, description: '' },
	});
	expect(seen()).toEqual([]);
	expect(load(file)).toBe(false);
	expect(() =>
		perform(db, player, { t: 'region.update', id: door.id, imageRevealed: true }),
	).toThrow();
	expect(() => change({ image: newImageFile('webp') })).toThrow();
});

test('a map click opens only the requested visible region without disclosing private art or places', () => {
	const { file } = picture();
	change({ image: file, description: 'Private caption', closed: true });
	draw(root, 'Other port');
	const child = draw(door.targetMapId, 'Inside');
	for (const [mapId, title] of [[root, 'Road'], [door.targetMapId, 'Secret street']]) {
		perform(db, gm, { t: 'marker.create', kind: 'world', type: 'road', mapId, title, x: 0.2, y: 0.2 });
	}
	const clicked = (id: string) => atlasFor(db, gm.campaignId, viewerOf(player), id);
	expect(seen()).toEqual([]);
	expect(clicked(door.id)).toMatchObject([{
		id: door.id, name: 'Old Port', closed: true, image: null, description: '',
		places: [{ title: 'Road', type: 'road' }]
	}]);
	expect(clicked(child.id)).toEqual([]);
	expect(load(file)).toBe(false);
	change({ hidden: true });
	expect(clicked(door.id)).toEqual([]);
	change({ seenBy: [player.userId] });
	expect(clicked(door.id)[0].image).toBeNull();
	perform(db, gm, { t: 'map.update', id: root, fog: { on: true, clear: [] } });
	expect(clicked(door.id)).toEqual([]);
});

test('a closed map keeps its markers, while visible landmarks on the parent map accompany the painting', () => {
	const { file } = picture();
	change({ image: file, description: 'Sea cliffs', closed: true, imageRevealed: true });
	const add = (mapId: string, title: string, extra = {}) =>
		perform(db, gm, {
			t: 'marker.create',
			kind: 'world',
			mapId,
			title,
			x: 0.3,
			y: 0.2,
			...extra,
		});
	add(door.targetMapId, 'Quay', { type: 'harbor' });
	add(root, 'Lighthouse', { type: 'building' });
	add(root, 'Distant', { x: 0.8 });
	add(root, 'Hidden', { hidden: true });
	add(root, 'Locked', { locked: true });
	expect(seen()[0].places.map((pin) => pin.title)).toEqual(['Lighthouse']);
	expect(getMapSnapshot(db, gm.campaignId, door.targetMapId, 'player')).toBeNull();
	expect(load(file)).toBe(true);
	expect(publicPicture(db, gm.campaignId, door.id)).toEqual({
		id: door.id,
		image: file,
		name: door.name,
	});
	change({ closed: false });
	expect(seen()[0].places).toMatchObject([
		{ title: 'Quay', type: 'harbor', image: null },
		{ title: 'Lighthouse', type: 'building', image: null }
	]);
	expect(getMapSnapshot(db, gm.campaignId, door.targetMapId, 'player')!.map.imageFile).toBeNull();
});

test('a private invitation does not show art to the whole table, and fog overrides it', () => {
	const { file } = picture();
	change({ image: file, hidden: true, seenBy: [player.userId], imageRevealed: true });
	const mira = viewerOf(player);
	expect(seen()).toEqual([]);
	expect(load(file)).toBe(false);
	expect(publicPicture(db, gm.campaignId, door.id)).toBeNull();
	expect(atlasFor(db, gm.campaignId, mira)[0].image).toBe(file);
	expect(canLoadImage(db, gm.campaignId, mira, file)).toBe(true);
	perform(db, gm, { t: 'map.update', id: root, fog: { on: true, clear: [] } });
	expect(atlasFor(db, gm.campaignId, mira)).toEqual([]);
	expect(canLoadImage(db, gm.campaignId, mira, file)).toBe(false);
});

test('closing an outer map ends a nested presentation and withdraws access to the art', () => {
	const child = draw(door.targetMapId, 'Quay');
	const { file } = picture();
	change({ id: child.id, image: file, imageRevealed: true });
	expect(seen()[0].path).toEqual(['The Reach', 'Old Port']);
	present(gm.campaignId, publicPicture(db, gm.campaignId, child.id));
	expect(presentation(gm.campaignId)?.image).toBe(file);
	change({ closed: true });
	expect(refreshPresentation(db, gm.campaignId)).toBeNull();
	expect(seen()).toEqual([]);
	expect(load(file)).toBe(false);
});

test('replacements are private, undo restores the reveal and the gallery keeps referenced art', () => {
	const first = picture();
	change({ image: first.file, imageRevealed: true });
	const replacement = change({ image: picture().file });
	expect(seen()).toEqual([]);
	perform(db, gm, { t: 'history.revert', seq: replacement.seq });
	expect(seen()[0].image).toBe(first.file);
	expect(removeFromGallery(db, gm, first.id)).toEqual([]);
	expect(load(first.file)).toBe(true);
	change({ image: null });
	expect(load(first.file)).toBe(false);
});

test('undo cannot accidentally reveal a different painting or delete a newly illustrated region', () => {
	const created = perform(db, gm, {
		t: 'region.create',
		mapId: root,
		name: 'Bay',
		points: [
			[0, 0],
			[0.4, 0],
			[0.4, 0.5],
		],
	})[1];
	const id = created.entityId;
	change({ id, image: picture().file, imageRevealed: true });
	const hidden = change({ id, imageRevealed: false });
	change({ id, image: picture().file });
	for (const { seq } of [hidden, created]) {
		expect(() => perform(db, gm, { t: 'history.revert', seq })).toThrow();
	}
	expect(seen()).toEqual([]);
});
