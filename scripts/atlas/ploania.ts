// Draws Ploania: the whole world, and a closer map of each of its regions.
//
//   bun scripts/atlas/ploania.ts                  everything, into maps/ploania/
//   bun scripts/atlas/ploania.ts --only Velmir    one map ("world" for the whole)
//   bun scripts/atlas/ploania.ts --draft          small and quick, to look at
//   bun scripts/atlas/ploania.ts --fresh          rebuild the terrain (and --hd's fine ground), not reuse it
//   bun scripts/atlas/ploania.ts --settle <file>  build towns where a heatmap says (see settle.ts)
//   bun scripts/atlas/ploania.ts --bridges <file> with --settle: bridge the sea where a heatmap says (see bridges.ts)
//   bun scripts/atlas/ploania.ts --roads <file>   with --settle: lay the roads the map has markers along (see roads.json)
//   bun scripts/atlas/ploania.ts --out <folder>   somewhere other than maps/ploania/
//
//   bun scripts/atlas/ploania.ts --hd             only the world, three times the size: one map for everything
//   bun scripts/atlas/ploania.ts --threads <n>    with --hd: how many threads paint it, when not as many as the machine has cores for
//
// With --settle each city has fields around it; add --wild to leave the land as grass.
// --only takes several names with commas between them.
//
// The islands come from the picture the world was first drawn as, so the
// coasts stay where they were. The regions come from regions.json beside
// this file: each close-up is the box around its region, which is the part
// of the world the app shows for a region with no picture of its own.

