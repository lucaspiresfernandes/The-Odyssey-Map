// Every change to a campaign's world goes through this module.
//
// The app calls `perform` with the actor it authenticated and the raw command
// it received, whether that came straight from a browser or was forwarded by
// the WebSocket server. This module validates the input, checks permissions,
// writes the change, and appends one row per change to the event log, all in
// a single transaction.

import { and, count, eq, gt, inArray, isNull, max, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Db } from './db';
import { newId } from './ids';
import {
	asBool,
	asCellFeet,
	asCoord,
	asGrid,
	asId,
	asImageFile,
	asMapKind,
	asMarkerChanges,
	asPoints,
	asRecord,
	asSeenBy,
	asText,
	asTokenChanges,
	fail,
	sameList,
	viewerOf,
	type Actor
} from './inputs';
import {
	drawings,
	events,
	gallery,
	maps,
	markers,
	members,
	regions,
	tokens,
	users
} from './schema';
import { fogOf, isEye, isFogged, sightOf, type Sight } from '../shared/fog';
import {
	canChangeDrawing,
	canAddMarker,
	canEditMarkerKind,
	canEditWorld,
	canEndTurn,
	canEnterRegion,
	canCountToken,
	canHideDrawing,
	canHideToken,
	canRemoveMarker,
	canRestoreToken,
	canSeeDrawing,
	canSeeEvent,
	canSeeMarker,
	canSeeToken,
	roleOf,
	type Who
} from '../shared/rules';
import { copyName } from '../shared/naming';
import { nextTurn, previousTurn } from '../shared/turns';
import {
	DEFAULT_MAP_SIZE,
	DIAGONALS,
	DRAWING_SIZE,
	INK_COLORS,
	LIMITS,
	TOKEN_COLORS,
	UNITS,
	isTemplate,
	type Command,
	type Diagonal,
	type Drawing,
	type DrawingKind,
	type EntityType,
	type EventAction,
	type Fog,
	type FogMark,
	type GalleryKind,
	type Grid,
	type MapInfo,
	type MapKind,
	type Marker,
	type MarkerKind,
	type Point,
	type Rect,
	type Region,
	type StoredEvent,
	type Token,
	type Turns,
	type Units
} from '../shared/types';

// Who is asking, the refusal they are sent, and what a command's values are
// checked with are in `inputs.ts`. They are handed on from here, where the
// rest of the app has always found them.
export {
	ActionError,
	ERROR_STATUS,
	IMAGE_FILE_PATTERN,
	asCount,
	asMarks,
	asOutline,
	asText,
	asTokenChanges,
	asTokenSize,
	viewerOf,
	type Actor,
	type ErrorCode
} from './inputs';

// -------------------------------------------------------------- selections

// The columns that make up each entity as the rest of the app knows it.
// Selecting with one of these gives a `Marker`, `Region` or `MapInfo` as is.

export const markerColumns = {
	id: markers.id,
	mapId: markers.mapId,
	kind: markers.kind,
	type: markers.type,
	title: markers.title,
	description: markers.description,
	x: markers.x,
	y: markers.y,
	hidden: markers.hidden,
	seenBy: markers.seenBy,
	locked: markers.locked,
	image: markers.image,
	authorId: markers.authorId,
	authorName: markers.authorName,
	updatedAt: markers.updatedAt
};

/** The map a region leads to. A region takes its name from it. */
export const targetMap = alias(maps, 'target');

/** Needs `targetMap` joined on `regions.targetMapId`. */
export const regionColumns = {
	id: regions.id,
	mapId: regions.mapId,
	targetMapId: regions.targetMapId,
	name: targetMap.name,
	kind: targetMap.kind,
	points: regions.points,
	image: regions.image,
	description: regions.description,
	imageRevealed: regions.imageRevealed,
	hidden: regions.hidden,
	seenBy: regions.seenBy,
	closed: regions.closed
};

export const mapColumns = {
	id: maps.id,
	campaignId: maps.campaignId,
	parentId: maps.parentId,
	name: maps.name,
	kind: maps.kind,
	grid: maps.grid,
	cellFeet: maps.cellFeet,
	fog: maps.fog,
	turns: maps.turns,
	miles: maps.miles,
	dayMiles: maps.dayMiles,
	units: maps.units,
	diagonal: maps.diagonal,
	sight: maps.sight,
	imageFile: maps.imageFile,
	width: maps.width,
	height: maps.height
};

export const tokenColumns = {
	id: tokens.id,
	mapId: tokens.mapId,
	name: tokens.name,
	color: tokens.color,
	outline: tokens.outline,
	image: tokens.image,
	x: tokens.x,
	y: tokens.y,
	size: tokens.size,
	rotation: tokens.rotation,
	locked: tokens.locked,
	marks: tokens.marks,
	count: tokens.count,
	countHidden: tokens.countHidden,
	ownerId: tokens.ownerId,
	ownerName: tokens.ownerName,
	characterAt: tokens.characterAt,
	hidden: tokens.hidden,
	seenBy: tokens.seenBy,
	updatedAt: tokens.updatedAt
};

export const drawingColumns = {
	id: drawings.id,
	mapId: drawings.mapId,
	kind: drawings.kind,
	points: drawings.points,
	text: drawings.text,
	color: drawings.color,
	size: drawings.size,
	hidden: drawings.hidden,
	seenBy: drawings.seenBy,
	authorId: drawings.authorId,
	authorName: drawings.authorName,
	updatedAt: drawings.updatedAt
};

/** The map a region is drawn on: the fog there can keep the region out of sight. */
const outerMap = alias(maps, 'outer');

/**
 * The regions on the way to a map, the one that leads to it first and the
 * one drawn on the first map of the campaign last. Each comes with the fog
 * of the map it is drawn on.
 */
export function doorsTo(db: Db, mapId: string) {
	const doors = [];
	let id = mapId;
	for (let depth = 0; depth < 64; depth++) {
		const door = db
			.select({
				id: regions.id,
				mapId: regions.mapId,
				targetMapId: regions.targetMapId,
				points: regions.points,
				hidden: regions.hidden,
				seenBy: regions.seenBy,
				closed: regions.closed,
				fog: outerMap.fog
			})
			.from(regions)
			.innerJoin(outerMap, eq(outerMap.id, regions.mapId))
			.where(eq(regions.targetMapId, id))
			.get();
		// No region leads to the root map. It is always open.
		if (!door) break;
		doors.push(door);
		id = door.mapId;
	}
	return doors;
}

/**
 * True when someone is kept out of this map: a region on the way to it is
 * hidden from them, closed, or still under the fog of the map it is drawn
 * on. Nothing is kept from the GM. With nobody named, it is asked of a
 * player who is let in on no secret: what the whole table may open.
 */
export function isConcealed(db: Db, mapId: string, who: Who = 'player'): boolean {
	if (roleOf(who) === 'gm') return false;
	return doorsTo(db, mapId).some((door) => !canEnterRegion(who, door, door.fog));
}

// Every lookup is scoped to the actor's campaign, so an id from another
// campaign behaves exactly like an id that does not exist. So does, for a
// player, anything on a map they are kept out of.

function findMap(db: Db, actor: Actor, id: string): MapInfo {
	const map = db
		.select(mapColumns)
		.from(maps)
		.where(and(eq(maps.id, id), eq(maps.campaignId, actor.campaignId)))
		.get();
	if (!map || isConcealed(db, id, viewerOf(actor))) {
		fail('not_found', 'That map does not exist.');
	}
	return map;
}

function findMarker(
	db: Db,
	actor: Actor,
	id: string
): { marker: Marker; deletedAt: number | null } {
	const row = db
		.select({ marker: markerColumns, deletedAt: markers.deletedAt, fog: maps.fog })
		.from(markers)
		.innerJoin(maps, eq(maps.id, markers.mapId))
		.where(and(eq(markers.id, id), eq(maps.campaignId, actor.campaignId)))
		.get();
	// A player asking about a world marker they cannot see, or any marker on
	// a map they are kept out of, gets the same answer as for an id that was
	// never used.
	const viewer = viewerOf(actor);
	const secret =
		row &&
		(!canSeeMarker(viewer, row.marker, row.fog) || isConcealed(db, row.marker.mapId, viewer));
	if (!row || secret) fail('not_found', 'That marker does not exist.');
	return { marker: row.marker, deletedAt: row.deletedAt };
}

/**
 * What the players' tokens see between them on a map where the fog follows
 * the tokens, as they stand now. Null on any other map.
 */
export function sightOn(db: Db, map: MapInfo): Sight | null {
	if (map.kind !== 'battle' || map.sight == null) return null;
	const here = db
		.select({ x: tokens.x, y: tokens.y, ownerId: tokens.ownerId, hidden: tokens.hidden })
		.from(tokens)
		.where(and(eq(tokens.mapId, map.id), isNull(tokens.deletedAt)))
		.all();
	return sightOf(map, here);
}

