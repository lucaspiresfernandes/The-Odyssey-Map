import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { openDb } from './db';
import { diskStorage, getStorage, memoryStorage, openStorage, setStorage } from './storage';
import { dropImages, memoryFor, readPart, savedAs, shrunk, thumbOf, tilesOf, tooHeavy, uploadKey, type Saved } from './tiles';
import { LIMITS } from '../shared/types';

// Inside the project on purpose, not in the system's temp folder: Windows
// treats freshly written folders differently here, and that is what the
// app runs into.
const dataDir = resolve('node_modules', '.cache', `odyssey-tiles-test-${process.pid}`);
const uploads = join(dataDir, 'uploads');
const tiles = join(dataDir, 'tiles');
const thumbs = join(dataDir, 'thumbs');

beforeAll(() => {
	setStorage(diskStorage(dataDir));
	mkdirSync(uploads, { recursive: true });
});

afterAll(() => {
	setStorage(undefined);
	rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** An image big enough to be cut into tiles. */
const big = (background = '#345') =>
	sharp({ create: { width: 2400, height: 1500, channels: 3, background } }).png();

/** Saves one the way an upload is, and cuts its tiles. */
async function upload(file: string) {
	await big().toFile(join(uploads, file));
	await tilesOf(file);
}

/** What is kept under a key, read as an image. */
async function look(key: string) {
	return sharp(await (await getStorage().get(key))!.bytes()).metadata();
}

test('dropped pictures go, thumbnail, tiles and all, and no others', async () => {
	await upload('a-first.png');
	await upload('a-second.png');
	await upload('b-only.png');
	for (const file of ['a-first.png', 'a-second.png', 'b-only.png']) await thumbOf(file);
	expect(existsSync(join(tiles, 'a-first', 'levels_files'))).toBe(true);
	expect(existsSync(join(thumbs, 'a-first.webp'))).toBe(true);

	// Straight after the tiles were written, as when a picture is taken out
	// of the gallery moments after it went up. One that was never there is
	// no trouble.
	await dropImages(['a-first.png', 'a-second.png', 'c-never.png']);

	expect(readdirSync(uploads)).toEqual(['b-only.png']);
	expect(readdirSync(tiles)).toEqual(['b-only']);
	expect(readdirSync(thumbs)).toEqual(['b-only.webp']);
});

test('a thumbnail is small, and made for small pictures too', async () => {
	await upload('d-big.png');
	await sharp({ create: { width: 300, height: 900, channels: 3, background: '#345' } })
		.png()
		.toFile(join(uploads, 'd-small.png'));

	const large = await look(await thumbOf('d-big.png'));
	const small = await look(await thumbOf('d-small.png'));
	expect([large.format, large.width, large.height]).toEqual(['webp', 360, 225]);
	expect([small.format, small.width, small.height]).toEqual(['webp', 120, 360]);
	await dropImages(['d-big.png', 'd-small.png']);
});

test('a token picture is shrunk to fit, and a small one left as it is', async () => {
	const portrait = await sharp({ create: { width: 1200, height: 1800, channels: 3, background: '#a42' } })
		.png()
		.toBuffer();
	const icon = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#a42' } })
		.png()
		.toBuffer();
	expect(await shrunk(portrait, 512)).toMatchObject({ width: 341, height: 512 });
	expect(await shrunk(icon, 512)).toMatchObject({ width: 64, height: 64 });
	expect(shrunk(new Uint8Array([1, 2, 3]), 512)).rejects.toThrow();
});

test('the memory a picture takes is reckoned from how it was saved, not how long its file is', () => {
	const colour = { channels: 3, deep: false, alpha: false, turned: false };
	const world = { ...colour, width: 24576, height: 18432 };
	const plain: Saved = { ...world, format: 'jpg', passes: false, fineColour: true };
	const progressive: Saved = { ...plain, passes: true };
	const webp: Saved = { ...colour, format: 'webp', width: 16380, height: 12285, passes: false, fineColour: true };

	// The same picture, the same size of file: one can be read a strip at a time, the other not.
	expect(memoryFor(plain, 76e6)).toBeLessThan(LIMITS.imageMemory / 2);
	expect(LIMITS.imageMemory).toBe(6 * 1024 ** 3);
	expect(memoryFor(progressive, 69e6)).toBeGreaterThan(5 * 1024 ** 3);
	expect(memoryFor(progressive, 69e6)).toBeLessThan(LIMITS.imageMemory);
	expect(memoryFor(webp, 29e6)).toBeLessThan(LIMITS.imageMemory);
	expect(memoryFor({ ...webp, format: 'avif', deep: true }, 15e6)).toBeGreaterThan(LIMITS.imageMemory);

	// Turned upright or seen through, it takes more, and never less for being bigger.
	expect(memoryFor({ ...plain, turned: true }, 0)).toBeGreaterThan(memoryFor(plain, 0));
	expect(memoryFor({ ...webp, alpha: true, channels: 4 }, 0)).toBeGreaterThan(memoryFor(webp, 0));
	expect(memoryFor({ ...webp, width: 16381 }, 0)).toBeGreaterThan(memoryFor(webp, 0));
});

test('a picture that would take too much memory is told apart by its header', async () => {
	const picture = () => sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#345' } });
	const plain = await picture().jpeg({ progressive: false }).toBuffer();
	const progressive = await picture().jpeg({ progressive: true, chromaSubsampling: '4:4:4' }).toBuffer();
	const sideways = await picture().jpeg({ progressive: false }).withMetadata({ orientation: 6 }).toBuffer();
	const interlaced = await picture().ensureAlpha().png({ progressive: true }).toBuffer();

	expect(await savedAs(plain)).toMatchObject({ format: 'jpg', width: 3000, height: 2000, passes: false, turned: false });
	expect(await savedAs(progressive)).toMatchObject({ passes: true, fineColour: true });
	// As wide as it will be once it is upright.
	expect(await savedAs(sideways)).toMatchObject({ width: 2000, height: 3000, turned: true });
	expect(await savedAs(interlaced)).toMatchObject({ format: 'png', channels: 4, alpha: true, passes: true });
	expect(await savedAs(new Uint8Array([1, 2, 3]))).toBeNull();

	// Six million pixels are nothing to worry about.
	for (const each of [plain, progressive, sideways, interlaced]) expect(await tooHeavy(each)).toBeNull();
	// With room for the plain one and no more, each of the others is told how to be saved.
	const room = memoryFor((await savedAs(plain))!, plain.length);
	expect(await tooHeavy(plain, room)).toBeNull();
	expect(await tooHeavy(progressive, room)).toContain('Save it as a JPEG that is not progressive');
	expect(await tooHeavy(sideways, room)).toContain('Save it the right way up');
	expect(await tooHeavy(interlaced, room)).toContain('Save it as a PNG that is not interlaced');
	expect(await tooHeavy(progressive, 1024 ** 3)).toBeNull();
	expect(await tooHeavy(progressive, room)).toMatch(/about 0\.\d GB of memory, and the server allows 0\.\d GB for one/);
	// One that can't be read is not for this to refuse.
	expect(await tooHeavy(new Uint8Array([1, 2, 3]), 0)).toBeNull();
});

test('tiles still being cut are waited for, not left behind', async () => {
	await big('#543').toFile(join(uploads, 'e-busy.png'));
	const cutting = tilesOf('e-busy.png');
	await dropImages(['e-busy.png']);
	await cutting.catch(() => {});

	expect(existsSync(join(uploads, 'e-busy.png'))).toBe(false);
	expect(existsSync(join(tiles, 'e-busy'))).toBe(false);
});

test('a storage that is not a disk is sent the same pieces, and gives them back', async () => {
	const disk = getStorage();
	const elsewhere = memoryStorage();
	expect(elsewhere.pathOf).toBeUndefined();
	setStorage(elsewhere);
	try {
		await elsewhere.put(uploadKey('f-far.png'), await big().toBuffer());
		const pieces = await tilesOf('f-far.png');
		const thumb = await thumbOf('f-far.png');

		const preview = await look(pieces.preview);
		expect([preview.format, preview.width, preview.height]).toEqual(['webp', 2048, 1280]);
		// The full-size level is 2400 across: four tiles of 512 and one of what is left.
		expect((await look(pieces.tile(0, 0, 0))).width).toBe(512);
		expect((await look(pieces.tile(0, 4, 2))).width).toBe(2400 - 4 * 512);
		expect(await elsewhere.has(pieces.tile(0, 5, 0))).toBe(false);
		expect((await look(thumb)).width).toBe(360);

		await dropImages(['f-far.png']);
		for (const key of [uploadKey('f-far.png'), pieces.preview, pieces.tile(0, 0, 0), thumb]) {
			expect(await elsewhere.has(key)).toBe(false);
		}
	} finally {
		setStorage(disk);
	}
});

test('a key never reaches outside the folder of a disk storage', async () => {
	expect(getStorage().get('../outside.png')).rejects.toThrow('not a key');
});

test('the database and the storage are each picked by the scheme of their address', () => {
	expect(() => openDb('libsql://example.invalid')).toThrow('No database driver answers to "libsql:"');
	expect(() => openStorage('s3://bucket')).toThrow('No storage answers to "s3:"');

	// In memory, so no file is left open for Windows to hold the folder by.
	expect(openDb('file::memory:')).toBeDefined();
	expect(openStorage(`file:${dataDir}`).pathOf?.('uploads/x.png')).toBe(join(uploads, 'x.png'));
});

test('warm tile reads reuse metadata and recover after the cache directory is cleared', async () => {
	const disk = getStorage();
	const storage = memoryStorage();
	let reads = 0;
	setStorage({
		...storage,
		async get(key) {
			if (key.endsWith('/done')) reads++;
			return storage.get(key);
		}
	});
	try {
		const file = 'warm.png';
		await storage.put(uploadKey(file), await big().toBuffer());
		const pieces = await tilesOf(file);
		const initial = reads;
		const key = (await tilesOf(file)).tile(0, 0, 0);
		expect(await readPart(file, key)).toBeTruthy();
		expect(reads).toBe(initial);
		await storage.remove('tiles/warm');
		expect(await readPart(file, pieces.preview)).toBeTruthy();
		expect(reads).toBeGreaterThan(initial);
		await dropImages([file]);
		await expect(tilesOf(file)).rejects.toThrow();
	} finally {
		setStorage(disk);
	}
});
