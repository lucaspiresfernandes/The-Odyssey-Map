// Campaigns and who belongs to them.

import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { User } from './auth';
import type { Db } from './db';
import { newId, newToken } from './ids';
import { campaigns, events, gallery, maps, members, regions, sessions, users } from './schema';
import type { Actor } from './world';
import { ActionError, insertMap } from './world';
import { canEditWorld } from '../shared/rules';
import { LIMITS, type Role } from '../shared/types';

export interface Campaign {
	id: string;
	name: string;
	rootMapId: string;
	/** The date it is in the world, as the GM wrote it. Empty for none. */
	date: string;
}

export interface CampaignSummary extends Campaign {
	role: Role;
}

const campaignColumns = {
	id: campaigns.id,
	name: campaigns.name,
	rootMapId: campaigns.rootMapId,
	date: campaigns.date
};

export function createCampaign(db: Db, owner: User, rawName: unknown): Campaign {
	const name = typeof rawName === 'string' ? rawName.trim() : '';
	if (name.length < 1 || name.length > LIMITS.name) {
		throw new Error(`Give the campaign a name of up to ${LIMITS.name} characters.`);
	}
	if (owner.isGuest) throw new Error('Create an account to run your own campaign.');

	return db.transaction(
		(tx) => {
			const id = newId();
			const now = Date.now();
			// The root map is inserted before the campaign it points at, so the
			// foreign key check is deferred to the end of the transaction.
			tx.run(sql`PRAGMA defer_foreign_keys = ON`);
			const rootMapId = insertMap(tx, id, null, name);
			tx.insert(campaigns)
				.values({ id, name, ownerId: owner.id, inviteToken: newToken(), rootMapId, createdAt: now })
				.run();
			tx.insert(members).values({ campaignId: id, userId: owner.id, role: 'gm', joinedAt: now }).run();
			return { id, name, rootMapId, date: '' };
		},
		{ behavior: 'immediate' }
	);
}

/**
 * Deletes a campaign for good: its maps and everything on them, its
 * gallery, its encounters, its seats and its history. Only its GM does,
 * and nothing brings any of it back, which is why the browser asks first.
 *
 * A player with an account of their own keeps the account. A seat with no
 * account behind it was only ever a seat at this table, and goes with it,
 * unless its player sits at another table as well.
 *
 * Returns the files of its pictures, which are the caller's to remove, and
 * everyone who belonged to it, for whoever is at the table to be shown out.
 */
export function deleteCampaign(
	db: Db,
	user: User,
	campaignId: unknown
): { name: string; files: string[]; people: string[] } {
	return db.transaction(
		(tx) => {
			const campaign =
				typeof campaignId === 'string' ? getMembership(tx, campaignId, user.id) : null;
			// One they are no part of is, to them, one that isn't there.
			if (!campaign) throw new ActionError('not_found', 'That campaign is not there any more.');
			if (!canEditWorld(campaign.role)) {
				throw new ActionError('forbidden', 'Only the GM deletes a campaign.');
			}
			const id = campaign.id;

			const files = tx
				.select({ file: gallery.file })
				.from(gallery)
				.where(eq(gallery.campaignId, id))
				.all()
				.map((picture) => picture.file);
			const people = tx
				.select({
					id: users.id,
					guest: sql<boolean>`${users.passwordHash} IS NULL`.mapWith(Boolean)
				})
				.from(members)
				.innerJoin(users, eq(users.id, members.userId))
				.where(eq(members.campaignId, id))
				.all();

			// The maps point at each other, and the regions at the maps: what
			// holds what is checked once all of it has gone.
			tx.run(sql`PRAGMA defer_foreign_keys = ON`);
			const inCampaign = tx.select({ id: maps.id }).from(maps).where(eq(maps.campaignId, id));
			tx.delete(regions).where(inArray(regions.mapId, inCampaign)).run();
			// The history hangs on nothing, so nothing takes it along.
			tx.delete(events).where(eq(events.campaignId, id)).run();
			// What is on a map goes with the map. The maps, the gallery, the
			// encounters, who belongs and who is asking to go with the campaign.
			tx.delete(maps).where(eq(maps.campaignId, id)).run();
			tx.delete(campaigns).where(eq(campaigns.id, id)).run();

			for (const person of people) {
				if (!person.guest) continue;
				const elsewhere = tx
					.select({ campaignId: members.campaignId })
					.from(members)
					.where(eq(members.userId, person.id))
					.get();
				if (elsewhere) continue;
				tx.delete(sessions).where(eq(sessions.userId, person.id)).run();
				tx.delete(users).where(eq(users.id, person.id)).run();
			}

			return { name: campaign.name, files, people: people.map((person) => person.id) };
		},
		{ behavior: 'immediate' }
	);
}

export function listCampaigns(db: Db, userId: string): CampaignSummary[] {
	return db
		.select({ ...campaignColumns, role: members.role })
		.from(members)
		.innerJoin(campaigns, eq(campaigns.id, members.campaignId))
		.where(eq(members.userId, userId))
		.orderBy(desc(campaigns.createdAt))
		.all();
}

/** The campaign and this user's role in it, or null if they are not a member. */
export function getMembership(db: Db, campaignId: string, userId: string): CampaignSummary | null {
	const row = db
		.select({ ...campaignColumns, role: members.role })
		.from(members)
		.innerJoin(campaigns, eq(campaigns.id, members.campaignId))
		.where(and(eq(members.campaignId, campaignId), eq(members.userId, userId)))
		.get();
	return row ?? null;
}

/** Who a member is when they act on a campaign. */
export function actorFor(user: User, membership: CampaignSummary): Actor {
	return { userId: user.id, name: user.name, campaignId: membership.id, role: membership.role };
}

/** The date it is in a campaign's world. Empty for none. */
export function dateOf(db: Db, campaignId: string): string {
	return (
		db.select({ date: campaigns.date }).from(campaigns).where(eq(campaigns.id, campaignId)).get()
			?.date ?? ''
	);
}

/**
 * Says what date it is in the world, or with nothing, that there is none:
 * the GM's to do. It is kept as it was written, on one line, since the
 * calendar is the setting's own. Returns the date as it was kept.
 *
 * It is no event and has no undo: the GM writes the old date back.
 */
export function setDate(db: Db, actor: Actor, raw: unknown): string {
	if (!canEditWorld(actor.role)) throw new ActionError('forbidden', 'Only the GM sets the date.');
	if (typeof raw !== 'string') throw new ActionError('invalid', 'Malformed request.');
	const date = raw.replace(/\s+/g, ' ').trim();
	if (date.length > LIMITS.date) {
		throw new ActionError('invalid', `Keep the date to ${LIMITS.date} characters.`);
	}
	db.update(campaigns).set({ date }).where(eq(campaigns.id, actor.campaignId)).run();
	return date;
}

export function getInviteToken(db: Db, campaignId: string): string {
	return db
		.select({ inviteToken: campaigns.inviteToken })
		.from(campaigns)
		.where(eq(campaigns.id, campaignId))
		.get()!.inviteToken;
}

export function findCampaignByInvite(db: Db, token: string): Campaign | null {
	const row = db
		.select(campaignColumns)
		.from(campaigns)
		.where(eq(campaigns.inviteToken, token))
		.get();
	return row ?? null;
}

/** Adds the user as a player. Existing members, the GM included, keep their role. */
export function joinCampaign(db: Db, campaignId: string, userId: string) {
	db.insert(members)
		.values({ campaignId, userId, role: 'player', joinedAt: Date.now() })
		.onConflictDoNothing()
		.run();
}