function findToken(db: Db, actor: Actor, id: string): { token: Token; deletedAt: number | null } {
	const row = db
		.select({ token: tokenColumns, deletedAt: tokens.deletedAt, map: mapColumns })
		.from(tokens)
		.innerJoin(maps, eq(maps.id, tokens.mapId))
		.where(and(eq(tokens.id, id), eq(maps.campaignId, actor.campaignId)))
		.get();
	// As with a hidden marker: to a player, a token they cannot see was never
	// there. That goes for one under the fog as well, and for one out of
	// sight where the fog follows the tokens. A token that gives the table
	// its sight is never out of it, on the map or just taken off it.
	const viewer = viewerOf(actor);
	const secret =
		row &&
		actor.role !== 'gm' &&
		(!canSeeToken(
			viewer,
			row.token,
			row.map.fog,
			isEye(row.token) ? null : sightOn(db, row.map)
		) ||
			isConcealed(db, row.token.mapId, viewer));
	if (!row || secret) fail('not_found', 'That token does not exist.');
	return { token: row.token, deletedAt: row.deletedAt };
}

/**
 * A player puts a token only where they can see: one that went under the
 * fog would be lost to them. The GM puts them anywhere. This is the fog the
 * GM laid by hand. Where the fog follows the tokens, a player's token goes
 * anywhere, and sees around itself where it lands.
 */
function requireInSight(actor: Actor, fog: Fog, x: number, y: number) {
	if (actor.role !== 'gm' && isFogged(fog, [x, y])) {
		fail('conflict', 'That spot is under the fog.');
	}
}

function findDrawing(
	db: Db,
	actor: Actor,
	id: string
): { drawing: Drawing; deletedAt: number | null } {
	const row = db
		.select({ drawing: drawingColumns, deletedAt: drawings.deletedAt })
		.from(drawings)
		.innerJoin(maps, eq(maps.id, drawings.mapId))
		.where(and(eq(drawings.id, id), eq(maps.campaignId, actor.campaignId)))
		.get();
	// To a player, a drawing the GM keeps out of their sight was never drawn.
	const viewer = viewerOf(actor);
	const secret =
		row && (!canSeeDrawing(viewer, row.drawing) || isConcealed(db, row.drawing.mapId, viewer));
	if (!row || secret) fail('not_found', 'That drawing does not exist.');
	return row;
}


/**
 * A picture of this campaign's that the actor may put to use, by its file
 * name. The GM may use any of them. One the GM has taken out of the gallery
 * counts for as long as it is kept: undo may be putting it back where it
 * was.
 *
 * A player picks from what the GM has revealed in the gallery, from the
 * pictures they added themself, and from what a token of their own wears
 * already, which is how their character keeps a picture the GM gave it. To
 * them any other picture is the same as one that isn't there. `restoring`
 * is for undo, which puts back what was there before, whatever it was.
 *
 * `kind` is the shelf it has to be on: a map image to lay under a map, a
 * token picture to put on a token. Null takes one off either, which is what
 * the card of a marker shows.
 */
export function findPicture(
	db: Db,
	actor: Actor,
	file: string,
	kind: GalleryKind | null,
	restoring = false
) {
	const anyOfThem = actor.role === 'gm' || restoring;
	const row = db
		.select({
			file: gallery.file,
			width: gallery.width,
			height: gallery.height,
			hidden: gallery.hidden,
			ownerId: gallery.ownerId,
			deletedAt: gallery.deletedAt
		})
		.from(gallery)
		.where(
			and(
				eq(gallery.file, file),
				eq(gallery.campaignId, actor.campaignId),
				kind ? eq(gallery.kind, kind) : undefined
			)
		)
		.get();
	if (!row) fail('conflict', 'That picture is no longer in the gallery.');
	const { hidden, ownerId, deletedAt, ...picture } = row;
	const onShow = deletedAt === null && (!hidden || ownerId === actor.userId);
	if (!anyOfThem && !onShow && !wornByOwn(db, actor.campaignId, actor.userId, file)) {
		fail('conflict', 'That picture is no longer in the gallery.');
	}
	return picture;
}

/**
 * Whether a token that is this player's wears the picture, on any map of the
 * campaign, on it or taken off it: their own character's face is theirs to
 * use again, and to load, wherever that token is now.
 */
export function wornByOwn(db: Db, campaignId: string, userId: string, file: string): boolean {
	const worn = db
		.select({ id: tokens.id })
		.from(tokens)
		.innerJoin(maps, eq(maps.id, tokens.mapId))
		.where(and(eq(maps.campaignId, campaignId), eq(tokens.image, file), eq(tokens.ownerId, userId)))
		.get();
	return Boolean(worn);
}

function findRegion(db: Db, actor: Actor, id: string): Region {
	const row = db
		.select(regionColumns)
		.from(regions)
		.innerJoin(maps, eq(maps.id, regions.mapId))
		.innerJoin(targetMap, eq(targetMap.id, regions.targetMapId))
		.where(and(eq(regions.id, id), eq(maps.campaignId, actor.campaignId)))
		.get();
	return row ?? fail('not_found', 'That region does not exist.');
}

// ------------------------------------------------------------------ events

function record(
	db: Db,
	actor: Actor,
	mapId: string,
	entity: EntityType,
	action: EventAction,
	before: StoredEvent['before'],
	after: StoredEvent['after']
): StoredEvent {
	const event = {
		campaignId: actor.campaignId,
		mapId,
		actorId: actor.userId,
		actorName: actor.name,
		at: Date.now(),
		entity,
		entityId: (after ?? before)!.id,
		action,
		before,
		after
	};
	const { seq } = db.insert(events).values(event).returning({ seq: events.seq }).get();
	return { seq, ...event };
}

/** Events newer than `seq`, across all campaigns, oldest first. */
export function eventsAfter(db: Db, seq: number, limit = 500): StoredEvent[] {
	return db.select().from(events).where(gt(events.seq, seq)).orderBy(events.seq).limit(limit).all();
}

export function latestSeq(db: Db, campaignId?: string): number {
	const row = db
		.select({ seq: max(events.seq) })
		.from(events)
		.where(campaignId ? eq(events.campaignId, campaignId) : undefined)
		.get();
	return row?.seq ?? 0;
}

// ----------------------------------------------------------------- markers

function readMarker(db: Db, id: string): Marker {
	return db.select(markerColumns).from(markers).where(eq(markers.id, id)).get()!;
}

function requireMarkerEdit(actor: Actor, kind: MarkerKind) {
	if (!canEditMarkerKind(actor.role, kind)) {
		fail('forbidden', 'Only the GM can change world markers.');
	}
}

/** For deleting a marker and for bringing a deleted one back. */
function requireMarkerRemoval(actor: Actor, marker: Marker, what: 'delete' | 'restore') {
	requireMarkerEdit(actor, marker.kind);
	if (!canRemoveMarker(actor.role, actor.userId, marker)) {
		fail('forbidden', `Only ${marker.authorName} or the GM can ${what} this note.`);
	}
}

function createMarker(db: Db, actor: Actor, raw: Record<string, unknown>): StoredEvent[] {
	const map = findMap(db, actor, asId(raw.mapId));
	if (map.kind === 'battle') fail('invalid', 'Markers and notes go on world maps.');
	if (raw.kind !== 'world' && raw.kind !== 'player') fail('invalid', 'Unknown marker kind.');
	const kind: MarkerKind = raw.kind;
	if (!canAddMarker(actor.role, kind)) {
		fail(
			'forbidden',
			kind === 'world' ? 'Only the GM can add world markers.' : 'Table notes are for the players to add.'
		);
	}

	const input = asMarkerChanges(db, actor, raw);
	if (input.title === undefined) fail('invalid', "The title can't be empty.");
	if (input.x === undefined || input.y === undefined) fail('invalid', 'The marker needs a position.');
	// Hiding is a GM tool for world markers. Table notes are always shared.
	const hidden = kind === 'world' && input.hidden === true;
	// So is the picture on its card, off either shelf of the gallery.
	const image = input.image ?? null;
	if (image) {
		if (kind !== 'world') fail('invalid', 'Only world markers carry a picture.');
		findPicture(db, actor, image, null);
	}

	const id = newId();
	const now = Date.now();
	db.insert(markers)
		.values({
			id,
			mapId: map.id,
			kind,
			// A table note is a note and nothing else: only a world marker has a type to choose.
			type: kind === 'world' ? (input.type ?? 'note') : 'note',
			title: input.title,
			description: input.description ?? '',
			x: input.x,
			y: input.y,
			hidden,
			// A secret is something hidden: what everyone sees is shared with nobody in particular.
			seenBy: hidden ? (input.seenBy ?? []) : [],
			// Locking is the GM's as well: a table note is read by all who see it.
			locked: kind === 'world' && input.locked === true,
			image,
			authorId: actor.userId,
			authorName: actor.name,
			createdAt: now,
			updatedAt: now
		})
		.run();
	return [record(db, actor, map.id, 'marker', 'create', null, readMarker(db, id))];
}

