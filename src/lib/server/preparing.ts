// Map images on their way into the gallery.
//
// A big map image is cut into tiles before it goes in, so that it is ready
// to be looked at the moment it is laid under a map. On a small server that
// takes minutes, longer than a connection is let sit silent, so the upload
// is answered at once and the cutting carries on here. The GM's gallery
// lists what is on its way, and the picture joins the gallery when its
// tiles are done.
//
// One picture is cut at a time: each may take most of the memory the server
// allows for one (LIMITS.imageMemory), and two at once could take it all.
//
// What is on its way is kept in memory only. If the server stops meanwhile,
// it is gone, and its upload is left in the storage unused.

import { galleryChanged } from './bridge';
import type { Db } from './db';
import { addToGallery } from './gallery';
import { dropImages, thumbOf, tilesOf } from './tiles';
import { ActionError, type Actor } from './world';
import { canEditWorld } from '../shared/rules';
import type { GalleryItem, GalleryKind, PreparingItem } from '../shared/types';

interface Job {
	campaignId: string;
	item: PreparingItem;
	/** Settles when this picture is in the gallery, or has failed to go in. */
	done: Promise<void>;
}

/** By file name, oldest first. */
const jobs = new Map<string, Job>();
/** The cutting, one picture after another. */
let line: Promise<void> = Promise.resolve();

/**
 * Cuts a map image already in the storage into tiles, then puts it in the
 * gallery and tells the table. Returns at once. If it can't be cut, its
 * files go and the GM is told why in their gallery.
 */
export function prepare(
	db: Db,
	actor: Actor,
	picture: { kind: GalleryKind; name: string; file: string; width: number; height: number }
): void {
	const item: PreparingItem = {
		file: picture.file,
		kind: picture.kind,
		name: picture.name,
		cutting: false,
		error: null
	};
	const fail = async (error: string) => {
		item.cutting = false;
		item.error = error;
		await dropImages([picture.file]);
		galleryChanged(actor.campaignId);
	};
	const done = line.then(async () => {
		item.cutting = true;
		try {
			await tilesOf(picture.file);
			await thumbOf(picture.file);
		} catch (err) {
			console.error(`Could not prepare ${picture.file}:`, err);
			return fail("The image couldn't be prepared. The server's output says why.");
		}
		try {
			addToGallery(db, actor, picture);
		} catch (err) {
			if (!(err instanceof ActionError)) console.error(`Could not keep ${picture.file}:`, err);
			return fail(
				err instanceof ActionError ? err.message : "The image couldn't be put in the gallery."
			);
		}
		jobs.delete(picture.file);
		galleryChanged(actor.campaignId);
	});
	jobs.set(picture.file, { campaignId: actor.campaignId, item, done });
	line = done.catch(() => {});
}

/** What is on its way into a campaign's gallery, oldest first: only the GM sends it. */
export function preparingIn(campaignId: string): PreparingItem[] {
	return [...jobs.values()]
		.filter((job) => job.campaignId === campaignId)
		.map((job) => ({ ...job.item }));
}

/** Settles once this picture is in the gallery or has failed to go in. For tests. */
export function settled(file: string): Promise<void> {
	return jobs.get(file)?.done ?? Promise.resolve();
}

/**
 * Forgets a picture that failed to go in, once the GM has read why. True if
 * there was one by that file name: one still on its way can't be.
 */
export function dismiss(actor: Actor, file: string): boolean {
	const job = jobs.get(file);
	if (!job || job.campaignId !== actor.campaignId || !canEditWorld(actor.role)) return false;
	if (job.item.error === null) {
		throw new ActionError('conflict', 'That image is still being prepared.');
	}
	jobs.delete(file);
	return true;
}

/** What a gallery endpoint answers with: the gallery, and for the GM what is on its way in. */
export function shelves(items: GalleryItem[], actor: Actor) {
	return {
		ok: true,
		items,
		...(canEditWorld(actor.role) ? { preparing: preparingIn(actor.campaignId) } : {})
	};
}
