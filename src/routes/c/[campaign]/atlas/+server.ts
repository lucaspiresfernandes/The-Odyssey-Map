import type { RequestHandler } from '@sveltejs/kit';
import { atlasFor, present, publicPicture } from '#lib/server/atlas.ts';
import { showToTable } from '#lib/server/bridge.ts';
import { getDb } from '#lib/server/db.ts';
import { requireMemberApi } from '#lib/server/session.ts';
import { viewerOf } from '#lib/server/world.ts';

export const GET: RequestHandler = (event) => {
	const { actor } = requireMemberApi(event, event.params.campaign!);
	const clickedId = event.url.searchParams.get('region');
	return Response.json(atlasFor(getDb(), actor.campaignId, viewerOf(actor), clickedId), {
		headers: { 'cache-control': 'no-store' },
	});
};

export const POST: RequestHandler = async (event) => {
	const { actor } = requireMemberApi(event, event.params.campaign!);
	if (actor.role !== 'gm')
		return Response.json({ error: 'Only the GM can present.' }, { status: 403 });
	const id = (await event.request.json().catch(() => null))?.id;
	if (id !== null && typeof id !== 'string') {
		return Response.json({ error: 'Choose a region.' }, { status: 400 });
	}
	const picture = id === null ? null : publicPicture(getDb(), actor.campaignId, id);
	if (id !== null && !picture) {
		return Response.json(
			{ error: 'Reveal this region and its artwork to the whole table first.' },
			{ status: 409 },
		);
	}
	present(actor.campaignId, picture);
	await showToTable(actor.campaignId, picture);
	return Response.json({ ok: true });
};
