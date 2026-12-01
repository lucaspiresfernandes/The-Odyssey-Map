// One map as an AI can read it, as a file to download: pictures of the map
// with every region, marker and token numbered, and a key that says what
// each number is and where it stands. The GM's, since it holds everything
// that is hidden. See src/lib/server/legend.ts for what is in it.

import { type RequestHandler } from '@sveltejs/kit';
import { getDb } from '#lib/server/db.ts';
import { legendOf } from '#lib/server/legend.ts';
import { getMapSnapshot } from '#lib/server/queries.ts';
import { requireMemberApi } from '#lib/server/session.ts';
import { tarStream, type TarFile } from '#lib/server/tar.ts';
import { canEditWorld } from '#lib/shared/rules.ts';

export const GET: RequestHandler = async (event) => {
	const { user, campaign, actor } = requireMemberApi(event, event.params.campaign!);
	if (!canEditWorld(actor.role)) return new Response('Only the GM exports a map.', { status: 403 });

	const snapshot = getMapSnapshot(getDb(), campaign.id, event.params.map!, {
		role: actor.role,
		userId: user.id
	});
	if (!snapshot) return new Response('Map not found', { status: 404 });

	// Drawn before anything is sent, so a picture that can't be made is an
	// answer that says so, and not half a file.
	const files = await legendOf(snapshot, campaign);
	async function* entries(): AsyncGenerator<TarFile> {
		for (const file of files) yield { name: file.name, size: file.bytes.length, bytes: [file.bytes] };
	}

	// A file name any system will take, made from the name of the map.
	const plain = snapshot.map.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'map';
	const day = new Date().toISOString().slice(0, 10);
	return new Response(tarStream(entries()), {
		headers: {
			'content-type': 'application/x-tar',
			'content-disposition': `attachment; filename="${plain}-for-an-AI-${day}.tar"`,
			'cache-control': 'no-store'
		}
	});
};
