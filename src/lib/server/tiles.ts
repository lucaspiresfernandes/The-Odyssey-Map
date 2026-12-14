// What is made from the pictures the campaign keeps.
//
// A big map image is cut into the preview and tiles described in
// src/lib/shared/tiles.ts. Every picture gets a thumbnail, for the gallery.
// They are made once per picture and kept in the storage beside it, under
// `tiles/` and `thumbs/`. Either can be emptied at any time: whatever is
// missing is made again the next time someone asks for it.
//
// Everything here goes through `server/storage.ts`, so none of it cares
// whether the pictures are on this machine's disk or somewhere else.

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { images } from './image-queue';
import { getStorage } from '#lib/server/storage.ts';
import { PREVIEW_SIZE, TILE_SIZE, tileLevels } from '#lib/shared/tiles.ts';
import { LIMITS } from '#lib/shared/types.ts';

/** A file name without its extension: what the things made from a picture are filed under. */
const stem = (file: string) => file.slice(0, file.lastIndexOf('.'));

/** The key a picture itself is kept under, as it was uploaded. */
export const uploadKey = (file: string) => `uploads/${file}`;
const thumbKey = (file: string) => `thumbs/${stem(file)}.webp`;
/** Everything cut from a big map image is under this. */
const tilesKey = (file: string) => `tiles/${stem(file)}`;

/** Opens an image the way a browser shows it: turned upright if a camera stored it sideways. */
function open(input: string | Uint8Array) {
	return sharp(input, { limitInputPixels: LIMITS.imageSide ** 2 }).autoOrient();
}

/** The kinds of picture that are kept, by the extension their files are given. */
export type ImageFormat = 'png' | 'jpg' | 'gif' | 'webp' | 'avif';

/** What kind of picture some bytes are, going by the bytes themselves and not by what they are called. */
export function sniffImage(bytes: Uint8Array): ImageFormat | null {
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
	if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
	if (ascii(0, 4) === 'GIF8') return 'gif';
	if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
	if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'avif';
	return null;
}

/** The size of an image in pixels, or null if it can't be read as one. */
export async function imageSize(
	input: string | Uint8Array
): Promise<{ width: number; height: number } | null> {
	try {
		// Only the header is read here, so any size is safe to look at.
		const { autoOrient } = await sharp(input, { limitInputPixels: false }).metadata();
		return { width: autoOrient.width, height: autoOrient.height };
	} catch {
		return null;
	}
}

/** What the header of a picture says about how it was saved: all that decides how much room unpacking it takes. */
export interface Saved {
	format: ImageFormat;
	width: number;
	height: number;
	/** One for grey, three for colour, and one more where there is transparency. */
	channels: number;
	/** Sixteen bits to a colour, not eight. */
	deep: boolean;
	alpha: boolean;
	/** Saved in passes over the whole picture: a progressive JPEG, an interlaced PNG. */
	passes: boolean;
	/** A JPEG that keeps its colour as finely as its light (4:4:4), not at half the size. */
	fineColour: boolean;
	/** Stored on its side or upside down, and turned upright when it is opened. */
	turned: boolean;
}

// How much memory making the preview and the tiles of a picture takes, as
// measured on 2026-11-30 by cutting pictures of 13, 50, 200 and 450 million
// pixels of every kind below and watching the most the process held. Each
// number is a little above the worst that was seen.
//
// What decides it is whether the picture can be read a strip at a time. A
// plain JPEG or PNG can, and takes next to nothing however big it is. One
// saved in passes, or one that has to be turned upright, is unpacked whole
// first; so is every WebP, GIF and AVIF.

/**
 * What it takes whatever the picture, in bytes: the cutting's own share, and
 * as much again for the app around it and what the pictures before left behind.
 */
const STANDING = 250e6;
/** What transparency adds, whatever the size. */
const WITH_ALPHA = 130e6;
/** Bytes for each pixel of a picture read a strip at a time. */
const IN_STRIPS = 1.2;
/** The same for a PNG with sixteen bits to a colour. */
const DEEP_IN_STRIPS = 3.8;
/** Bytes for each colour of each pixel of a picture held whole and unpacked. */
const HELD_WHOLE = 1.3;
/** Bytes for each pixel of a progressive JPEG, which is kept whole in the form it was packed in. */
const IN_PASSES = 6.4;
const IN_PASSES_FINE = 12.5;
const WEBP_PIXEL = 8.3;
const GIF_PIXEL = 9;
const AVIF_PIXEL = 20.5;

