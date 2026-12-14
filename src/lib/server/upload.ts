import { galleryChanged } from './bridge';
import type { Db } from './db';
import { addToGallery, nameFromFile, newImageFile, requireRoomFor } from './gallery';
import { images } from './image-queue';
import { prepare } from './preparing';
import { getStorage } from './storage';
import {
	dropImages, memoryFor, memoryWarning, savedAs, shrunk, sniffImage, thumbOf, uploadKey,
	type ImageFormat
} from './tiles';
import { ActionError, type Actor } from './world';
import { tileLevels } from '../shared/tiles';
import { LIMITS, TOKEN_IMAGE_SIZE, type GalleryKind } from '../shared/types';

export class UploadError extends ActionError {
	constructor(public status: number, message: string) {
		super('invalid', message);
	}
}

/** Both the gallery form and MCP use the same checks, storage and tile queue. */
export async function uploadPicture(
	db: Db,
	actor: Actor,
	kind: GalleryKind,
	filename: string,
	upload: File | Uint8Array
) {
	requireRoomFor(db, actor, kind);
	const most = kind === 'map' ? LIMITS.imageBytes : LIMITS.tokenImageBytes;
	if ((upload instanceof File ? upload.size : upload.byteLength) > most) {
		const what = kind === 'map' ? 'Map images' : 'Token pictures';
		throw new UploadError(413, `${what} can be up to ${most / 1024 / 1024} MB.`);
	}

	const sent = upload instanceof File ? new Uint8Array(await upload.arrayBuffer()) : upload;
	const saved = await savedAs(sent);
	if (!saved) {
		if (!sniffImage(sent)) throw new UploadError(415, 'Use a PNG, JPEG, WebP, GIF or AVIF image.');
		throw new UploadError(415, "That file doesn't look like an image that can be read.");
	}
	const sentSize = { width: saved.width, height: saved.height };
	if (Math.max(sentSize.width, sentSize.height) > LIMITS.imageSide) {
		throw new UploadError(413, `Images can be up to ${LIMITS.imageSide} pixels on a side.`);
	}
	// Reckoned from the header, so one that would take too much memory to
	// unpack is turned away before any of it is.
	const heavy = memoryWarning(saved, sent.length);
	const estimate = memoryFor(saved, sent.length);
	if (heavy) throw new UploadError(413, heavy);

	// A map image is kept as it came. A token is a small thing on the map,
	// and many of them share the table, so its picture is kept small.
	let picture: { bytes: Uint8Array; width: number; height: number };
	let extension: ImageFormat = saved.format;
	if (kind === 'map') {
		picture = { bytes: sent, ...sentSize };
	} else {
		try {
			picture = await images.run('image.token', estimate, () => shrunk(sent, TOKEN_IMAGE_SIZE));
			extension = 'webp';
		} catch {
			throw new UploadError(415, "That file doesn't look like an image that can be read.");
		}
	}

	const file = newImageFile(extension);
	const storage = getStorage();
	await storage.put(uploadKey(file), picture.bytes);
	const kept = {
		kind,
		name: nameFromFile(filename),
		file,
		width: picture.width,
		height: picture.height
	};

	// A big image is cut into tiles before it goes in, which can take longer
	// than the upload is let sit silent: it is answered now, and the picture
	// joins the gallery when its tiles are done. See server/preparing.ts.
	if (kind === 'map' && tileLevels(picture.width, picture.height) > 0) {
		prepare(db, actor, kept, estimate);
		return { ...kept, ready: false as const };
	}

	// A small original still needs a successful decode before it is published.
	// Tokens were decoded by the resize above, so their thumbnails can run
	// in the background. The first reader shares that job.
	if (kind === 'map') {
		try {
			await thumbOf(file, { ...sentSize, estimate });
		} catch (err) {
			await dropImages([file]);
			console.error('Could not prepare map thumbnail', err);
			throw new UploadError(500, "The image couldn't be prepared. The server's output says why.");
		}
	}
	try {
		const item = addToGallery(db, actor, kept);
		if (kind === 'token') {
			void thumbOf(file, { width: kept.width, height: kept.height, estimate: 384 * 1024 ** 2 })
				.catch((err) => console.warn('Thumbnail preparation failed', err));
		}
		// Whoever has the gallery or the dock open reads it again.
		galleryChanged(actor.campaignId);
		return { ...item, ready: true as const };
	} catch (err) {
		await dropImages([file]);
		throw err;
	}
}
