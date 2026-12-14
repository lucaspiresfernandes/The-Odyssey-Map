import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, getSessionUser } from '#lib/server/auth.ts';
import { recordTime } from '#lib/server/performance.ts';
import { getDb } from '#lib/server/db.ts';
import { isSameOrigin } from '#lib/server/session.ts';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * The most a request may carry: a map image, and a little for what goes
 * with it. MCP sends that image as base64. Campaign imports have their
 * own limit in vite.config.ts.
 */
const BODY_LIMIT = 264 * 1024 * 1024;

export const handle: Handle = async (input) => {
	const start = performance.now();
	let failed = true;
	try {
		const response = await handleRequest(input);
		failed = response.status >= 500;
		return response;
	} finally {
		recordTime(input.event.route.id ?? 'unmatched', start, failed);
	}
};

const handleRequest: Handle = async ({ event, resolve }) => {
	// Cross-site request forgery guard. SvelteKit's built-in check compares
	// against the origin the adapter assumes, and the adapter assumes https,
	// which would lock out a table playing over plain http on a LAN. This
	// compares hosts instead, so it holds on http and https alike.
	if (UNSAFE.has(event.request.method) && !isSameOrigin(event)) {
		return new Response('Cross-site requests are not allowed.', { status: 403 });
	}

	const sent = Number(event.request.headers.get('content-length') ?? 0);
	const limit = event.route.id === '/mcp/[[key]]' ? Math.ceil(BODY_LIMIT / 3) * 4 : BODY_LIMIT;
	if (sent > limit && event.url.pathname !== '/import') {
		return new Response('That is too much to send at once.', { status: 413 });
	}

	event.locals.user = getSessionUser(getDb(), event.cookies.get(SESSION_COOKIE));
	return resolve(event);
};