function updateMarker(db: Db, actor: Actor, id: string, rawChanges: unknown): StoredEvent[] {
	const { marker: before, deletedAt } = findMarker(db, actor, id);
	requireMarkerEdit(actor, before.kind);
	if (deletedAt !== null) fail('conflict', 'That marker was deleted. Restore it first.');

	const changes = asMarkerChanges(db, actor, rawChanges);
	if ((changes.hidden !== undefined || changes.seenBy !== undefined) && before.kind !== 'world') {
		fail('invalid', 'Only world markers can be hidden.');
	}
	if (changes.locked !== undefined && before.kind !== 'world') {
		fail('invalid', 'Only world markers can be locked.');
	}
	if (changes.image && before.kind !== 'world') {
		fail('invalid', 'Only world markers carry a picture.');
	}

	const after: Marker = { ...before, ...changes };
	// A table note stays a note, whatever type it is asked to be.
	if (before.kind === 'player') after.type = 'note';
	// Revealed to everyone, it is a secret with nobody.
	if (!after.hidden) after.seenBy = [];
	if (!MARKER_FIELDS.some((field) => markerDiffers(before, after, field))) return [];
	// A card only ever shows a picture the campaign still has. Undo is held
	// to that as well: one taken out of the gallery and gone from disk since
	// can't be put back.
	if (after.image && after.image !== before.image) findPicture(db, actor, after.image, null);

	after.updatedAt = Date.now();
	db.update(markers)
		.set({
			type: after.type,
			title: after.title,
			description: after.description,
			x: after.x,
			y: after.y,
			hidden: after.hidden,
			seenBy: after.seenBy,
			locked: after.locked ?? false,
			image: after.image ?? null,
			updatedAt: after.updatedAt
		})
		.where(eq(markers.id, id))
		.run();
	return [record(db, actor, before.mapId, 'marker', 'update', before, after)];
}

function deleteMarker(db: Db, actor: Actor, id: string): StoredEvent[] {
	const { marker, deletedAt } = findMarker(db, actor, id);
	requireMarkerRemoval(actor, marker, 'delete');
	if (deletedAt !== null) fail('conflict', 'That marker is already deleted.');

	// Soft delete: the row stays, so a restore brings back the same marker.
	db.update(markers).set({ deletedAt: Date.now() }).where(eq(markers.id, id)).run();
	return [record(db, actor, marker.mapId, 'marker', 'delete', marker, null)];
}

function restoreMarker(db: Db, actor: Actor, id: string): StoredEvent[] {
	const { marker, deletedAt } = findMarker(db, actor, id);
	requireMarkerRemoval(actor, marker, 'restore');
	if (deletedAt === null) fail('conflict', 'That marker is already on the map.');
	// From when a world map could still be turned into a battle map: a
	// marker deleted before that has no map to come back to.
	if (readMap(db, marker.mapId).kind === 'battle') {
		fail('conflict', 'That marker was on what is now a battle map, which holds none.');
	}

	db.update(markers).set({ deletedAt: null, updatedAt: Date.now() }).where(eq(markers.id, id)).run();
	return [record(db, actor, marker.mapId, 'marker', 'restore', null, readMarker(db, id))];
}

// ------------------------------------------------------------------ tokens

/**
 * A player of this campaign, by user id, with what they are called: who a
 * token can be handed to.
 */
function findPlayer(db: Db, actor: Actor, id: string): { id: string; name: string } {
	const player = db
		.select({ id: users.id, name: users.name })
		.from(members)
		.innerJoin(users, eq(users.id, members.userId))
		.where(
			and(
				eq(members.campaignId, actor.campaignId),
				eq(members.userId, id),
				eq(members.role, 'player')
			)
		)
		.get();
	return player ?? fail('not_found', 'That player is not in this campaign.');
}

function readToken(db: Db, id: string): Token {
	return db.select(tokenColumns).from(tokens).where(eq(tokens.id, id)).get()!;
}

/**
 * Anyone who sees a token can take it off the map. Putting a deleted one
 * back is the GM's. `undoing` is the one way round that: a player who took
 * a token off the map may change their mind about it. Undo only ever
 * reaches a player's own changes, so that is all it opens.
 */
function requireTokenRestore(actor: Actor, undoing: boolean) {
	if (!canRestoreToken(actor.role) && !undoing) {
		fail('forbidden', 'Only the GM can restore a token.');
	}
}

function createToken(db: Db, actor: Actor, raw: Record<string, unknown>): StoredEvent[] {
	const map = findMap(db, actor, asId(raw.mapId));
	if (map.kind !== 'battle') fail('invalid', 'Tokens go on battle maps.');

	const input = asTokenChanges(db, actor, raw);
	if (input.name === undefined) fail('invalid', "The name can't be empty.");
	// Only the GM has anything to hide.
	const hidden = actor.role === 'gm' && input.hidden === true;
	if (input.x === undefined || input.y === undefined) fail('invalid', 'The token needs a position.');
	requireInSight(actor, map.fog, input.x, input.y);

	// A token wears a picture out of the gallery. For a player that is one
	// the GM has revealed.
	const image = input.image ?? null;
	if (image) findPicture(db, actor, image, 'token');
	// A token a player puts down is their own. The GM's is nobody's, unless
	// they say whose.
	const owner =
		actor.role === 'gm'
			? input.ownerId
				? findPlayer(db, actor, input.ownerId)
				: null
			: { id: actor.userId, name: actor.name };
	const id = newId();
	const now = Date.now();
	db.insert(tokens)
		.values({
			id,
			mapId: map.id,
			name: input.name,
			color: input.color ?? TOKEN_COLORS[0],
			outline: input.outline ?? null,
			image,
			x: input.x,
			y: input.y,
			size: input.size ?? 1,
			rotation: input.rotation ?? 0,
			locked: input.locked === true,
			marks: input.marks ?? [],
			count: input.count ?? null,
			// Only the GM has a number to keep.
			countHidden: actor.role === 'gm' && input.countHidden === true,
			ownerId: owner?.id ?? null,
			ownerName: owner?.name ?? null,
			// Put down as someone's character, it is theirs from now on.
			characterAt: owner && input.character === true ? now : null,
			hidden,
			seenBy: hidden ? (input.seenBy ?? []) : [],
			createdAt: now,
			updatedAt: now
		})
		.run();
	return [record(db, actor, map.id, 'token', 'create', null, readToken(db, id))];
}

/**
 * Puts a copy of a token beside it: the same in everything but where it
 * stands and what it is called, and never locked, so it can be dragged to
 * its place. It takes the next number after its name: the copy of "Goblin"
 * is "Goblin 2", and the copy of that "Goblin 3". Anyone who sees a token
 * can copy it.
 */
function duplicateToken(db: Db, actor: Actor, id: string): StoredEvent[] {
	const { token, deletedAt } = findToken(db, actor, id);
	if (deletedAt !== null) fail('conflict', 'That token was deleted.');
	const map = readMap(db, token.mapId);
	if (map.kind !== 'battle') fail('invalid', 'Tokens go on battle maps.');

	// Its own width to the right, or as many more as it takes to find room.
	// Where the map ends that way, to the left instead.
	const step = (token.size * map.grid.size) / map.width;
	const taken = db
		.select(tokenColumns)
		.from(tokens)
		.where(and(eq(tokens.mapId, token.mapId), isNull(tokens.deletedAt)))
		.all();
	// It is numbered after the tokens this person can see: a number that
	// skipped would tell a player of the goblins they can't.
	const sight = actor.role === 'gm' ? null : sightOf(map, taken);
	const viewer = viewerOf(actor);
	const names = taken
		.filter((each) => canSeeToken(viewer, each, map.fog, sight))
		.map((each) => each.name);
	const free = (x: number) =>
		x >= 0 &&
		x <= 1 &&
		!taken.some((t) => Math.abs(t.x - x) < step / 2 && Math.abs(t.y - token.y) < step / 2);
	const spots = [1, 2, 3, 4, 5, 6].flatMap((n) => [token.x + n * step, token.x - n * step]);
	const fallback = token.x + step <= 1 ? token.x + step : Math.max(0, token.x - step);
	const x =
		spots.filter((x) => x > token.x).find(free) ?? spots.find(free) ?? fallback;
	requireInSight(actor, map.fog, x, token.y);
	const copy = newId();
	const now = Date.now();
	db.insert(tokens)
		.values({
			id: copy,
			mapId: token.mapId,
			name: copyName(token.name, names),
			color: token.color,
			outline: token.outline,
			image: token.image,
			x,
			y: token.y,
			size: token.size,
			rotation: token.rotation,
			locked: false,
			marks: token.marks,
			count: token.count,
			// A copy keeps a number that is kept, and keeps it kept: a player who
			// copies the token is sent the copy without it, like the token itself.
			countHidden: token.countHidden ?? false,
			// A copy of someone's token is theirs too: the wolf beside the ranger.
			ownerId: token.ownerId ?? null,
			ownerName: token.ownerName ?? null,
			// But it is not their character: that is the one it was copied from.
			characterAt: null,
			hidden: token.hidden,
			seenBy: token.seenBy,
			createdAt: now,
			updatedAt: now
		})
		.run();
	return [record(db, actor, token.mapId, 'token', 'create', null, readToken(db, copy))];
}

const TOKEN_FIELDS = [
	'name',
	'color',
	'outline',
	'image',
	'x',
	'y',
	'size',
	'rotation',
	'locked',
	'marks',
	'count',
	'countHidden',
	'ownerId',
	'characterAt',
	'hidden',
	'seenBy'
] as const;
/** What a lock holds in place. */
const TOKEN_PLACING = ['x', 'y', 'size', 'rotation'] as const;

/**
 * Whether a field of a token is not what it was. Its marks are a list, and
 * so are the players it is a secret with: they are compared by what is in
 * them. A token from before there were marks has none, which is the same as
 * an empty list, and one from before tokens carried a number has no number.
 */
