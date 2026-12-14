// The whole permission model, as pure functions.
//
// The server enforces these in `server/world.ts` and `server/visibility.ts`.
// The browser imports the same functions only to decide which buttons to show.

import { isFogged, isOutOfSight, middleOf, type Sight } from './fog';
import {
	LOCKED_DESCRIPTION,
	LOCKED_TITLE,
	NO_FOG,
	type Drawing,
	type Fog,
	type Marker,
	type MarkerKind,
	type Point,
	type Region,
	type Role,
	type StoredEvent,
	type Token,
	type Viewer
} from './types';

/**
 * Who is looking. A bare role is that role and nobody in particular: the GM,
 * or a player who is let in on no secret, which is what a table display is.
 */
export type Who = Role | Viewer;

export const roleOf = (who: Who): Role => (typeof who === 'string' ? who : who.role);

/**
 * Whether a hidden thing is a secret this person is in on. Things from
 * before there were such secrets name nobody.
 */
function letIn(who: Who, thing: { seenBy?: string[] }): boolean {
	const id = typeof who === 'string' ? null : who.userId;
	return id !== null && (thing.seenBy ?? []).includes(id);
}

/**
 * Something that can be hidden, as this person is sent it. The GM is told
 * which players a secret is shared with. A player who is in on one is told
 * that it is hidden, and not who else knows.
 */
export function forEyes<T extends { seenBy?: string[] }>(who: Who, thing: T): T {
	return { ...thing, seenBy: roleOf(who) === 'gm' ? (thing.seenBy ?? []) : [] };
}

/** Called after checking region visibility. A closed map can still have a public illustration. */
export function regionForEyes(who: Who, region: Region): Region {
	const seen = forEyes(who, region);
	if (roleOf(who) === 'gm' || seen.imageRevealed) return seen;
	return { ...seen, image: null, description: '' };
}

/**
 * A marker as this person is sent it. On top of what `forEyes` keeps back,
 * a locked one is an unknown to a player: where it is and what type it is,
 * and nothing of what it says. One from before markers could be locked is not.
 */
export function markerForEyes(who: Who, marker: Marker): Marker {
	const seen = { ...forEyes(who, marker), locked: marker.locked ?? false };
	if (roleOf(who) === 'gm' || !seen.locked) return seen;
	return {
		...seen,
		title: LOCKED_TITLE,
		description: LOCKED_DESCRIPTION,
		image: null
	};
}

/**
 * A token as this person is sent it. On top of what `forEyes` keeps back,
 * a number the GM keeps to themself is not there for a player, and neither
 * is the word that one is kept.
 */
export function tokenForEyes(who: Who, token: Token): Token {
	const seen = forEyes(who, token);
	if (roleOf(who) === 'gm' || !token.countHidden) return seen;
	return { ...seen, count: null, countHidden: false };
}

/**
 * Setting the number a token carries, or taking it off. Anyone's, unless
 * the GM keeps that token's number to themself.
 */
export function canCountToken(role: Role, token: { countHidden?: boolean }): boolean {
	return role === 'gm' || !token.countHidden;
}

/**
 * Putting a new marker on the map. World markers are the GM's to add, and
 * table notes the players': the GM has no use for a note, a world marker
 * being all a note is and more.
 */
export function canAddMarker(role: Role, kind: MarkerKind): boolean {
	return kind === 'world' ? role === 'gm' : role === 'player';
}

/** The GM owns world markers. Anyone at the table can edit the notes on it. */
export function canEditMarkerKind(role: Role, kind: MarkerKind): boolean {
	return kind === 'player' || role === 'gm';
}

/**
 * Taking a marker off the map, or putting a deleted one back. The GM can do
 * that to any marker. A player can do it to the table notes they added
 * themselves, and to nobody else's.
 */
export function canRemoveMarker(
	role: Role,
	userId: string,
	marker: Pick<Marker, 'kind' | 'authorId'>
): boolean {
	return role === 'gm' || (marker.kind === 'player' && marker.authorId === userId);
}

/** Maps, their images and their regions are the GM's to shape. */
export function canEditWorld(role: Role): boolean {
	return role === 'gm';
}

/**
 * The table's own notes are everyone's to see. A world marker is the GM's
 * to show: a hidden one exists only for the GM and the players it is a
 * secret with, and one under the fog of its map is still to be found.
 */
export function canSeeMarker(
	who: Who,
	marker: Pick<Marker, 'kind' | 'hidden'> & Partial<Pick<Marker, 'seenBy' | 'x' | 'y'>>,
	fog: Fog = NO_FOG
): boolean {
	if (roleOf(who) === 'gm' || marker.kind === 'player') return true;
	if (marker.hidden && !letIn(who, marker)) return false;
	return marker.x === undefined || marker.y === undefined || !isFogged(fog, [marker.x, marker.y]);
}