/**
 * About how many bytes of memory it takes to make the preview and the tiles
 * of a picture saved this way, which is `bytes` long as a file: reckoned
 * from its header, before any of it is unpacked.
 */
export function memoryFor(saved: Saved, bytes: number): number {
	const whole = HELD_WHOLE * saved.channels * (saved.deep ? 2 : 1);
	let pixel: number;
	if (saved.format === 'jpg') {
		if (saved.passes) {
			pixel = saved.fineColour && saved.channels > 1 ? IN_PASSES_FINE : IN_PASSES;
			if (saved.turned) pixel += whole;
		} else {
			pixel = saved.turned ? whole : IN_STRIPS;
		}
	} else if (saved.format === 'png') {
		if (saved.passes || saved.turned) pixel = whole;
		else pixel = saved.deep ? DEEP_IN_STRIPS : IN_STRIPS;
	} else if (saved.format === 'webp') {
		pixel = WEBP_PIXEL;
	} else if (saved.format === 'gif') {
		pixel = GIF_PIXEL;
	} else {
		pixel = AVIF_PIXEL * (saved.deep ? 2 : 1);
	}
	// The file itself is held twice over while it is being kept: as it came, and as it is handed on.
	return STANDING + (saved.alpha ? WITH_ALPHA : 0) + saved.width * saved.height * pixel + 2 * bytes;
}

/** How a picture was saved, going by its header, or null if it can't be read as one. */
export async function savedAs(bytes: Uint8Array): Promise<Saved | null> {
	const format = sniffImage(bytes);
	if (!format) return null;
	return readHeader(bytes, format);
}

async function readHeader(input: string | Uint8Array, format: ImageFormat): Promise<Saved | null> {
	try {
		const header = await sharp(input, { limitInputPixels: false }).metadata();
		return {
			format,
			width: header.autoOrient.width,
			height: header.autoOrient.height,
			channels: header.channels ?? 4,
			deep: header.depth !== 'uchar',
			alpha: header.hasAlpha ?? true,
			passes: header.isProgressive ?? false,
			fineColour: header.chromaSubsampling !== '4:2:0',
			turned: (header.orientation ?? 1) !== 1
		};
	} catch {
		return null;
	}
}

const gigabytes = (bytes: number, round = Math.round) =>
	`${(round((bytes / 1024 ** 3) * 10) / 10).toFixed(1).replace(/\.0$/, '')} GB`;

/**
 * Why a picture can't be taken, in words for whoever sent it, if preparing it
 * would take more memory than one picture is allowed: null if it wouldn't, or
 * if it can't be read at all, which is for someone else to say.
 */
export async function tooHeavy(bytes: Uint8Array, most: number = LIMITS.imageMemory): Promise<string | null> {
	const saved = await savedAs(bytes);
	if (!saved) return null;
	return memoryWarning(saved, bytes.length, most);
}

export function memoryWarning(saved: Saved, length: number, most: number = LIMITS.imageMemory) {
	const needs = memoryFor(saved, length);
	if (needs <= most) return null;
	// A plain JPEG or PNG is read a strip at a time, so the same picture saved as one may well fit.
	const plainly =
		saved.passes && saved.format === 'jpg'
			? 'Save it as a JPEG that is not progressive'
			: saved.passes && saved.format === 'png'
				? 'Save it as a PNG that is not interlaced'
				: saved.turned && (saved.format === 'jpg' || saved.format === 'png')
					? 'Save it the right way up'
					: 'Save it as a JPEG that is not progressive';
	// Rounded up, so that what is too much never reads the same as what is allowed.
	return `Preparing this image would take about ${gigabytes(needs, Math.ceil)} of memory, and the server allows ${gigabytes(most)} for one. ${plainly}, or make it smaller.`;
}

