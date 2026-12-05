// Draws the Underdark: what lies under Ploania, in the same frame as the
// map of the surface, so that a place below is under the same spot above.
//
//   bun scripts/atlas/underdark.ts                 the whole of it, 8192x6144, into maps/underdark/
//   bun scripts/atlas/underdark.ts --draft         half that, quick, to look at
//   bun scripts/atlas/underdark.ts --hd            three times the size, as the surface's one map is
//   bun scripts/atlas/underdark.ts --look <parts>  only parts of it, closer: name:x0,y0,x1,y1 in fractions
//                                                  of the map, several with ; between them
//   bun scripts/atlas/underdark.ts --width <n>     with --look: how wide each part is drawn (1600)
//   bun scripts/atlas/underdark.ts --out <folder>  somewhere other than maps/underdark/
//   bun scripts/atlas/underdark.ts --threads <n>   how many threads paint it
//   bun scripts/atlas/underdark.ts --seed <n>      other caves between the same places
//   bun scripts/atlas/underdark.ts --fresh         read the coasts above again, not reuse them
//
// Where things are is in underdark.json beside this file. The coasts above
// come from the picture the world was first drawn as, like the surface's.

import { mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import sharp from 'sharp';
import { buildDeep, type Places } from './deep.ts';
import type { Window } from './deeppaint.ts';
import { survey as readSurvey, type Survey } from './survey.ts';

const SOURCE = 'data/uploads/F12oYsSXEh-0Y5VsNj0fWnc.webp';
const CACHE = 'maps/.cache';
/** The dark is worked out on the surface's survey: half the size of the world's picture. */
const W = 4096;
const H = 3072;
const WORLD = { width: 8192, height: 6144 };

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => (flag(name) ? args[args.indexOf(`--${name}`) + 1] : null);
const OUT = value('out') ?? 'maps/underdark';
const SEED = Number(value('seed')) || 290;

mkdirSync(OUT, { recursive: true });
const started = Date.now();
const log = (line: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s  ${line}`);

// Only the coasts are wanted of the survey, and reading them takes a while: they are kept from one time to the next.
const kept = Bun.file(`${CACHE}/coast-${W}x${H}.bin`);
let survey: Survey;
if ((await kept.exists()) && !flag('fresh')) {
	survey = { w: W, h: H, coast: { w: W, h: H, d: new Float32Array(await kept.arrayBuffer()) } } as Survey;
} else {
	survey = await readSurvey(SOURCE, W, H);
	mkdirSync(CACHE, { recursive: true });
	await Bun.write(kept, survey.coast.d);
}
log('surveyed the coasts above');
const places: Places = await Bun.file(new URL('./underdark.json', import.meta.url)).json();
const deep = buildDeep(survey, places, SEED, log);

/** Moves every array of numbers in a thing into memory that threads share, so that handing the thing to a thread copies none of them. */
function share(thing: unknown, moved = new Map<unknown, unknown>()) {
	if (!thing || typeof thing !== 'object') return;
	for (const [key, value] of Object.entries(thing)) {
		if (!ArrayBuffer.isView(value)) {
			share(value, moved);
			continue;
		}
		if (value.buffer instanceof SharedArrayBuffer) continue;
		if (!moved.has(value)) {
			const from = value as Float32Array;
			const to = new (from.constructor as Float32ArrayConstructor)(new SharedArrayBuffer(from.byteLength));
			to.set(from);
			moved.set(value, to);
		}
		(thing as Record<string, unknown>)[key] = moved.get(value);
	}
}
share(deep);

/**
 * Paints a part of the dark, given in survey cells, as a picture of a given
 * size. It is painted in pieces, each with a strip of its neighbours around
 * it so that walls and shadows meet across the joins, several at once on
 * threads of their own (see deeppiece.ts).
 */
async function render(x0: number, y0: number, x1: number, y1: number, width: number, height: number): Promise<Uint8Array> {
	const PIECE = width > 12000 ? 2048 : 1024;
	const AROUND = 48;
	const sx = (x1 - x0) / width;
	const sy = (y1 - y0) / height;
	interface Piece {
		left: number;
		top: number;
		px0: number;
		py0: number;
		window: Window;
	}
	const pieces: Piece[] = [];
	for (let top = 0; top < height; top += PIECE) {
		for (let left = 0; left < width; left += PIECE) {
			const px0 = Math.max(0, left - AROUND);
			const py0 = Math.max(0, top - AROUND);
			const px1 = Math.min(width, left + PIECE + AROUND);
			const py1 = Math.min(height, top + PIECE + AROUND);
			pieces.push({
				left,
				top,
				px0,
				py0,
				window: { x0: x0 + px0 * sx, y0: y0 + py0 * sy, x1: x0 + px1 * sx, y1: y0 + py1 * sy, width: px1 - px0, height: py1 - py0, seed: SEED }
			});
		}
	}
	const threads = Math.max(1, Math.min(pieces.length, Number(value('threads')) || availableParallelism() - 2));
	const whole = new Uint8Array(width * height * 3);
	await new Promise<void>((done, failed) => {
		let begun = 0;
		let painted = 0;
		for (let t = 0; t < threads; t++) {
			const painter = new Worker(new URL('./deeppiece.ts', import.meta.url), { workerData: deep });
			let piece: Piece;
			const next = () => {
				if (begun === pieces.length) return void painter.terminate();
				piece = pieces[begun++];
				painter.postMessage(piece.window);
			};
			painter.on('error', failed);
			painter.on('message', (rgb: Uint8Array) => {
				const { left, top, px0, py0, window } = piece;
				const across = Math.min(PIECE, width - left);
				for (let y = top; y < Math.min(top + PIECE, height); y++) {
					const from = ((y - py0) * window.width + (left - px0)) * 3;
					whole.set(rgb.subarray(from, from + across * 3), (y * width + left) * 3);
				}
				if (++painted % 24 === 0 || painted === pieces.length) log(`${painted} of ${pieces.length} pieces painted`);
				if (painted === pieces.length) done();
				next();
			});
			next();
		}
	});
	return whole;
}

const look = value('look');
if (look) {
	const width = Number(value('width')) || 1600;
	for (const part of look.split(';')) {
		const [name, box] = part.split(':');
		const [fx0, fy0, fx1, fy1] = box.split(',').map(Number);
		const height = Math.round((width * (fy1 - fy0) * H) / ((fx1 - fx0) * W));
		const rgb = await render(fx0 * W, fy0 * H, fx1 * W, fy1 * H, width, height);
		await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toFile(`${OUT}/look-${name}.png`);
		log(`${OUT}/look-${name}.png  ${width}x${height}`);
	}
} else if (flag('hd')) {
	const width = WORLD.width * 3;
	const height = WORLD.height * 3;
	const whole = await render(0, 0, W, H, width, height);
	const raw = { raw: { width, height, channels: 3 as const }, limitInputPixels: false as const };
	// Not progressive: a server cutting this into tiles can then read it a strip
	// at a time, in about a twelfth of the memory. WebP stops at 16383 pixels a
	// side, so the big one is a JPEG, with a WebP as large as that format goes beside it.
	await sharp(whole, raw).jpeg({ quality: 92, chromaSubsampling: '4:4:4', progressive: false }).toFile(`${OUT}/The Underdark.jpg`);
	log(`${OUT}/The Underdark.jpg  ${width}x${height}`);
	mkdirSync(`${OUT}/smaller`, { recursive: true });
	await sharp(whole, raw).resize(16380, 12285).webp({ quality: 92, effort: 4 }).toFile(`${OUT}/smaller/The Underdark.webp`);
	log(`${OUT}/smaller/The Underdark.webp  16380x12285`);
} else {
	const half = flag('draft');
	const width = half ? WORLD.width / 2 : WORLD.width;
	const height = half ? WORLD.height / 2 : WORLD.height;
	const whole = await render(0, 0, W, H, width, height);
	const file = `${OUT}/${half ? 'draft' : 'The Underdark'}.webp`;
	await sharp(whole, { raw: { width, height, channels: 3 }, limitInputPixels: false }).webp({ quality: 92, effort: 4 }).toFile(file);
	log(`${file}  ${width}x${height}`);
	// And one small enough to take in at a glance.
	await sharp(whole, { raw: { width, height, channels: 3 }, limitInputPixels: false }).resize(1800).png().toFile(`${OUT}/glance.png`);
}
process.exit(0);
