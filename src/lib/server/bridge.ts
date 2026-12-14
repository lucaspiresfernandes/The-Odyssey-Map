// The app's line to the WebSocket server.
//
// The WebSocket server never reads the database. After every change the app
// tells it what to deliver, already filtered for each role by `toLiveEvent`,
// so nothing hidden is ever handed over to be sent to a player.

import type { Broadcast, StoredEvent, TablePicture } from '../shared/types';
import { refreshPresentation } from './atlas';
import type { Db } from './db';
import { playersOf } from './queries';
import { knocksOf } from './seats';
import { recordTime } from './performance';
import { EventView, toLiveEvent } from './visibility';

const BRIDGE_URL = `http://127.0.0.1:${process.env.WS_PORT || 3001}`;

const queues = new Map<string, Promise<void>>();
let failing = false;

async function deliver(message: Broadcast) {
	try {
		const response = await fetch(`${BRIDGE_URL}/publish`, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				// Proves this is the app, so nobody else on the network can
				// have events delivered to the table.
				authorization: `Bearer ${process.env.BRIDGE_SECRET ?? ''}`
			},
			body: JSON.stringify(message),
			signal: AbortSignal.timeout(2000)
		});
		if (!response.ok) throw new Error(`it answered ${response.status}`);
		failing = false;
	} catch (err) {
		// Delivery is best effort. The change is saved either way, and a
		// browser fetches a fresh snapshot when its socket comes back.
		if (!failing) console.warn(`Live updates are not reaching the WebSocket server: ${err}`);
		failing = true;
	}
}

/** Keep each table in order without stalling other campaigns. */
function send(message: Broadcast): Promise<void> {
	const id = message.campaignId;
	const previous = queues.get(id) ?? Promise.resolve();
	const next = previous.then(() => deliver(message)).finally(() => {
		if (queues.get(id) === next) queues.delete(id);
	});
	queues.set(id, next);
	return next;
}

/**
 * Hands the events of one change to the WebSocket server. Resolves once they
 * are on their way to the table (or delivery failed); it never rejects.
 */
export function announce(db: Db, events: StoredEvent[]): Promise<void> {
	if (events.length === 0) return Promise.resolve();
	const campaignId = events[0].campaignId;
	const start = performance.now();
	const view = new EventView(db);
	let players: ReturnType<typeof playersOf> | undefined;
	const sent = send({
		campaignId,
		presentation: events.some((event) => event.entity === 'region' || event.entity === 'map')
			? refreshPresentation(db, campaignId) : undefined,
		events: events.map((event) => {
			const table = toLiveEvent(db, event, 'player', view);
			const said = view.readers.size ? JSON.stringify(table) : undefined;
			// A player who is let in on a secret may be owed something else than
			// the table is: more, or with a secret taken back, less. Only the
			// ones for whom it differs are named.
			const only: Record<string, ReturnType<typeof toLiveEvent>> = {};
			if (view.readers.size) players ??= playersOf(db, campaignId);
			for (const player of players ?? []) {
				if (!view.readers.has(player.id)) continue;
				const theirs = toLiveEvent(db, event, { role: 'player', userId: player.id }, view);
				if (JSON.stringify(theirs) !== said) only[player.id] = theirs;
			}
			return {
				seq: event.seq,
				to: { gm: toLiveEvent(db, event, 'gm', view), player: table },
				...(Object.keys(only).length ? { only } : {})
			};
		})
	});
	recordTime('live.project', start);
	return sent;
}

/**
 * Who is at a campaign's table this minute, by user id. The one thing the
 * app asks the WebSocket server, which alone knows who is connected: a seat
 * whose player is there is nobody else's to ask for. If it can't be
 * reached, nobody is at the table through it, so the answer is nobody.
 */
export async function onlineAt(campaignId: string): Promise<string[]> {
	try {
		const response = await fetch(`${BRIDGE_URL}/online?campaign=${encodeURIComponent(campaignId)}`, {
			headers: { authorization: `Bearer ${process.env.BRIDGE_SECRET ?? ''}` },
			signal: AbortSignal.timeout(2000)
		});
		if (!response.ok) return [];
		const ids: unknown = await response.json();
		return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

/**
 * Tells the GM who is asking for a seat, in place of whoever was asking a
 * moment ago. Nobody else is told.
 */
export function knocked(db: Db, campaignId: string): Promise<void> {
	return send({ campaignId, events: [], knocks: knocksOf(db, campaignId) });
}

/**
 * Tells the table of seats the GM has changed: what a player is called now,
 * or with null for a name, that the seat was taken away. The browsers that
 * sat in a seat that is gone are shown out.
 */
export function seated(
	campaignId: string,
	seats: { id: string; name: string | null }[]
): Promise<void> {
	return send({ campaignId, events: [], seats });
}

const pendingGallery = new Map<string, Promise<void>>();

/**
 * Tells everyone at the table that the gallery has changed: a picture was
 * added, revealed, hidden, renamed or taken out. They are told nothing of
 * what: each browser asks for the gallery again, and is sent what it may see.
 */
export function galleryChanged(campaignId: string): Promise<void> {
	const pending = pendingGallery.get(campaignId);
	if (pending) return pending;
	const batch = new Promise<void>((resolve) => {
		setTimeout(() => {
			pendingGallery.delete(campaignId);
			resolve(send({ campaignId, events: [], gallery: true }));
		}, 150);
	});
	pendingGallery.set(campaignId, batch);
	return batch;
}

/** Tells everyone what date it is in the world now, or with nothing, that there is none. */
export function dated(campaignId: string, date: string): Promise<void> {
	return send({ campaignId, events: [], date });
}

export function showToTable(campaignId: string, presentation: TablePicture | null): Promise<void> {
	return send({ campaignId, events: [], presentation });
}