const WEBP = { quality: 90, smartSubsample: true } as const;

/**
 * A picture made to fit inside a square of `side` pixels, as WebP. One that
 * fits already is not made bigger. Throws if it can't be read.
 */
export async function shrunk(
	input: string | Uint8Array,
	side: number
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
	const { data, info } = await open(input)
		.resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
		.webp(WEBP)
		.toBuffer({ resolveWithObject: true });
	return { bytes: data, width: info.width, height: info.height };
}

/** What is kept under `key`, as bytes. Throws when nothing is. */
async function bytesOf(key: string): Promise<Uint8Array> {
	const kept = await getStorage().get(key);
	if (!kept) throw new Error(`Nothing is kept under ${key}.`);
	return kept.bytes();
}

/**
 * Written last, so its presence says the tiles are complete. It holds the
 * number sharp gave the full-size level: sharp counts its levels from the
 * smallest up, the other way round from ours.
 */
const DONE = 'done';

async function build(file: string): Promise<void> {
	const storage = getStorage();
	const base = tilesKey(file);
	// Whatever is there already was left half-made.
	await storage.remove(base);

	// On this machine's disk everything is written straight into place and
	// nothing is moved afterwards: on Windows a folder of files this fresh
	// often can't be moved yet. For a storage that is somewhere else, the
	// tiles are cut in a scratch folder and sent over from there.
	const place = storage.pathOf?.(base);
	const dir = place ?? mkdtempSync(join(tmpdir(), 'odyssey-tiles-'));
	try {
		mkdirSync(dir, { recursive: true });
		// A path where there is one: sharp then reads a big image a strip at a time.
		const source = storage.pathOf?.(uploadKey(file)) ?? (await bytesOf(uploadKey(file)));

		await open(source)
			.resize({ width: PREVIEW_SIZE, height: PREVIEW_SIZE, fit: 'inside' })
			.webp(WEBP)
			.toFile(join(dir, 'preview.webp'));

		// Makes `levels_files/<level>/<x>_<y>.webp`.
		await open(source)
			.webp(WEBP)
			.tile({ size: TILE_SIZE, overlap: 0, layout: 'dz', depth: 'onetile' })
			.toFile(join(dir, 'levels'));

		const levels = readdirSync(join(dir, 'levels_files')).filter((name) =>
			Number.isInteger(Number(name))
		);
		const full = String(Math.max(...levels.map(Number)));
		if (place) {
			writeFileSync(join(dir, DONE), full);
			return;
		}

		await storage.put(`${base}/preview.webp`, await Bun.file(join(dir, 'preview.webp')).bytes());
		for (const level of levels) {
			for (const tile of readdirSync(join(dir, 'levels_files', level))) {
				const bytes = await Bun.file(join(dir, 'levels_files', level, tile)).bytes();
				await storage.put(`${base}/levels_files/${level}/${tile}`, bytes);
			}
		}
		await storage.put(`${base}/${DONE}`, new TextEncoder().encode(full));
	} finally {
		if (!place) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	}
}

// A stored original may have arrived through a campaign import or survived
// a restart. Read just the header from disk before scheduling any decode.
async function original(file: string) {
	const storage = getStorage();
	const key = uploadKey(file);
	const blob = await storage.get(key);
	if (!blob) throw new Error('Missing original picture.');
	const path = storage.pathOf?.(key);
	const saved = path
		? await readHeader(path, file.slice(file.lastIndexOf('.') + 1) as ImageFormat)
		: await savedAs(await blob.bytes());
	if (!saved) throw new Error('Unreadable original picture.');
	return { ...saved, estimate: memoryFor(saved, blob.size) };
}

const levels = new Map<string, number>();
const MAX_LEVEL_ENTRIES = 4096;