import { mkdirSync, existsSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import sharp from 'sharp';
import { readStrokes } from './bridges.ts';
import { fbm, smoothstep } from './fields.ts';
import { paint, prepare, type View } from './paint.ts';
import type { Window, World } from './piece.ts';
import { drawTown, farmsOf, fellingOf, groundOf, readHeat, settle, type Route, type Works } from './settle.ts';
import { survey as readSurvey } from './survey.ts';
import { buildTerrain, raiseOn, raiseVolcano, refine, type Patch, type River, type Terrain, type Volcano } from './terrain.ts';

const SOURCE = 'data/uploads/F12oYsSXEh-0Y5VsNj0fWnc.webp';
const CACHE = 'maps/.cache';
/** The survey and the terrain are worked out at half the size of the world's picture. */
const W = 4096;
const H = 3072;
const WORLD = { width: 8192, height: 6144 };
const SEED = 290;

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => (flag(name) ? args[args.indexOf(`--${name}`) + 1] : null);
const only = value('only')?.toLowerCase().split(',') ?? null;
const OUT = value('out') ?? 'maps/ploania';
const draft = flag('draft');

interface Region {
	name: string;
	/** The box around it, in fractions of the world. */
	box: [number, number, number, number];
}
const regions: Region[] = await Bun.file(new URL('./regions.json', import.meta.url)).json();

mkdirSync(OUT, { recursive: true });
mkdirSync(CACHE, { recursive: true });
const started = Date.now();
const log = (line: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s  ${line}`);

const survey = await readSurvey(SOURCE, W, H);
log('surveyed the old map');

async function terrainOf(): Promise<Terrain> {
	const heights = `${CACHE}/heights.bin`;
	const streams = `${CACHE}/rivers.bin`;
	const lifts = `${CACHE}/lift.bin`;
	const flows = `${CACHE}/flow.bin`;
	const rest = `${CACHE}/terrain.json`;
	if (!flag('fresh') && [heights, streams, lifts, flows, rest].every((file) => existsSync(file))) {
		const read = async (file: string) => ({ w: W, h: H, d: new Float32Array(await Bun.file(file).arrayBuffer()) });
		const d = (await read(heights)).d;
		const all = new Float32Array(await Bun.file(streams).arrayBuffer());
		const rivers: River[] = [];
		for (let at = 0; at < all.length; ) {
			const count = all[at++];
			rivers.push({ points: all.slice(at, at + count * 3) });
			at += count * 3;
		}
		log('terrain reused');
		const { repose, craters } = await Bun.file(rest).json();
		return { w: W, h: H, height: { w: W, h: H, d }, lift: await read(lifts), flow: await read(flows), repose, craters, rivers };
	}
	const terrain = buildTerrain(survey, {
		seed: SEED,
		// Dragonpeak: the one mountain the old map drew bigger than all the others. A volcano.
		summits: [{ x: 0.5715, y: 0.392, reach: 0.036, height: 0.75, crater: 0.004 }],
		log
	});
	await Bun.write(heights, terrain.height.d);
	await Bun.write(lifts, terrain.lift.d);
	await Bun.write(flows, terrain.flow.d);
	await Bun.write(rest, JSON.stringify({ repose: terrain.repose, craters: terrain.craters }));
	const total = terrain.rivers.reduce((sum, r) => sum + 1 + r.points.length, 0);
	const all = new Float32Array(total);
	let at = 0;
	for (const r of terrain.rivers) {
		all[at++] = r.points.length / 3;
		all.set(r.points, at);
		at += r.points.length;
	}
	await Bun.write(streams, all);
	return terrain;
}

/**
 * Volcanoes raised on the land once it is worn, each where a marker on the
 * map stands. They are put in on every run and never kept with the
 * terrain, so one can be added, moved or taken away without the land
 * being worn again, and without a river or a town anywhere else moving.
 */
const VOLCANOES: Volcano[] = [
	// The Ironveil Mountains of Udrurg: the top of the mountain their marker on the world map stands at the foot of.
	{ x: 0.70325, y: 0.0589, crater: 0.0019, rise: 0.08 }
];

const worn = await terrainOf();
const terrain: Terrain = { ...worn, height: { ...worn.height, d: worn.height.d.slice() }, craters: [...worn.craters] };
const raised = VOLCANOES.map((volcano) => {
	const crater = raiseVolcano(terrain, volcano, SEED);
	log(`volcano raised at ${crater.u.toFixed(0)}, ${crater.v.toFixed(0)}: rim ${crater.rim.toFixed(2)}`);
	return crater;
});
const fields = prepare(survey, terrain);
const heat = value('settle');
const spans = value('bridges');
if (spans && !heat) {
	// A bridge is part of the roads, and the roads are laid between the cities.
	console.error('--bridges needs --settle: bridges are built along with the towns');
	process.exit(1);
}
const marked = value('roads');
if (marked && !heat) {
	console.error('--roads needs --settle: roads are laid along with the towns');
	process.exit(1);
}
/** The roads file: where each stop stands, in fractions of the world as the app's markers are, and which stops each road goes by. */
async function readRoutes(file: string): Promise<Route[]> {
	const { stops, roads }: { stops: Record<string, [number, number]>; roads: { name: string; stops: string[] }[] } = await Bun.file(file).json();
	return roads.map((road) => ({
		name: road.name,
		stops: road.stops.map((name) => {
			if (!stops[name]) throw new Error(`${file}: ${road.name} goes by "${name}", which is not among the stops`);
			return { name, x: stops[name][0] * W, y: stops[name][1] * H };
		})
	}));
}
/**
 * Places built by hand, which no heatmap has a patch for. The Crimson
 * Coliseum is the crater in the Ironveil Mountains: the ground round it
 * is cleared and built on, and a path comes up to it from Tarn-Vul.
 */
const [coliseum] = raised;
const works: Works[] = [
	{
		name: 'Crimson Coliseum',
		x: coliseum.u,
		y: coliseum.v,
		inner: coliseum.radius * 1.2,
		outer: coliseum.radius * 2.4,
		// The middle of Tarn-Vul's region on the world map.
		from: [0.69293 * W, 0.08678 * H]
	}
];
const town = heat
	? settle(survey, terrain, await readHeat(heat, W, H), SEED, log, spans ? await readStrokes(spans, W, H) : [], marked ? await readRoutes(marked) : [], works)
	: null;
const built = town ? groundOf(town) : undefined;
const farms = town && !flag('wild') ? farmsOf(town) : undefined;
const felled = town ? fellingOf(town) : undefined;

/**
 * Atlantis is a box of open sea on the world map. Its own map shows what
 * lies under that sea: rings of land around a citadel, with a canal cut
 * through them, as shallows a little paler than the deep around them.
 */
function sunkenCity(cx: number, cy: number, radius: number): View['extra'] {
	return (u, v, depth) => {
		// Seen a little from one side, so the rings are not quite round.
		const dx = (u - cx) * 0.96 + (v - cy) * 0.2;
		const dy = ((v - cy) * 0.96 - (u - cx) * 0.2) * 1.18;
		const r = Math.hypot(dx, dy) / (radius * (1 + 0.1 * fbm(u / 45, v / 45, SEED + 7, 3)));
		if (r > 1.25) return depth;
		let rise = 0;
		for (const [at, wide] of [
			[0, 0.14],
			[0.36, 0.07],
			[0.62, 0.08],
			[0.9, 0.09]
		]) {
			rise = Math.max(rise, 1 - smoothstep(wide * 0.4, wide, Math.abs(r - at)));
		}
		if (dy > 0 && r > 0.2) rise *= smoothstep(0.02, 0.05, Math.abs(dx) / radius);
		// Broken by the sea and by time: whole stretches of a ring are gone.
		rise *= smoothstep(-0.25, 0.3, fbm(u / 30, v / 30, SEED + 9, 3) + 0.25 - 0.3 * r);
		rise *= 0.6 + 0.4 * fbm(u / 6, v / 6, SEED + 8, 3);
		return depth * (1 - 0.72 * rise);
	};
}

async function save(name: string, view: View) {
	const rgb = paint(fields, { ...view, built, farms, felled });
	if (town) drawTown(rgb, view, town);
	const file = `${OUT}/${name}${draft ? '.draft' : ''}.webp`;
	await sharp(rgb, { raw: { width: view.width, height: view.height, channels: 3 }, limitInputPixels: false })
		.webp({ quality: 92, effort: 4 })
		.toFile(file);
	log(`${file}  ${view.width}x${view.height}`);
}

/**
 * The ground of the whole world worked out twice as fine, for the big map.
 * It comes from the old map and the terrain and nothing else, so it is
 * kept from one run to the next: towns and bridges can be drawn over and
 * over without working it out again. A terrain built since then, or
 * --fresh, has it worked out anew. What is kept is the worn land alone:
 * the volcanoes are raised on it each time.
 */
async function fineGround(): Promise<Patch> {
	const CELL = 0.5;
	const file = `${CACHE}/ground.bin`;
	const w = W / CELL;
	const h = H / CELL;
	const kept = existsSync(file) ? statSync(file) : null;
	let ground: Patch;
	if (!flag('fresh') && kept && kept.size === w * h * 4 && kept.mtimeMs > statSync(`${CACHE}/heights.bin`).mtimeMs) {
		log('ground reused');
		ground = { x0: 0, y0: 0, cell: CELL, grid: { w, h, d: new Float32Array(await Bun.file(file).arrayBuffer()) } };
	} else {
		ground = refine(survey, worn, [0, 0, W, H], CELL, SEED);
		log(`ground worked out at ${ground.grid.w}x${ground.grid.h}`);
		await Bun.write(file, ground.grid.d);
	}
	for (const crater of raised) raiseOn(ground.grid, ground.x0, ground.y0, CELL, crater, terrain.repose, SEED);
	return ground;
}

/**
 * Moves every array of numbers in a thing into memory that threads share,
 * so that handing the thing to a thread copies none of them.
 */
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

/**
 * The whole world at three times the size, sharp enough to stand in for
 * every region's own map. It is far too big to paint in one go, so it is
 * painted in pieces, each with a strip of its neighbours around it so that
 * hills and shadows meet across the joins, and put together.
 *
 * No piece needs another, so they are painted several at once, by as
 * many threads as the machine has cores for (see piece.ts), each taking
 * the next piece not yet begun.
 *
 * WebP stops at 16383 pixels a side, so the big one is a JPEG, with a
 * WebP as large as that format goes beside it.
 */
async function saveHd() {
	const TIMES = 3;
	// Small enough that a thread for every core does not need much memory between them.
	const PIECE = 2048;
	const AROUND = 48;
	const width = WORLD.width * TIMES;
	const height = WORLD.height * TIMES;
	const ground = await fineGround();

	interface Piece {
		left: number;
		top: number;
		/** The corner of what is painted for it, which is the piece and the strip around it. */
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
			const window: Window = {
				x0: (px0 * W) / width,
				y0: (py0 * H) / height,
				x1: (px1 * W) / width,
				y1: (py1 * H) / height,
				width: px1 - px0,
				height: py1 - py0,
				riverLeast: 900,
				seed: SEED
			};
			pieces.push({ left, top, px0, py0, window });
		}
	}

	const world: World = { fields, ground, town, wild: flag('wild') };
	share(world);
	// Two fewer than the machine could run at once, which was measured to be the quickest:
	// this thread needs room too, to take the pieces in as they come.
	const threads = Math.max(1, Math.min(pieces.length, Number(value('threads')) || availableParallelism() - 2));
	log(`painting ${pieces.length} pieces on ${threads} threads`);
	const whole = new Uint8Array(width * height * 3);
	await new Promise<void>((done, failed) => {
		let begun = 0;
		let painted = 0;
		for (let t = 0; t < threads; t++) {
			const painter = new Worker(new URL('./piece.ts', import.meta.url), { workerData: world });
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
				if (++painted % 12 === 0 || painted === pieces.length) log(`${painted} pieces painted`);
				if (painted === pieces.length) done();
				next();
			});
			next();
		}
	});
	const raw = { raw: { width, height, channels: 3 as const }, limitInputPixels: false as const };
	// Not progressive: a server cutting this into tiles can then read it a strip
	// at a time, in about a twelfth of the memory.
	await sharp(whole, raw).jpeg({ quality: 92, chromaSubsampling: '4:4:4', progressive: false }).toFile(`${OUT}/Ploania.jpg`);
	log(`${OUT}/Ploania.jpg  ${width}x${height}`);
	mkdirSync(`${OUT}/smaller`, { recursive: true });
	await sharp(whole, raw).resize(16380, 12285).webp({ quality: 92, effort: 4 }).toFile(`${OUT}/smaller/Ploania.webp`);
	log(`${OUT}/smaller/Ploania.webp  16380x12285`);
}

if (flag('hd')) {
	await saveHd();
	process.exit(0);
}

if (!only || only.includes('world')) {
	const shrink = draft ? 4 : 1;
	await save('Ploania', {
		x0: 0,
		y0: 0,
		x1: W,
		y1: H,
		width: WORLD.width / shrink,
		height: WORLD.height / shrink,
		riverLeast: 3500,
		seed: SEED
	});
}

for (const region of regions) {
	if (only && !only.includes(region.name.toLowerCase())) continue;
	if (!only && draft) break;
	const [x0, y0, x1, y1] = region.box;
	// As many times closer as keeps the longer side near 6400 pixels: four at most.
	const across = (x1 - x0) * WORLD.width;
	const down = (y1 - y0) * WORLD.height;
	const closer = Math.min(4, 6400 / Math.max(across, down)) / (draft ? 3 : 1);
	// The ground is worked out again for this window, about two pixels to a cell.
	const win: [number, number, number, number] = [x0 * W, y0 * H, x1 * W, y1 * H];
	// Worked out from the worn land, and the volcanoes raised on it after, as they are on the world's.
	const ground = draft ? undefined : refine(survey, worn, win, closer > 2.8 ? 0.25 : 0.5, SEED);
	if (ground) {
		for (const crater of raised) raiseOn(ground.grid, ground.x0, ground.y0, ground.cell, crater, terrain.repose, SEED);
		log(`${region.name}: ground worked out at ${ground.grid.w}x${ground.grid.h}`);
	}
	await save(region.name, {
		ground,
		x0: x0 * W,
		y0: y0 * H,
		x1: x1 * W,
		y1: y1 * H,
		width: Math.round(across * closer),
		height: Math.round(down * closer),
		riverLeast: 900,
		seed: SEED,
		extra: region.name === 'Atlantis' ? sunkenCity((x0 + x1) / 2 * W, (y0 + y1) / 2 * H, 105) : undefined
	});
}