/**
 * A hidden region exists only for the GM, and the players it is a secret
 * with. So does one whose middle is under the fog of the map it is drawn
 * on: nobody has been there yet. The server goes further than this one
 * region: players are kept out of the map behind it as well.
 */
export function canSeeRegion(
	who: Who,
	region: Pick<Region, 'hidden'> & Partial<Pick<Region, 'seenBy' | 'points'>>,
	fog: Fog = NO_FOG
): boolean {
	if (roleOf(who) === 'gm') return true;
	if (region.hidden && !letIn(who, region)) return false;
	return !region.points || !isFogged(fog, middleOf(region.points));
}

/**
 * Stepping into the map behind a region. A closed one is there to be seen
 * and wondered about: only the GM goes in, until it is opened.
 */
export function canEnterRegion(
	who: Who,
	region: Pick<Region, 'hidden'> & Partial<Pick<Region, 'seenBy' | 'points' | 'closed'>>,
	fog: Fog = NO_FOG
): boolean {
	return roleOf(who) === 'gm' || (canSeeRegion(who, region, fog) && !region.closed);
}

/**
 * A token is the whole table's: anyone who sees it can move it, resize it,
 * turn it, give it another look, label it, lock or unlock it, and put a copy
 * of it beside it, and take it off the map. A lock is all that holds it in
 * place.
 */
export function canMoveToken(token: Pick<Token, 'locked'>): boolean {
	return !token.locked;
}

/**
 * Ending the turn of a token. The GM always can. A token that is some
 * player's has its turn ended by that player. One that is nobody's is the
 * table's, as every token was before any could be someone's: any player
 * who sees it moves the fight on.
 */
export function canEndTurn(
	role: Role,
	userId: string,
	token: { ownerId?: string | null }
): boolean {
	return role === 'gm' || !token.ownerId || token.ownerId === userId;
}

/** Hiding a token from the players, and revealing it to them, are the GM's. */
export function canHideToken(role: Role): boolean {
	return role === 'gm';
}

/**
 * Putting back a token that was taken off the map is the GM's too. Whoever
 * took it off has undo for that, which is no one's but theirs.
 */
export function canRestoreToken(role: Role): boolean {
	return role === 'gm';
}

/**
 * Anyone at the table draws and writes on a battle map. What is there is
 * changed, moved and rubbed out by whoever made it, and by the GM.
 */
export function canChangeDrawing(
	role: Role,
	userId: string,
	drawing: Pick<Drawing, 'authorId'>
): boolean {
	return role === 'gm' || drawing.authorId === userId;
}

/**
 * Hidden tokens exist only for the GM: the ambush waiting behind the door.
 * And for the players one is a secret with: the familiar only its master
 * sees. So do the ones standing under the fog of war, which is the fog of
 * the map the token is on. And where the fog follows the tokens, the ones
 * further off than any of the players' tokens sees: `sight` is what those
 * see between them, as the tokens stand now.
 */
export function canSeeToken(
	who: Who,
	token: Pick<Token, 'hidden' | 'x' | 'y'> & Partial<Pick<Token, 'seenBy'>>,
	fog: Fog = NO_FOG,
	sight: Sight | null = null
): boolean {
	if (roleOf(who) === 'gm') return true;
	if (token.hidden && !letIn(who, token)) return false;
	const at: Point = [token.x, token.y];
	return !isFogged(fog, at) && !isOutOfSight(sight, at);
}

/**
 * A drawing is in plain sight of everyone who can open its map, unless the
 * GM drew it out of theirs: the trap marked ahead of time, the wall of
 * fire to come. A hidden one exists for the GM, and the players it is a
 * secret with. Ones from before drawings could be hidden are not.
 */
export function canSeeDrawing(
	who: Who,
	drawing: Partial<Pick<Drawing, 'hidden' | 'seenBy'>>
): boolean {
	return roleOf(who) === 'gm' || !drawing.hidden || letIn(who, drawing);
}

/** Hiding a drawing from the players, and revealing it to them, are the GM's. */
export function canHideDrawing(role: Role): boolean {
	return role === 'gm';
}

/**
 * A drawing as this person is sent it: on top of what `forEyes` keeps back,
 * one from before drawings could be hidden is said outright not to be.
 */
export function drawingForEyes(who: Who, drawing: Drawing): Drawing {
	return forEyes(who, { ...drawing, hidden: drawing.hidden ?? false });
}

/**
 * Which past changes someone may undo. Players get the changes to the
 * table's own notes, and what they themselves did to a token or a drawing. Everything
 * else is the GM's: the past of a world marker can hold text from before it
 * was revealed.
 */
export function canSeeEvent(
	role: Role,
	userId: string,
	event: Pick<StoredEvent, 'entity' | 'actorId' | 'before' | 'after'>
) {
	if (role === 'gm') return true;
	if (event.entity === 'token' || event.entity === 'drawing') return event.actorId === userId;
	if (event.entity !== 'marker') return false;
	const marker = (event.after ?? event.before) as Marker | null;
	return marker?.kind === 'player';
}
