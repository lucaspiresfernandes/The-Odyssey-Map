// A command carried out, and what follows from it: the same whoever sent
// it, a browser through the command endpoint or an AI through the MCP one.

import { announce } from './bridge';
import type { Db } from './db';
import { sweepGallery } from './gallery';
import { dropImages } from './tiles';
import { deletedMaps, performReceived, type Actor } from './world';
import type { StoredEvent } from '../shared/types';

/**
 * Carries out one command from `actor`, tells the table, and returns the
 * events it made. `command` is untrusted, as in `performReceived`, and a
 * command that is refused throws its `ActionError` from here.
 */
export async function carryOut(db: Db, actor: Actor, command: unknown): Promise<StoredEvent[]> {
	const events = performReceived(db, actor, command);
	// Deliver the change before answering, so the sender has already seen
	// its effect by the time their request resolves.
	await announce(db, events);
	// A deleted map may have been the last thing showing a picture that
	// was taken out of the gallery. Nothing holds that one any more.
	if (deletedMaps(events).length) await dropImages(sweepGallery(db, actor.campaignId));
	return events;
}