function tokenDiffers(before: Token, after: Token, field: (typeof TOKEN_FIELDS)[number]): boolean {
	if (field === 'marks' || field === 'seenBy') return !sameList(before[field], after[field]);
	if (field === 'count') return (before.count ?? null) !== (after.count ?? null);
	// One from before a number could be kept keeps none.
	if (field === 'countHidden') return (before.countHidden ?? false) !== (after.countHidden ?? false);
	// One from before tokens could be someone's is nobody's.
	if (field === 'ownerId') return (before.ownerId ?? null) !== (after.ownerId ?? null);
	// And one from before a token could be someone's character is nobody's.
	if (field === 'characterAt') return (before.characterAt ?? null) !== (after.characterAt ?? null);
	return before[field] !== after[field];
}

/** `restoring` says this is undo, putting back what an earlier change took away. */
function updateToken(
	db: Db,
	actor: Actor,
	id: string,
	rawChanges: unknown,
	restoring = false
): StoredEvent[] {
	const { token: before, deletedAt } = findToken(db, actor, id);
	if (deletedAt !== null) fail('conflict', 'That token was deleted. Restore it first.');

	const changes = asTokenChanges(db, actor, rawChanges);
	// Hiding is the GM's, and so is saying who a hidden token is a secret
	// with. Everything else about a token is the whole table's.
	if (!canHideToken(actor.role) && (changes.hidden !== undefined || changes.seenBy !== undefined)) {
		fail('forbidden', 'Only the GM can hide a token.');
	}
	// So is saying whose token it is.
	const handed = changes.ownerId !== undefined && changes.ownerId !== (before.ownerId ?? null);
	if (handed && actor.role !== 'gm') fail('forbidden', 'Only the GM says whose token it is.');
	// And keeping its number from the table. A number that is kept is the
	// GM's alone to change: a player is not sent it, and would be writing
	// over what they can't see.
	const kept = changes.countHidden !== undefined && changes.countHidden !== (before.countHidden ?? false);
	if (kept && actor.role !== 'gm') {
		fail('forbidden', 'Only the GM keeps a token’s number from the table.');
	}
	// Whatever number they send: one that happened to be right would
	// otherwise be told apart from one that was wrong.
	if (changes.count !== undefined && !canCountToken(actor.role, before)) {
		fail('forbidden', `The GM keeps the number of “${before.name}”.`);
	}

	// Whether it is its owner's character is said apart from the rest: what
	// is kept is when it was said.
	const { character, ...rest } = changes;
	const after: Token = { ...before, ...rest, characterAt: before.characterAt ?? null };
	if (handed) {
		const owner = changes.ownerId ? findPlayer(db, actor, changes.ownerId) : null;
		after.ownerId = owner?.id ?? null;
		after.ownerName = owner?.name ?? null;
		// It was the character of whoever had it, and is not the next one's
		// unless that is said too.
		after.characterAt = null;
	}
	if (character !== undefined) {
		// A character is someone's: the GM says so of any token that is a
		// player's, and a player of their own.
		if (character && !after.ownerId) {
			fail('invalid', 'Only a token that is a player’s can be their character.');
		}
		if (actor.role !== 'gm' && after.ownerId !== actor.userId) {
			fail('forbidden', 'Only the GM says which token is someone else’s character.');
		}
		// Said again of one that is already, it is still said last.
		after.characterAt = character ? Date.now() : null;
	}
	// Revealed to everyone, it is a secret with nobody.
	if (!after.hidden) after.seenBy = [];
	if (!TOKEN_FIELDS.some((field) => tokenDiffers(before, after, field))) return [];
	// A lock holds until it is taken off. The same change can do both.
	if (before.locked && after.locked && TOKEN_PLACING.some((f) => before[f] !== after[f])) {
		fail('conflict', 'That token is locked. Unlock it first.');
	}
	if (before.x !== after.x || before.y !== after.y) {
		requireInSight(actor, readMap(db, before.mapId).fog, after.x, after.y);
	}
	if (after.image && after.image !== before.image) {
		// Undo may hand a player's token back a picture the GM gave it and
		// has not revealed: it is the token's own past, not a pick.
		findPicture(db, actor, after.image, 'token', restoring);
	}

	after.updatedAt = Date.now();
	db.update(tokens)
		.set({
			name: after.name,
			color: after.color,
			outline: after.outline,
			image: after.image,
			x: after.x,
			y: after.y,
			size: after.size,
			rotation: after.rotation,
			locked: after.locked,
			marks: after.marks,
			count: after.count,
			countHidden: after.countHidden ?? false,
			ownerId: after.ownerId ?? null,
			ownerName: after.ownerName ?? null,
			characterAt: after.characterAt,
			hidden: after.hidden,
			seenBy: after.seenBy,
			updatedAt: after.updatedAt
		})
		.where(eq(tokens.id, id))
		.run();
	return [record(db, actor, before.mapId, 'token', 'update', before, after)];
}

function deleteToken(db: Db, actor: Actor, id: string): StoredEvent[] {
	const { token, deletedAt } = findToken(db, actor, id);
	if (deletedAt !== null) fail('conflict', 'That token is already deleted.');

	db.update(tokens).set({ deletedAt: Date.now() }).where(eq(tokens.id, id)).run();
	return [record(db, actor, token.mapId, 'token', 'delete', token, null)];
}

function restoreToken(db: Db, actor: Actor, id: string, undoing = false): StoredEvent[] {
	const { token, deletedAt } = findToken(db, actor, id);
	requireTokenRestore(actor, undoing);
	if (deletedAt === null) fail('conflict', 'That token is already on the map.');

	db.update(tokens).set({ deletedAt: null, updatedAt: Date.now() }).where(eq(tokens.id, id)).run();
	return [record(db, actor, token.mapId, 'token', 'restore', null, readToken(db, id))];
}

// ---------------------------------------------------------------- drawings

function readDrawing(db: Db, id: string): Drawing {
	return db.select(drawingColumns).from(drawings).where(eq(drawings.id, id)).get()!;
}

function requireDrawingChange(actor: Actor, drawing: Drawing, what: string) {
	if (!canChangeDrawing(actor.role, actor.userId, drawing)) {
		fail('forbidden', `Only ${drawing.authorName} or the GM can ${what} this drawing.`);
	}
}

/** Five decimal places put a point within a hundredth of a pixel on any map. */
const rounded = (n: number) => Math.round(n * 1e5) / 1e5;

function asDrawingPoints(value: unknown, kind: DrawingKind): Point[] {
	if (!Array.isArray(value) || value.length > LIMITS.drawingPoints) {
		fail('invalid', 'That drawing could not be kept.');
	}
	const template = isTemplate(kind);
	if (kind === 'text' ? value.length !== 1 : template ? value.length !== 2 : value.length < 2) {
		fail('invalid', 'That drawing could not be kept.');
	}
	const points = value.map((p) => {
		if (!Array.isArray(p) || p.length !== 2) fail('invalid', 'That drawing could not be kept.');
		return [rounded(asCoord(p[0])), rounded(asCoord(p[1]))] as Point;
	});
	// A template with both its points on one spot covers nothing.
	if (template && points[0][0] === points[1][0] && points[0][1] === points[1][1]) {
		fail('invalid', 'That template has no size.');
	}
	return points;
}

function asDrawingKind(value: unknown): DrawingKind {
	if (value === 'line' || value === 'text') return value;
	if (typeof value === 'string' && isTemplate(value)) return value;
	fail('invalid', 'Unknown kind of drawing.');
}

function asInk(value: unknown): string {
	if (!(INK_COLORS as readonly unknown[]).includes(value)) fail('invalid', 'Unknown colour.');
	return value as string;
}

function asDrawingSize(value: unknown): number {
	if (
		typeof value !== 'number' ||
		!(value >= LIMITS.drawingSizeMin && value <= LIMITS.drawingSizeMax)
	) {
		fail('invalid', 'That drawing could not be kept.');
	}
	return value;
}

function asDrawingText(value: unknown): string {
	return asText(value, 'The text', LIMITS.drawingText, true);
}

/** `points` moved as far as `by` says, or as far as the map goes that way. */
function slid(points: Point[], by: unknown): Point[] {
	if (!Array.isArray(by) || by.length !== 2) fail('invalid', 'Malformed request.');
	const along = (axis: 0 | 1): number => {
		const d = by[axis];
		if (typeof d !== 'number' || !Number.isFinite(d)) fail('invalid', 'Malformed request.');
		const at = points.map((p) => p[axis]);
		return Math.min(1 - Math.max(...at), Math.max(-Math.min(...at), d));
	};
	const [dx, dy] = [along(0), along(1)];
	return points.map(([x, y]) => [rounded(x + dx), rounded(y + dy)]);
}

function createDrawing(db: Db, actor: Actor, raw: Record<string, unknown>): StoredEvent[] {
	const map = findMap(db, actor, asId(raw.mapId));
	if (map.kind !== 'battle') fail('invalid', 'Drawings go on battle maps.');
	const kind = asDrawingKind(raw.kind);

	const points = asDrawingPoints(raw.points, kind);
	const size = asDrawingSize(raw.size ?? DRAWING_SIZE[kind]);
	const held = db
		.select({ n: count() })
		.from(drawings)
		.where(and(eq(drawings.mapId, map.id), isNull(drawings.deletedAt)))
		.get();
	if ((held?.n ?? 0) >= LIMITS.drawings) {
		fail('conflict', 'This map is full of drawings. Rub some out first.');
	}

	const id = newId();
	const now = Date.now();
	db.insert(drawings)
		.values({
			id,
			mapId: map.id,
			kind,
			points,
			text: kind === 'text' ? asDrawingText(raw.text) : '',
			color: raw.color === undefined ? INK_COLORS[0] : asInk(raw.color),
			size,
			// Only the GM has anything to hide.
			hidden: canHideDrawing(actor.role) && raw.hidden === true,
			authorId: actor.userId,
			authorName: actor.name,
			createdAt: now,
			updatedAt: now
		})
		.run();
	return [record(db, actor, map.id, 'drawing', 'create', null, readDrawing(db, id))];
}