/** What `DONE` says about a picture's tiles, once they are all there: made first if they aren't. */
async function tiled(file: string, started?: () => void, estimate?: number): Promise<number> {
	const cached = levels.get(file);
	if (cached !== undefined) return cached;
	const storage = getStorage();
	const marker = `${tilesKey(file)}/${DONE}`;
	let done = await storage.get(marker);
	if (!done) {
		const bytes = estimate ?? (await original(file)).estimate;
		await images.run('image.tiles', bytes, () => {
			started?.();
			return build(file);
		});
		done = await storage.get(marker);
	}
	if (!done) throw new Error(`The tiles of ${file} went missing while they were being made.`);
	const full = Number(await done.text());
	if (levels.size >= MAX_LEVEL_ENTRIES) levels.delete(levels.keys().next().value!);
	levels.set(file, full);
	return full;
}

// Whoever asks for a picture's tiles or its thumbnail while they are being
// looked for or made waits for the same answer. Each is in here from the
// moment it is asked for, so `dropImages` never misses one that has begun.
const building = new Map<string, Promise<number>>();

/**
 * The keys of the preview and the tiles of an uploaded image, which are
 * made first if they aren't there yet. `file` is the name of a picture.
 */
export async function tilesOf(
	file: string,
	started?: () => void,
	estimate?: number
): Promise<{ preview: string; tile: (level: number, x: number, y: number) => string }> {
	const base = tilesKey(file);
	let job = building.get(file);
	if (!job) {
		job = tiled(file, started, estimate).finally(() => building.delete(file));
		building.set(file, job);
	}
	const full = await job;
	return {
		preview: `${base}/preview.webp`,
		tile: (level, x, y) => `${base}/levels_files/${full - level}/${x}_${y}.webp`
	};
}

/** A cache directory can be cleared while the server is running. Retry a
 * missing part once if the completion marker has disappeared too. */
export async function readPart(file: string, key: string) {
	const storage = getStorage();
	const blob = await storage.get(key);
	if (blob || await storage.has(`${tilesKey(file)}/${DONE}`)) return blob;
	levels.delete(file);
	await tilesOf(file);
	return storage.get(key);
}

/** The longest side of a thumbnail: a card in the gallery, on a sharp screen. */
const THUMB_SIZE = 360;

const thumbing = new Map<string, Promise<void>>();

/**
 * The key of a picture's thumbnail, which is made first if it isn't there
 * yet. `file` is the name of a picture.
 */
export async function thumbOf(
	file: string,
	known?: { width: number; height: number; estimate: number }
): Promise<string> {
	const storage = getStorage();
	const key = thumbKey(file);
	let job = thumbing.get(file);
	if (!job) {
		job = (async () => {
			if (await storage.has(key)) return;
			// Join a pending tile build before taking a slot for the thumbnail.
			// Holding a slot while waiting on another job could deadlock.
			const tiled = !known && (levels.has(file) || await storage.has(`${tilesKey(file)}/${DONE}`));
			const info = known ?? (tiled ? null : await original(file));
			let estimate: number;
			let source: Blob | null;
			if (info && tileLevels(info.width, info.height) === 0) {
				source = await storage.get(uploadKey(file));
				estimate = info.estimate;
			} else {
				const { preview } = await tilesOf(file, undefined, info?.estimate);
				source = await readPart(file, preview);
				estimate = 384 * 1024 ** 2;
			}
			if (!source) throw new Error('Missing thumbnail source.');
			await images.run('image.thumbnail', estimate, async () => {
				const small = await shrunk(await source.bytes(), THUMB_SIZE);
				await storage.put(key, small.bytes);
			});
		})().finally(() => thumbing.delete(file));
		thumbing.set(file, job);
	}
	await job;
	return key;
}

/**
 * Removes pictures from the storage, each with its thumbnail, preview and
 * tiles. For pictures the gallery has let go of: nothing can ask for them
 * again. One that won't go is left behind with a warning, since the
 * database has forgotten it either way.
 */
export async function dropImages(files: string[]): Promise<void> {
	// Whatever is still being made would be written back after it went.
	await Promise.allSettled(files.flatMap((file) => [building.get(file), thumbing.get(file)]));

	const storage = getStorage();
	for (const file of files) {
		levels.delete(file);
		for (const key of [uploadKey(file), tilesKey(file), thumbKey(file)]) {
			try {
				await storage.remove(key);
			} catch (err) {
				console.warn(`Could not remove ${key}:`, err);
			}
		}
	}
}
