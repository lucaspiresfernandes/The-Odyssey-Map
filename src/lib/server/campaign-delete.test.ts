// Deleting a whole campaign: what goes with it, what stays, and who may.

import { beforeEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { createGuest, createSession, getSessionUser, registerUser, type User } from './auth';
import {
	actorFor,
	createCampaign,
	deleteCampaign,
	getMembership,
	joinCampaign,
	listCampaigns,
	type Campaign
} from './campaigns';
import { openDb, type Db } from './db';
import { addToGallery, newImageFile } from './gallery';
import {
	campaigns,
	drawings,
	events,
	gallery,
	maps,
	markers,
	members,
	regions,
	seatClaims,
	tokens,
	users
} from './schema';
import { createSeat, knock } from './seats';
import { ActionError, perform, type Actor } from './world';
import type { Point, Region } from '../shared/types';

let db: Db;
let owner: User;
let gm: Actor;
let campaign: Campaign;
let mira: User;

const SQUARE: Point[] = [
	[0.1, 0.1],
	[0.4, 0.1],
	[0.4, 0.4],
	[0.1, 0.4]
];

const actorIn = (user: User, campaignId: string) =>
	actorFor(user, getMembership(db, campaignId, user.id)!);

/** A campaign with something of everything in it. Returns the files of its pictures. */
function fill(by: Actor, rootMapId: string): string[] {
	const made = perform(db, by, {
		t: 'region.create',
		mapId: rootMapId,
		name: 'The Bridge',
		points: SQUARE,
		kind: 'battle'
	});
	const field = (made[1].after as Region).targetMapId;
	// A world map inside the first, with one more inside that.
	const inner = perform(db, by, {
		t: 'region.create',
		mapId: rootMapId,
		name: 'Port Varr',
		points: SQUARE,
		kind: 'world'
	});
	const port = (inner[1].after as Region).targetMapId;
	perform(db, by, { t: 'region.create', mapId: port, name: 'The Docks', points: SQUARE, kind: 'world' });

	const chart = addToGallery(db, by, {
		kind: 'map',
		name: 'Chart',
		file: newImageFile('png'),
		width: 640,
		height: 480
	});
	const face = addToGallery(db, by, {
		kind: 'token',
		name: 'Ogre',
		file: newImageFile('png'),
		width: 64,
		height: 64
	});
	perform(db, by, { t: 'map.update', id: rootMapId, image: chart.file });
	perform(db, by, {
		t: 'marker.create',
		mapId: rootMapId,
		kind: 'world',
		type: 'quest',
		title: 'The Drowned Bell',
		x: 0.5,
		y: 0.5
	});
	perform(db, by, { t: 'token.create', mapId: field, name: 'Ogre', x: 0.5, y: 0.5, image: face.file });
	perform(db, by, {
		t: 'drawing.create',
		mapId: field,
		kind: 'text',
		points: [[0.2, 0.2]],
		text: 'Here',
		size: 1
	});
	return [chart.file, face.file];
}

const count = (table: SQLiteTable) => db.select().from(table).all().length;

function refusal(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof ActionError) return err.code;
		throw err;
	}
	return 'allowed';
}

beforeEach(async () => {
	db = openDb(':memory:');
	owner = await registerUser(db, 'keeper', 'correct horse battery');
	campaign = createCampaign(db, owner, 'The Sunless Reach');
	gm = actorIn(owner, campaign.id);
	mira = createGuest(db, 'Mira');
	joinCampaign(db, campaign.id, mira.id);
});

describe('deleting a campaign', () => {
	test('takes everything of it along, and hands back its pictures', () => {
		const files = fill(gm, campaign.rootMapId);
		knock(db, campaign.id, createSeat(db, gm, 'Odo').id);

		const gone = deleteCampaign(db, owner, campaign.id);
		expect(gone.name).toBe('The Sunless Reach');
		expect(gone.files.sort()).toEqual([...files].sort());
		expect(gone.people).toContain(owner.id);
		expect(gone.people).toContain(mira.id);

		expect(listCampaigns(db, owner.id)).toEqual([]);
		for (const table of [
			campaigns,
			maps,
			regions,
			markers,
			tokens,
			drawings,
			gallery,
			events,
			members,
			seatClaims
		]) {
			expect(count(table)).toBe(0);
		}
	});

	test('leaves every other campaign as it was', () => {
		const other = createCampaign(db, owner, 'The Other World');
		const kept = fill(actorIn(owner, other.id), other.rootMapId);
		fill(gm, campaign.rootMapId);
		const before = {
			maps: db.select().from(maps).where(eq(maps.campaignId, other.id)).all().length,
			events: db.select().from(events).where(eq(events.campaignId, other.id)).all().length
		};

		const gone = deleteCampaign(db, owner, campaign.id);
		expect(gone.files.some((file) => kept.includes(file))).toBe(false);

		expect(listCampaigns(db, owner.id).map((each) => each.name)).toEqual(['The Other World']);
		expect(db.select().from(maps).all().every((map) => map.campaignId === other.id)).toBe(true);
		expect(db.select().from(maps).all()).toHaveLength(before.maps);
		expect(db.select().from(events).all()).toHaveLength(before.events);
		expect(db.select().from(gallery).all().map((picture) => picture.file).sort()).toEqual(
			[...kept].sort()
		);
		expect(count(regions)).toBe(2 + 1);
		expect(count(markers)).toBe(1);
		expect(count(tokens)).toBe(1);
	});

	test('a seat that was only at this table goes with it, login and all', () => {
		const login = createSession(db, mira.id);
		deleteCampaign(db, owner, campaign.id);
		expect(getSessionUser(db, login)).toBeNull();
		expect(db.select().from(users).where(eq(users.id, mira.id)).get()).toBeUndefined();
	});

	test('a player who sits at another table as well is still there', () => {
		const other = createCampaign(db, owner, 'The Other World');
		joinCampaign(db, other.id, mira.id);
		const login = createSession(db, mira.id);

		deleteCampaign(db, owner, campaign.id);
		expect(getSessionUser(db, login)?.id).toBe(mira.id);
		expect(listCampaigns(db, mira.id).map((each) => each.name)).toEqual(['The Other World']);
	});

	test('a player with an account of their own keeps it, and so does the GM', async () => {
		const tovin = await registerUser(db, 'tovin', 'correct horse battery');
		joinCampaign(db, campaign.id, tovin.id);
		const login = createSession(db, owner.id);

		deleteCampaign(db, owner, campaign.id);
		expect(db.select().from(users).where(eq(users.id, tovin.id)).get()).toBeDefined();
		expect(getSessionUser(db, login)?.id).toBe(owner.id);
		expect(listCampaigns(db, tovin.id)).toEqual([]);
	});

	test('is the GM’s alone', async () => {
		const stranger = await registerUser(db, 'stranger', 'correct horse battery');
		expect(refusal(() => deleteCampaign(db, mira, campaign.id))).toBe('forbidden');
		// To someone who is no part of it, it is not there.
		expect(refusal(() => deleteCampaign(db, stranger, campaign.id))).toBe('not_found');
		expect(refusal(() => deleteCampaign(db, owner, 'no-such-campaign'))).toBe('not_found');
		expect(refusal(() => deleteCampaign(db, owner, undefined))).toBe('not_found');
		expect(listCampaigns(db, owner.id)).toHaveLength(1);
		expect(listCampaigns(db, mira.id)).toHaveLength(1);
	});
});