function writeDrawing(db: Db, actor: Actor, before: Drawing, after: Drawing): StoredEvent[] {
	// Revealed to everyone, it is a secret with nobody.
	if (!after.hidden) after.seenBy = [];
	if (
		before.text === after.text &&
		before.color === after.color &&
		before.size === after.size &&
		samePoints(before.points, after.points) &&
		Boolean(before.hidden) === Boolean(after.hidden) &&
		sameList(before.seenBy, after.seenBy)
	) {
		return [];
	}
	after.updatedAt = Date.now();
	db.update(drawings)
		.set({
			points: after.points,
			text: after.text,
			color: after.color,
			size: after.size,
			hidden: Boolean(after.hidden),
			seenBy: after.seenBy ?? [],
			updatedAt: after.updatedAt
		})
		.where(eq(drawings.id, after.id))
		.run();
	return [record(db, actor, before.mapId, 'drawing', 'update', before, after)];
}

/** The drawing as it is, deleted ones refused, for whoever may change it. */
function drawingToChange(db: Db, actor: Actor, id: string): Drawing {
	const { drawing, deletedAt } = findDrawing(db, actor, id);
	requireDrawingChange(actor, drawing, 'change');
	if (deletedAt !== null) fail('conflict', 'That drawing was rubbed out. Restore it first.');
	return drawing;
}

/**
 * Rewords a text or makes its letters another size, recolours a drawing,
 * slides it across the map, turns or resizes a shape, hides it from the
 * players or says which of them see it all the same: whichever are asked for.
 */
function updateDrawing(db: Db, actor: Actor, id: string, rawChanges: unknown): StoredEvent[] {
	const before = drawingToChange(db, actor, id);
	const changes = asRecord(rawChanges);
	const after: Drawing = { ...before };
	if (changes.text !== undefined) {
		if (before.kind !== 'text') fail('invalid', 'Only a text has words to change.');
		after.text = asDrawingText(changes.text);
	}
	if (changes.color !== undefined) after.color = asInk(changes.color);
	if (changes.size !== undefined) {
		if (before.kind !== 'text') fail('invalid', 'Only a text has a size to change.');
		after.size = asDrawingSize(changes.size);
	}
	if (changes.points !== undefined) {
		// A shape is its two points: put elsewhere, it is turned or resized.
		if (!isTemplate(before.kind)) fail('invalid', 'Only a shape can be turned or resized.');
		after.points = asDrawingPoints(changes.points, before.kind);
	}
	if (changes.move !== undefined) after.points = slid(after.points, changes.move);
	if (changes.hidden !== undefined || changes.seenBy !== undefined) {
		if (!canHideDrawing(actor.role)) fail('forbidden', 'Only the GM can hide a drawing.');
		if (changes.hidden !== undefined) after.hidden = asBool(changes.hidden);
		if (changes.seenBy !== undefined) after.seenBy = asSeenBy(db, actor, changes.seenBy);
	}
	return writeDrawing(db, actor, before, after);
}

function deleteDrawing(db: Db, actor: Actor, id: string): StoredEvent[] {
	const { drawing, deletedAt } = findDrawing(db, actor, id);
	requireDrawingChange(actor, drawing, 'rub out');
	if (deletedAt !== null) fail('conflict', 'That drawing is already rubbed out.');

	db.update(drawings).set({ deletedAt: Date.now() }).where(eq(drawings.id, id)).run();
	return [record(db, actor, drawing.mapId, 'drawing', 'delete', drawing, null)];
}

function restoreDrawing(db: Db, actor: Actor, id: string): StoredEvent[] {
	const { drawing, deletedAt } = findDrawing(db, actor, id);
	requireDrawingChange(actor, drawing, 'restore');
	if (deletedAt === null) fail('conflict', 'That drawing is already on the map.');

	db.update(drawings)
		.set({ deletedAt: null, updatedAt: Date.now() })
		.where(eq(drawings.id, id))
		.run();
	return [record(db, actor, drawing.mapId, 'drawing', 'restore', null, readDrawing(db, id))];
}

// ---------------------------------------------------------- maps & regions

function requireWorldEdit(actor: Actor) {
	if (!canEditWorld(actor.role)) fail('forbidden', 'Only the GM can change maps and regions.');
}

function readMap(db: Db, id: string): MapInfo {
	return db.select(mapColumns).from(maps).where(eq(maps.id, id)).get()!;
}

function readRegion(db: Db, id: string): Region {
	return db
		.select(regionColumns)
		.from(regions)
		.innerJoin(targetMap, eq(targetMap.id, regions.targetMapId))
		.where(eq(regions.id, id))
		.get()!;
}

/** Inserts a map row. Used here for child maps and by campaign creation for the root. */
export function insertMap(
	db: Db,
	campaignId: string,
	parentId: string | null,
	name: string,
	kind: MapKind = 'world'
) {
	const id = newId();
	db.insert(maps)
		.values({ id, campaignId, parentId, name, kind, ...DEFAULT_MAP_SIZE, createdAt: Date.now() })
		.run();
	return id;
}

function createRegion(db: Db, actor: Actor, raw: Record<string, unknown>): StoredEvent[] {
	requireWorldEdit(actor);
	const map = findMap(db, actor, asId(raw.mapId));
	// A battle map is where the way down ends: nothing leads further in.
	if (map.kind === 'battle') fail('invalid', 'Regions go on world maps.');
	const name = asText(raw.name, 'The name', LIMITS.name, true);
	const points = asPoints(raw.points);
	const hidden = raw.hidden !== undefined && asBool(raw.hidden);
	const closed = raw.closed !== undefined && asBool(raw.closed);
	const kind = raw.kind === undefined ? 'world' : asMapKind(raw.kind);

	// Each region is a doorway to a map of its own, created along with it.
	const targetId = insertMap(db, actor.campaignId, map.id, name, kind);
	const id = newId();
	db.insert(regions)
		.values({
			id,
			mapId: map.id,
			targetMapId: targetId,
			points,
			hidden,
			closed,
			createdAt: Date.now()
		})
		.run();

	return [
		record(db, actor, targetId, 'map', 'create', null, readMap(db, targetId)),
		record(db, actor, map.id, 'region', 'create', null, readRegion(db, id))
	];
}

const samePoints = (a: Point[], b: Point[]) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Reshapes a region, hides it or reveals it, says which players a hidden
 * one is there for, closes it to players or opens it: whichever are asked
 * for. Its name is the name of its map, changed with `map.update`.
 */
function updateRegion(
	db: Db,
	actor: Actor,
	id: string,
	changes: Partial<Record<'points' | 'hidden' | 'seenBy' | 'closed' | 'image' | 'description' | 'imageRevealed', unknown>>
): StoredEvent[] {
	requireWorldEdit(actor);
	const before = findRegion(db, actor, id);

	const after: Region = { ...before };
	if (changes.points !== undefined) after.points = asPoints(changes.points);
	if (changes.hidden !== undefined) after.hidden = asBool(changes.hidden);
	if (changes.seenBy !== undefined) after.seenBy = asSeenBy(db, actor, changes.seenBy);
	if (changes.closed !== undefined) after.closed = asBool(changes.closed);
	if (changes.image !== undefined) {
		after.image = changes.image === null ? null : asImageFile(changes.image);
		if (after.image !== before.image) {
			if (after.image) findPicture(db, actor, after.image, null);
			// A replacement starts private, even on a previously illustrated region.
			after.imageRevealed = false;
		}
	}
	if (changes.description !== undefined) {
		after.description = asText(changes.description, 'The caption', LIMITS.regionDescription, false);
	}
	if (changes.imageRevealed !== undefined) after.imageRevealed = asBool(changes.imageRevealed);
	if (after.imageRevealed && !after.image) fail('invalid', 'Choose an Atlas picture first.');
	// Revealed to everyone, it is a secret with nobody.
	if (!after.hidden) after.seenBy = [];
	if (
		samePoints(before.points, after.points) &&
		before.hidden === after.hidden &&
		sameList(before.seenBy, after.seenBy) &&
		before.closed === after.closed &&
		before.image === after.image &&
		before.description === after.description &&
		before.imageRevealed === after.imageRevealed
	) {
		return [];
	}
	db.update(regions)
		.set({
			points: after.points,
			hidden: after.hidden,
			seenBy: after.seenBy,
			closed: after.closed,
			image: after.image,
			description: after.description,
			imageRevealed: after.imageRevealed
		})
		.where(eq(regions.id, id))
		.run();
	return [record(db, actor, before.mapId, 'region', 'update', before, after)];
}

