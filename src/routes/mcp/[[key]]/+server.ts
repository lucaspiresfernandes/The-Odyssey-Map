// Where an AI works on a campaign: the address an assistant that speaks the
// Model Context Protocol is given, to read the campaign's maps and help the
// GM shape them. See src/lib/server/mcp.ts for the protocol, and
// src/lib/server/mcp-tools.ts for what an AI can do here.
//
// There is no login. Who is asking is said by a key the GM made for the
// campaign, which lets its holder in as the GM: either at the end of the
// address, `/mcp/<key>`, for the assistants that are given an address and
// nothing else, or in an `Authorization: Bearer <key>` header on `/mcp`,
// which keeps it out of the address.
//
// Only POST is answered. The protocol also lets a client open a stream with
// GET, for a server that has something to say unasked: this one never has,
// and says so with the 405 a missing handler gives.

import { type RequestHandler } from '@sveltejs/kit';
import { dated } from '#lib/server/bridge.ts';
import { campaignForAiKey, setDate } from '#lib/server/campaigns.ts';
import { carryOut } from '#lib/server/commands.ts';
import { getDb } from '#lib/server/db.ts';
import { answerMcp, mcpError, type McpTable } from '#lib/server/mcp.ts';

/** The key a request came with: at the end of its address, or in its header. */
function keyOf(event: Parameters<RequestHandler>[0]): string | null {
	if (event.params.key) return event.params.key;
	const header = event.request.headers.get('authorization') ?? '';
	return /^Bearer\s+(\S+)$/i.exec(header)?.[1] ?? null;
}

export const POST: RequestHandler = async (event) => {
	const db = getDb();
	const key = keyOf(event);
	const letIn = key ? campaignForAiKey(db, key) : null;
	if (!letIn) {
		return new Response('This address needs the key the GM made for the campaign.', {
			status: 401,
			headers: { 'www-authenticate': 'Bearer' }
		});
	}
	const { campaign, actor } = letIn;
	const table: McpTable = {
		db,
		campaign,
		actor,
		perform: (command) => carryOut(db, actor, command),
		async setDate(date) {
			const kept = setDate(db, actor, date);
			await dated(campaign.id, kept);
			return kept;
		}
	};

	let body: unknown;
	try {
		body = await event.request.json();
	} catch {
		return Response.json(mcpError(null, -32700, 'That is not JSON.'), { status: 400 });
	}
	const answer = await answerMcp(table, body);
	// Nothing in it wanted an answer: a notice, which is only taken in.
	if (answer === null) return new Response(null, { status: 202 });
	return Response.json(answer, { headers: { 'cache-control': 'no-store' } });
};
