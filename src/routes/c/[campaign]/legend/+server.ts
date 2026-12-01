// A whole campaign as an AI can read it, as a file to download: for every
// map, pictures with each region, marker and token numbered, and a key that
// says what each number is and where it stands. The GM's, since it holds
// everything that is hidden. See src/lib/server/legend.ts for what is in it.

import { type RequestHandler } from '@sveltejs/kit';
import { getDb } from '#lib/server/db.ts';
import { campaignLegend, plainName } from '#lib/server/legend.ts';
import { requireMemberApi } from '#lib/server/session.ts';
import { tarStream, type TarFile } from '#lib/server/tar.ts';
import { canEditWorld } from '#lib/shared/rules.ts';

export const GET: RequestHandler = (event) => {
	const { campaign, actor } = requireMemberApi(event, event.params.campaign!);
	if (!canEditWorld(actor.role)) return new Response('Only the GM exports a campaign.', { status: 403 });

	// Sent as it is drawn, a map at a time: the download starts at once, and
	// a campaign of many maps is never in memory whole.
	const files = campaignLegend(getDb(), campaign);
	async function* entries(): AsyncGenerator<TarFile> {
		for await (const file of files) yield { name: file.name, size: file.bytes.length, bytes: [file.bytes] };
	}

	const day = new Date().toISOString().slice(0, 10);
	return new Response(tarStream(entries()), {
		headers: {
			'content-type': 'application/x-tar',
			'content-disposition': `attachment; filename="${plainName(campaign.name, 'campaign')}-for-an-AI-${day}.tar"`,
			'cache-control': 'no-store'
		}
	});
};