/**
 * Deletes a region for good, and with it everything that could only be
 * reached through it: the map behind it, what is on that map, and every
 * region and map further inside. Nothing brings any of it back, which is
 * why the browser asks before sending this.
 *
 * Their images are the gallery's and stay in it. One that was taken out of
 * the gallery and only kept for these maps can go now, which is for whoever
 * called `perform` to see to: see `deletedMaps`.
 */
function deleteRegion(db: Db, actor: Actor, id: string): StoredEvent[] {
	requireWorldEdit(actor);
	const region = findRegion(db, actor, id);

	// The map behind the region, then the maps inside that one, and so on down.
	const doomed = [readMap(db, region.targetMapId)];
	for (let i = 0; i < doomed.length; i++) {
		doomed.push(...db.select(mapColumns).from(maps).where(eq(maps.parentId, doomed[i].id)).all());
	}
	const ids = doomed.map((map) => map.id);

	// The regions go first: they point at these maps and would hold them in
	// place. That is this region and every region drawn further inside.
	db.delete(regions).where(inArray(regions.targetMapId, ids)).run();
	// The markers on a map go with it.
	db.delete(maps).where(inArray(maps.id, ids)).run();
	// So does the past of all of it. None of it could be undone any more.
	db.delete(events)
		.where(
			or(inArray(events.mapId, ids), and(eq(events.entity, 'region'), eq(events.entityId, id)))
		)
		.run();

	return [
		record(db, actor, region.mapId, 'region', 'delete', region, null),
		...doomed.map((map) => record(db, actor, map.id, 'map', 'delete', map, null))
	];
}

/** True while nothing has been put on a map: no image, no markers, no tokens, no drawings, no regions. */
function isBlank(db: Db, mapId: string): boolean {
	const marker = db.select({ id: markers.id }).from(markers).where(eq(markers.mapId, mapId)).get();
	const token = db.select({ id: tokens.id }).from(tokens).where(eq(tokens.mapId, mapId)).get();
	const drawing = db
		.select({ id: drawings.id })
		.from(drawings)
		.where(eq(drawings.mapId, mapId))
		.get();
	const region = db.select({ id: regions.id }).from(regions).where(eq(regions.mapId, mapId)).get();
	return !readMap(db, mapId).imageFile && !marker && !token && !drawing && !region;
}

const sameGrid = (a: Grid, b: Grid) =>
	a.size === b.size && a.x === b.x && a.y === b.y && a.shown === b.shown;

const sameFog = (a: Fog, b: Fog) => JSON.stringify(a) === JSON.stringify(b);

const sameTurns = (a: Turns, b: Turns) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The turn order with whichever of its settings are present changed, and
 * checked. Every token in it is one of this map's. One that has been taken
 * off the map may stay: it keeps its place for when it comes back.
 */
function asTurns(db: Db, mapId: string, value: unknown, current: Turns): Turns {
	const raw = asRecord(value);
	let order = current.order;
	if (raw.order !== undefined) {
		if (!Array.isArray(raw.order) || raw.order.length > LIMITS.turns) {
			fail('invalid', `At most ${LIMITS.turns} tokens take turns on one map.`);
		}
		order = [...new Set(raw.order.map(asId))];
		const here = db.select({ id: tokens.id }).from(tokens).where(eq(tokens.mapId, mapId)).all();
		const known = new Set(here.map((token) => token.id));
		if (order.some((id) => !known.has(id))) fail('not_found', 'That token does not exist.');
	}
	let whose = current.current;
	if (raw.current !== undefined) whose = raw.current === null ? null : asId(raw.current);
	// The turn of a token that left the order is nobody's.
	if (whose !== null && !order.includes(whose)) whose = null;
	const round = raw.round === undefined ? current.round : raw.round;
	if (typeof round !== 'number' || !Number.isInteger(round) || round < 1 || round > 9999) {
		fail('invalid', 'Malformed turn order.');
	}
	// What each token rolled for its place, for as long as it has one. They
	// are kept in the order the tokens take their turns in, so that the same
	// rolls always read the same.
	const given = raw.rolls === undefined ? (current.rolls ?? {}) : asRecord(raw.rolls);
	const rolls: Record<string, number> = {};
	for (const id of order) {
		const roll = given[id];
		if (roll === undefined || roll === null) continue;
		if (
			typeof roll !== 'number' ||
			!Number.isInteger(roll) ||
			roll < LIMITS.rollMin ||
			roll > LIMITS.rollMax
		) {
			fail('invalid', `A roll is a whole number, from ${LIMITS.rollMin} to ${LIMITS.rollMax}.`);
		}
		rolls[id] = roll;
	}
	const turns: Turns = { order, current: whose, round };
	if (Object.keys(rolls).length) turns.rolls = rolls;
	return turns;
}

/**
 * Ends the turn of the token named, and moves on to the next. The GM runs
 * the fight, but ending a turn is the table's: anyone can, for a token they
 * can see. Starting the fight, and moving on from a turn that is nobody's
 * to the players, stay with the GM.
 */
function passTurn(db: Db, actor: Actor, raw: Record<string, unknown>): StoredEvent[] {
	const map = findMap(db, actor, asId(raw.mapId));
	if (map.kind !== 'battle') fail('invalid', 'Turns are taken on battle maps.');
	const from = raw.from === null ? null : asId(raw.from);
	// Someone else has moved the fight on already: that turn is over.
	if (map.turns.current !== from) return [];

	const here = db
		.select(tokenColumns)
		.from(tokens)
		.where(and(eq(tokens.mapId, map.id), isNull(tokens.deletedAt)))
		.all();
	if (actor.role !== 'gm') {
		const whose = here.find((token) => token.id === from);
		if (!whose || !canSeeToken(viewerOf(actor), whose, map.fog, sightOf(map, here))) {
			fail('forbidden', 'Only the GM can move on from this turn.');
		}
		// A token that is someone's has its turn ended by them.
		if (!canEndTurn(actor.role, actor.userId, whose)) {
			fail('forbidden', `This turn is ${whose.ownerName ?? 'someone else'}'s to end.`);
		}
	}
	const next = nextTurn(map.turns, here.map((token) => token.id));
	if (!next) return [];
	return writeMap(db, actor, map, { ...map, turns: { ...map.turns, ...next } });
}

/**
 * Takes the fight back a turn, to the token that had the one before: the
 * GM's alone, for a turn that was ended by mistake. The turn it goes back
 * from is named, as it is when one is ended, so a press that comes late
 * goes back no further than was meant.
 */
function backTurn(db: Db, actor: Actor, raw: Record<string, unknown>): StoredEvent[] {
	const map = findMap(db, actor, asId(raw.mapId));
	if (map.kind !== 'battle') fail('invalid', 'Turns are taken on battle maps.');
	if (actor.role !== 'gm') fail('forbidden', 'Only the GM can go back a turn.');
	if (map.turns.current !== asId(raw.from)) return [];

	const here = db
		.select({ id: tokens.id })
		.from(tokens)
		.where(and(eq(tokens.mapId, map.id), isNull(tokens.deletedAt)))
		.all();
	const back = previousTurn(map.turns, here.map((token) => token.id));
	if (!back) return [];
	return writeMap(db, actor, map, { ...map, turns: { ...map.turns, ...back } });
}

/** How many miles across a world map is, or null for no scale of its own. */
function asMiles(value: unknown): number | null {
	if (value === null) return null;
	if (
		typeof value !== 'number' ||
		!Number.isFinite(value) ||
		value < LIMITS.milesMin ||
		value > LIMITS.milesMax
	) {
		fail('invalid', `A map is between ${LIMITS.milesMin} and ${LIMITS.milesMax} miles across.`);
	}
	return value;
}

/** How many miles a day's travel covers, or null for no pace of its own. */
function asDayMiles(value: unknown): number | null {
	if (value === null) return null;
	if (
		typeof value !== 'number' ||
		!Number.isFinite(value) ||
		value < LIMITS.dayMilesMin ||
		value > LIMITS.dayMilesMax
	) {
		fail(
			'invalid',
			`A day's travel is between ${LIMITS.dayMilesMin} and ${LIMITS.dayMilesMax} miles.`
		);
	}
	return value;
}

/** What distances are told in, or null for as the maps further out have it. */
function asUnits(value: unknown): Units | null {
	if (value === null) return null;
	if (!(UNITS as readonly unknown[]).includes(value)) fail('invalid', 'Unknown units.');
	return value as Units;
}

/** How a diagonal step is counted, or null for as the maps further out have it. */
function asDiagonal(value: unknown): Diagonal | null {
	if (value === null) return null;
	if (!(DIAGONALS as readonly unknown[]).includes(value)) {
		fail('invalid', 'Unknown way of counting a diagonal.');
	}
	return value as Diagonal;
}

/** How many feet a player's token sees, or null where the fog doesn't follow the tokens. */
function asSight(value: unknown): number | null {
	if (value === null) return null;
	if (
		typeof value !== 'number' ||
		!Number.isFinite(value) ||
		value < LIMITS.sightMin ||
		value > LIMITS.sightMax
	) {
		fail('invalid', `A token sees between ${LIMITS.sightMin} and ${LIMITS.sightMax} feet.`);
	}
	return value;
}

