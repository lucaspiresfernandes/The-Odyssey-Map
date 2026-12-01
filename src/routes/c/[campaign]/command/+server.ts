// Where every command is carried out. The WebSocket server forwards the
// commands it receives to this endpoint, with the sender's cookies, and the
// browser posts here itself when its live connection is down, so the map
// stays editable.

import { type RequestHandler } from '@sveltejs/kit';
import { carryOut } from '#lib/server/commands.ts';
import { getDb } from '#lib/server/db.ts';
import { requireMemberApi } from '#lib/server/session.ts';
import { toLiveEvent } from '#lib/server/visibility.ts';
import { ActionError, undoable, viewerOf, type ErrorCode } from '#lib/server/world.ts';
import { canSeeEvent } from '#lib/shared/rules.ts';
import type { CommandResponse } from '#lib/shared/types.ts';

const STATUS: Record<ErrorCode, number> = {
	invalid: 400,
	forbidden: 403,
	not_found: 404,
	conflict: 409
};

export const POST: RequestHandler = async (event) => {
	const { actor } = requireMemberApi(event, event.params.campaign!);

	if (!event.request.headers.get('content-type')?.includes('application/json')) {
		return Response.json({ ok: false, error: 'Malformed request.' } satisfies CommandResponse, { status: 415 });
	}
	let command: unknown;
	try {
		command = await event.request.json();
	} catch {
		return Response.json({ ok: false, error: 'Malformed request.' } satisfies CommandResponse, { status: 400 });
	}

	try {
		const db = getDb();
		const events = await carryOut(db, actor, command);
		// Only what is theirs to take back: a player who ends a turn has
		// changed the map, and that is the GM's to undo.
		const mine = events.filter((e) => canSeeEvent(actor.role, actor.userId, e));
		return Response.json({
			ok: true,
			events: events.map((e) => toLiveEvent(db, e, viewerOf(actor))).filter((e) => e !== null),
			undo: undoable(mine)
		} satisfies CommandResponse);
	} catch (err) {
		if (err instanceof ActionError) {
			return Response.json({ ok: false, error: err.message } satisfies CommandResponse, {
				status: STATUS[err.code]
			});
		}
		throw err;
	}
};
