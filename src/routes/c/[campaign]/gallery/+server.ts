// The gallery: what is in it, for the whole table, and putting a new
// picture in: the GM any picture, a player one for a token of their own.
// The pictures themselves are served by ../image/[file].

import { type RequestHandler } from '@sveltejs/kit';
import { getDb } from '#lib/server/db.ts';
import { asGalleryKind, listGallery } from '#lib/server/gallery.ts';
import { shelves } from '#lib/server/preparing.ts';
import { requireMemberApi } from '#lib/server/session.ts';
import { uploadPicture, UploadError } from '#lib/server/upload.ts';
import { ActionError, ERROR_STATUS } from '#lib/server/world.ts';
import { LIMITS, type GalleryAddition, type GalleryResponse } from '#lib/shared/types.ts';

function refuse(status: number, error: string) {
	return Response.json({ ok: false, error } satisfies GalleryResponse, { status });
}

// Looking is for everyone at the table: each is sent what they may see.
export const GET: RequestHandler = (event) => {
	const { actor } = requireMemberApi(event, event.params.campaign!);
	return Response.json(shelves(listGallery(getDb(), actor), actor) satisfies GalleryResponse);
};

export const POST: RequestHandler = async (event) => {
	const { actor } = requireMemberApi(event, event.params.campaign!);
	const gm = actor.role === 'gm';

	// A player sends a token picture and nothing bigger: it is refused before it is read.
	const room = gm ? LIMITS.imageBytes : LIMITS.tokenImageBytes;
	if (Number(event.request.headers.get('content-length') ?? 0) > room + 65536) {
		const what = gm ? 'Map images' : 'Token pictures';
		return refuse(413, `${what} can be up to ${room / 1024 / 1024} MB.`);
	}
	let form: FormData;
	try {
		form = await event.request.formData();
	} catch {
		return refuse(400, 'Malformed upload.');
	}
	const upload = form.get('file');
	if (!(upload instanceof File)) return refuse(400, 'No image was sent.');

	let kind;
	try {
		kind = asGalleryKind(form.get('kind'));
	} catch {
		return refuse(400, 'Malformed upload.');
	}
	const db = getDb();
	try {
		const result = await uploadPicture(db, actor, kind, upload.name, upload);
		if (event.url.searchParams.get('delta') === '1') {
			const { file, kind, name } = result;
			return Response.json((result.ready
				? { ok: true, item: result }
				: { ok: true, preparing: { file, kind, name, cutting: false, error: null } }
			) satisfies GalleryAddition);
		}
		return Response.json(shelves(listGallery(db, actor), actor) satisfies GalleryResponse);
	} catch (err) {
		if (err instanceof UploadError) return refuse(err.status, err.message);
		if (err instanceof ActionError) return refuse(ERROR_STATUS[err.code], err.message);
		throw err;
	}
};