/** Fog with whichever of its settings are present changed, and checked. */
function asFog(value: unknown, current: Fog): Fog {
	const raw = asRecord(value);
	const on = raw.on === undefined ? current.on : asBool(raw.on);
	// Six decimal places put an edge within a thirtieth of a pixel on any map.
	const fine = (n: number) => Math.round(n * 1e6) / 1e6;
	const asBox = (box: unknown): Rect => {
		if (!Array.isArray(box) || box.length !== 4) fail('invalid', 'Malformed fog.');
		const [x0, y0, x1, y1] = box.map((n) => fine(asCoord(n)));
		if (x0 >= x1 || y0 >= y1) fail('invalid', 'Malformed fog.');
		return [x0, y0, x1, y1];
	};
	let clear = current.clear;
	if (raw.clear !== undefined) {
		if (!Array.isArray(raw.clear)) fail('invalid', 'Malformed fog.');
		if (raw.clear.length > LIMITS.fogRects) {
			fail('conflict', 'The fog is in too many pieces. Cover the whole map and start again.');
		}
		clear = raw.clear.map(asBox);
	}
	// What was done to it by hand: each mark a box, or where a brush swept, round or square.
	let marks = current.marks ?? [];
	if (raw.marks !== undefined) {
		if (!Array.isArray(raw.marks)) fail('invalid', 'Malformed fog.');
		if (raw.marks.length > LIMITS.fogMarks) {
			fail('conflict', 'The fog has been touched up too many times. Cover the whole map and start again.');
		}
		const reach = (n: unknown): number => {
			if (typeof n !== 'number' || !(n > 0 && n <= 4)) fail('invalid', 'Malformed fog.');
			return fine(n);
		};
		marks = raw.marks.map((each): FogMark => {
			const mark = asRecord(each);
			const cover = asBool(mark.cover);
			if (mark.box !== undefined) return { cover, box: asBox(mark.box) };
			const { path, r } = mark;
			if (!Array.isArray(path) || path.length < 1 || path.length > LIMITS.fogPath) {
				fail('invalid', 'Malformed fog.');
			}
			if (!Array.isArray(r) || r.length !== 2) fail('invalid', 'Malformed fog.');
			if (mark.square !== undefined && mark.square !== true) fail('invalid', 'Malformed fog.');
			const swept = {
				cover,
				path: path.map((spot): Point => {
					if (!Array.isArray(spot) || spot.length !== 2) fail('invalid', 'Malformed fog.');
					return [fine(asCoord(spot[0])), fine(asCoord(spot[1]))];
				}),
				r: [reach(r[0]), reach(r[1])] as [number, number]
			};
			return mark.square ? { ...swept, square: true } : swept;
		});
	}
	return fogOf({ on, clear, marks });
}

function writeMap(db: Db, actor: Actor, before: MapInfo, after: MapInfo): StoredEvent[] {
	if (
		before.name === after.name &&
		sameGrid(before.grid, after.grid) &&
		before.cellFeet === after.cellFeet &&
		sameFog(before.fog, after.fog) &&
		sameTurns(before.turns, after.turns) &&
		before.miles === after.miles &&
		(before.dayMiles ?? null) === (after.dayMiles ?? null) &&
		(before.units ?? null) === (after.units ?? null) &&
		(before.diagonal ?? null) === (after.diagonal ?? null) &&
		(before.sight ?? null) === (after.sight ?? null) &&
		before.imageFile === after.imageFile &&
		before.width === after.width &&
		before.height === after.height
	) {
		return [];
	}
	// Checked here, so that undo is held to it too: a map only ever shows a
	// picture the campaign still has.
	if (after.imageFile && after.imageFile !== before.imageFile) {
		findPicture(db, actor, after.imageFile, 'map');
	}
	// A map's kind is not among these: it is what it was made as.
	db.update(maps)
		.set({
			name: after.name,
			grid: after.grid,
			cellFeet: after.cellFeet,
			fog: after.fog,
			turns: after.turns,
			miles: after.miles,
			dayMiles: after.dayMiles ?? null,
			units: after.units ?? null,
			diagonal: after.diagonal ?? null,
			sight: after.sight ?? null,
			imageFile: after.imageFile,
			width: after.width,
			height: after.height
		})
		.where(eq(maps.id, after.id))
		.run();
	return [record(db, actor, after.id, 'map', 'update', before, after)];
}

/**
 * Renames a map, sets up its grid, says how many feet a cell stands for,
 * lays an image from the gallery under it, covers it with fog or clears
 * some, says whose turn it is, how many miles across it is, what distances
 * are told in, how a diagonal is counted, or how far the tokens of players
 * see where the fog follows them: whichever are asked for. What kind of map
 * it is was settled when its region was drawn, and stays so.
 */
function updateMap(
	db: Db,
	actor: Actor,
	id: string,
	changes: {
		name?: unknown;
		kind?: unknown;
		grid?: unknown;
		cellFeet?: unknown;
		image?: unknown;
		fog?: unknown;
		turns?: unknown;
		miles?: unknown;
		dayMiles?: unknown;
		units?: unknown;
		diagonal?: unknown;
		sight?: unknown;
	}
): StoredEvent[] {
	requireWorldEdit(actor);
	const before = findMap(db, actor, id);
	const { name, kind, grid, cellFeet, image, fog, turns, miles, dayMiles } = changes;
	const { units, diagonal, sight } = changes;
	if (kind !== undefined) {
		fail('invalid', 'A map stays the kind it was made as. Draw a region for the other kind.');
	}
	if (
		[name, grid, cellFeet, image, fog, turns, miles, dayMiles, units, diagonal, sight].every(
			(change) => change === undefined
		)
	) {
		fail('invalid', 'Malformed request.');
	}

	const after: MapInfo = { ...before };
	if (changes.name !== undefined) after.name = asText(changes.name, 'The name', LIMITS.name, true);
	if (changes.grid !== undefined) after.grid = asGrid(changes.grid, before.grid);
	if (cellFeet !== undefined) after.cellFeet = asCellFeet(cellFeet);
	if (fog !== undefined) after.fog = asFog(fog, before.fog);
	if (turns !== undefined) {
		if (before.kind !== 'battle') fail('invalid', 'Turns are taken on battle maps.');
		after.turns = asTurns(db, before.id, turns, before.turns);
	}
	if (miles !== undefined) {
		if (before.kind !== 'world') fail('invalid', 'A battle map is measured in feet.');
		after.miles = asMiles(miles);
	}
	if (dayMiles !== undefined) {
		if (before.kind !== 'world') fail('invalid', 'A battle map has no days of travel.');
		after.dayMiles = asDayMiles(dayMiles);
	}
	if (units !== undefined) after.units = asUnits(units);
	if (diagonal !== undefined) after.diagonal = asDiagonal(diagonal);
	if (sight !== undefined) {
		if (before.kind !== 'battle') fail('invalid', 'The fog follows tokens on battle maps.');
		after.sight = asSight(sight);
	}
	if (image !== undefined) {
		// The map takes the size of its picture. Everything on it is placed
		// in fractions of the map, so it all stays where it was.
		const picture = findPicture(db, actor, asImageFile(image), 'map');
		after.imageFile = picture.file;
		after.width = picture.width;
		after.height = picture.height;
	}
	return writeMap(db, actor, before, after);
}

// ------------------------------------------------------------------ revert

const MARKER_FIELDS = [
	'type',
	'title',
	'description',
	'x',
	'y',
	'hidden',
	'seenBy',
	'locked',
	'image'
] as const;

/** Whether a field of a marker is not what it was. The players it is a secret with are a list. */
function markerDiffers(before: Marker, after: Marker, field: (typeof MARKER_FIELDS)[number]): boolean {
	if (field === 'seenBy') return !sameList(before.seenBy, after.seenBy);
	// One from before markers could be locked is not.
	if (field === 'locked') return (before.locked ?? false) !== (after.locked ?? false);
	// One from before markers carried pictures has none.
	if (field === 'image') return (before.image ?? null) !== (after.image ?? null);
	return before[field] !== after[field];
}

/**
 * The changes among these that `revert` can take back, as sequence numbers.
 * Creating a map has no opposite of its own, and deleting a region, with
 * the maps behind it, is for good.
 */
export function undoable(made: StoredEvent[]): number[] {
	const final = (e: StoredEvent) =>
		(e.entity === 'map' && e.action !== 'update') ||
		(e.entity === 'region' && e.action === 'delete');
	return made.filter((e) => !final(e)).map((e) => e.seq);
}

/** The maps these changes deleted, which may have been the last to show some picture. */
export function deletedMaps(made: StoredEvent[]): string[] {
	return made.filter((e) => e.entity === 'map' && e.action === 'delete').map((e) => e.entityId);
}

/**
 * Undoes one event from the log by performing its opposite as a new change.
 * The opposite goes through the same permission checks as any other
 * command. Reverting a revert redoes it.
 */
function revert(db: Db, actor: Actor, rawSeq: unknown): StoredEvent[] {
	if (typeof rawSeq !== 'number' || !Number.isInteger(rawSeq)) fail('invalid', 'Malformed request.');
	const event = db
		.select()
		.from(events)
		.where(and(eq(events.seq, rawSeq), eq(events.campaignId, actor.campaignId)))
		.get();
	if (!event || !canSeeEvent(actor.role, actor.userId, event)) {
		fail('not_found', 'That change can no longer be undone.');
	}

	const id = event.entityId;
	if (event.entity === 'marker') {
		if (event.action === 'create' || event.action === 'restore') return deleteMarker(db, actor, id);
		if (event.action === 'delete') return restoreMarker(db, actor, id);
		// Put back only what this edit changed, so later edits to other
		// fields survive.
		const before = event.before as Marker;
		const after = event.after as Marker;
		const changes: Record<string, unknown> = {};
		for (const field of MARKER_FIELDS) {
			if (!markerDiffers(before, after, field)) continue;
			if (field === 'seenBy') changes.seenBy = before.seenBy ?? [];
			else if (field === 'image') changes.image = before.image ?? null;
			else changes[field] = before[field];
		}
		return updateMarker(db, actor, id, changes);
	}

	if (event.entity === 'drawing') {
		if (event.action === 'create' || event.action === 'restore') return deleteDrawing(db, actor, id);
		if (event.action === 'delete') return restoreDrawing(db, actor, id);
		// As everywhere: only what this change changed goes back.
		const before = event.before as Drawing;
		const after = event.after as Drawing;
		const current = drawingToChange(db, actor, id);
		const hid = Boolean(before.hidden) !== Boolean(after.hidden);
		return writeDrawing(db, actor, current, {
			...current,
			text: before.text === after.text ? current.text : before.text,
			color: before.color === after.color ? current.color : before.color,
			size: before.size === after.size ? current.size : before.size,
			points: samePoints(before.points, after.points) ? current.points : before.points,
			hidden: hid ? Boolean(before.hidden) : current.hidden,
			seenBy: sameList(before.seenBy, after.seenBy) ? current.seenBy : (before.seenBy ?? [])
		});
	}

	if (event.entity === 'token') {
		if (event.action === 'create' || event.action === 'restore') return deleteToken(db, actor, id);
		if (event.action === 'delete') return restoreToken(db, actor, id, true);
		// Undoing a move puts the token back where it stood, and leaves a
		// rename made since alone.
		const before = event.before as Token;
		const after = event.after as Token;
		const changes: Record<string, unknown> = {};
		for (const field of TOKEN_FIELDS) {
			if (!tokenDiffers(before, after, field)) continue;
			if (field === 'marks' || field === 'seenBy') changes[field] = before[field] ?? [];
			else if (field === 'count') changes.count = before.count ?? null;
			else if (field === 'countHidden') changes.countHidden = before.countHidden ?? false;
			else if (field === 'ownerId') changes.ownerId = before.ownerId ?? null;
			else if (field === 'characterAt') changes.character = before.characterAt != null;
			else changes[field] = before[field];
		}
		return updateToken(db, actor, id, changes, true);
	}

	if (event.entity === 'region') {
		if (event.action === 'delete') fail('invalid', "A deleted region can't be brought back.");
		if (event.action === 'create' || event.action === 'restore') {
			// Deleting is for good, so undo only does it to a region with
			// nothing to lose: one whose map is still as empty as it was made.
			const region = findRegion(db, actor, id);
			if (region.image || region.description || !isBlank(db, region.targetMapId)) {
				fail('conflict', "That region isn't empty any more. Delete it from the bar under the map.");
			}
			return deleteRegion(db, actor, id);
		}
		// As with markers, only what this edit changed is put back. Events
		// from before regions could be hidden, shared or closed have none of
		// that to compare.
		const before = event.before as Region;
		const after = event.after as Region;
		const hid = Boolean(before.hidden) !== Boolean(after.hidden);
		const shut = Boolean(before.closed) !== Boolean(after.closed);
		if (before.imageRevealed !== after.imageRevealed && findRegion(db, actor, id).image !== after.image) {
			fail('conflict', 'The Atlas artwork has changed since then.');
		}
		return updateRegion(db, actor, id, {
			points: samePoints(before.points, after.points) ? undefined : before.points,
			hidden: hid ? Boolean(before.hidden) : undefined,
			seenBy: sameList(before.seenBy, after.seenBy) ? undefined : (before.seenBy ?? []),
			closed: shut ? Boolean(before.closed) : undefined,
			image: before.image !== after.image ? before.image ?? null : undefined,
			description: before.description !== after.description ? before.description ?? '' : undefined,
			imageRevealed: before.imageRevealed !== after.imageRevealed || before.image !== after.image
				? Boolean(before.imageRevealed) : undefined
		});
	}

	if (event.action === 'delete') fail('invalid', "A deleted map can't be brought back.");
	if (event.action !== 'update') {
		fail('invalid', "A map can't be un-created. Delete the region that leads to it instead.");
	}
	requireWorldEdit(actor);
	const old = event.before as MapInfo;
	const made = event.after as MapInfo;
	const current = findMap(db, actor, id);
	// The fog goes back only if this change was to the fog: it is changed
	// often, between other things, and those should not take it along.
	const fogged = old.fog && made.fog && !sameFog(old.fog, made.fog);
	// The same goes for whose turn it is, and for the scale of a world map.
	const turned = old.turns && made.turns && !sameTurns(old.turns, made.turns);
	const scaled = old.miles !== undefined && old.miles !== made.miles;
	const paced = (old.dayMiles ?? null) !== (made.dayMiles ?? null);
	// And for what distances are told in, how a diagonal is counted, and how
	// far the tokens see. Changes from before there were any of those have none.
	const united = (old.units ?? null) !== (made.units ?? null);
	const stepped = (old.diagonal ?? null) !== (made.diagonal ?? null);
	const sighted = (old.sight ?? null) !== (made.sight ?? null);
	return writeMap(db, actor, current, {
		...current,
		units: united ? (old.units ?? null) : current.units,
		diagonal: stepped ? (old.diagonal ?? null) : current.diagonal,
		sight: sighted ? (old.sight ?? null) : current.sight,
		turns: turned ? old.turns : current.turns,
		miles: scaled ? old.miles : current.miles,
		dayMiles: paced ? (old.dayMiles ?? null) : current.dayMiles,
		name: old.name,
		// Changes from before there were battle maps have no grid, and ones
		// from before distances were told in feet have no scale. The kind of
		// the map is left alone, whatever an old change did to it.
		grid: old.grid ?? current.grid,
		cellFeet: old.cellFeet ?? current.cellFeet,
		// Only what fog is made of now: a change from when a world map's fog
		// lifted in round patches around the party has those to leave behind.
		fog: fogged ? fogOf(old.fog) : current.fog,
		imageFile: old.imageFile,
		width: old.width,
		height: old.height
	});
}

// ----------------------------------------------------------------- perform

function run(db: Db, actor: Actor, input: unknown, nested = false): StoredEvent[] {
	const cmd = asRecord(input);
	switch (cmd.t) {
		case 'batch': {
			const { cmds } = cmd;
			if (nested || !Array.isArray(cmds) || cmds.length === 0 || cmds.length > LIMITS.batch) {
				fail('invalid', 'Malformed request.');
			}
			// One refusal throws, and the transaction they all share takes
			// the rest back with it.
			return cmds.flatMap((each) => run(db, actor, each, true));
		}
		case 'token.duplicate':
			return duplicateToken(db, actor, asId(cmd.id));
		case 'drawing.create':
			return createDrawing(db, actor, cmd);
		case 'drawing.update':
			return updateDrawing(db, actor, asId(cmd.id), cmd.changes);
		case 'drawing.delete':
			return deleteDrawing(db, actor, asId(cmd.id));
		case 'drawing.restore':
			return restoreDrawing(db, actor, asId(cmd.id));
		case 'marker.create':
			return createMarker(db, actor, cmd);
		case 'marker.update':
			return updateMarker(db, actor, asId(cmd.id), cmd.changes);
		case 'marker.delete':
			return deleteMarker(db, actor, asId(cmd.id));
		case 'marker.restore':
			return restoreMarker(db, actor, asId(cmd.id));
		case 'region.create':
			return createRegion(db, actor, cmd);
		case 'region.update':
			return updateRegion(db, actor, asId(cmd.id), cmd);
		case 'region.delete':
			return deleteRegion(db, actor, asId(cmd.id));
		case 'map.update':
			return updateMap(db, actor, asId(cmd.id), cmd);
		case 'turn.next':
			return passTurn(db, actor, cmd);
		case 'turn.back':
			return backTurn(db, actor, cmd);
		case 'token.create':
			return createToken(db, actor, cmd);
		case 'token.update':
			return updateToken(db, actor, asId(cmd.id), cmd.changes);
		case 'token.delete':
			return deleteToken(db, actor, asId(cmd.id));
		case 'token.restore':
			return restoreToken(db, actor, asId(cmd.id));
		case 'history.revert':
			return revert(db, actor, cmd.seq);
		default:
			fail('invalid', 'Unknown command.');
	}
}

/**
 * Applies one command from `actor` and returns the events it produced.
 * `input` is untrusted: it is whatever arrived over the network.
 * Throws `ActionError` when the command is refused.
 */
export function performReceived(db: Db, actor: Actor, input: unknown): StoredEvent[] {
	return db.transaction((tx) => run(tx, actor, input), { behavior: 'immediate' });
}

/**
 * The same, for a command written in the code itself: by a test, by the
 * script that seeds the demo. The compiler holds it to what a command can
 * be, so one that names a marker type that is no more, or misspells a
 * field, fails `bun run check` instead of going by as any object would.
 * It is checked again as it is carried out, like any other.
 */
export function perform(db: Db, actor: Actor, command: Command): StoredEvent[] {
	return performReceived(db, actor, command);
}
