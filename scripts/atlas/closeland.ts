// What the world's atlas has inside the box of one region: its coast, its
// ground, its streams, and where its town stands. A close-up is drawn on
// this, so that the place seen closer is the place the world map shows.
//
// Reading the world takes half a minute, and the land of a box does not
// change from one look to the next, so it is kept in maps/.cache and read
// from there until --fresh asks for it again.

import { existsSync, mkdirSync } from 'node:fs';
import { readStrokes } from './bridges.ts';
import { type Grid } from './fields.ts';
import { readHeat, settle, type Building, type Plot, type Route } from './settle.ts';
import { survey as readSurvey } from './survey.ts';
import { refine, type Patch, type River, type Terrain } from './terrain.ts';

const SOURCE = 'data/uploads/F12oYsSXEh-0Y5VsNj0fWnc.webp';
const CACHE = 'maps/.cache';
const HEAT = 'maps/heatmap/base-civilization-heatmap.jpg';
const SPANS = 'maps/heatmap/ploania-bridges-heatmap.jpg';
const W = 4096;
const H = 3072;
export const SEED = 290;

/** How far beyond the box the grids reach, in survey cells: what is blurred or measured near the edge needs it. */
const MARGIN = 40;

export interface Land {
	name: string;
	/** The box, in survey cells of the world. */
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	/** The corner of the grids below, in survey cells. They cover the box and a margin round it, a cell to a cell. */
	gx: number;
	gy: number;
	coast: Grid;
	sand: Grid;
	forest: Grid;
	lake: Grid;
	mountains: Grid;
	/** The world's town here: how built-up the ground is, and how far its fields reach. */
	clear: Grid;
	felt: Grid;
	/** The ground, worked out four times as fine as the world's. */
	ground: Patch;
	/** Streams that cross the box: x, y, water, three numbers a point. */
	rivers: number[][];
	/** Roads between settlements that cross the box: x, y a point. */
	roads: { points: number[]; path: boolean }[];
	/** What the world map drew here, to be seen again closer: its squares, its buildings and its laid-out plots. */
	squares: number[][];
	buildings: Building[];
	plots: Plot[];
}

const GRIDS = ['coast', 'sand', 'forest', 'lake', 'mountains', 'clear', 'felt'] as const;

/** A window of a grid of the world, copied out. */
function cut(g: Grid, x: number, y: number, w: number, h: number): Grid {
	const d = new Float32Array(w * h);
	for (let j = 0; j < h; j++) {
		const row = Math.min(g.h - 1, Math.max(0, y + j)) * g.w;
		for (let i = 0; i < w; i++) d[j * w + i] = g.d[row + Math.min(g.w - 1, Math.max(0, x + i))];
	}
	return { w, h, d };
}

async function terrainOf(): Promise<Terrain> {
	const read = async (name: string) => ({ w: W, h: H, d: new Float32Array(await Bun.file(`${CACHE}/${name}`).arrayBuffer()) });
	const all = new Float32Array(await Bun.file(`${CACHE}/rivers.bin`).arrayBuffer());
	const rivers: River[] = [];
	for (let at = 0; at < all.length; ) {
		const count = all[at++];
		rivers.push({ points: all.slice(at, at + count * 3) });
		at += count * 3;
	}
	const { repose, craters } = await Bun.file(`${CACHE}/terrain.json`).json();
	return { w: W, h: H, height: await read('heights.bin'), lift: await read('lift.bin'), flow: await read('flow.bin'), repose, craters, rivers };
}

/**
 * The land of a box of the world, given in fractions of the world as a
 * region's outline is. Read from what was kept, unless there is nothing
 * kept or `fresh` is set.
 */
export async function readLand(name: string, box: [number, number, number, number], fresh: boolean, log: (line: string) => void): Promise<Land> {
	const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
	const meta = `${CACHE}/closeup-${slug}.json`;
	const bins = `${CACHE}/closeup-${slug}.bin`;
	const x0 = box[0] * W;
	const y0 = box[1] * H;
	const x1 = box[2] * W;
	const y1 = box[3] * H;

	if (!fresh && existsSync(meta) && existsSync(bins)) {
		const kept = await Bun.file(meta).json();
		if (kept.box.join() === box.join()) {
			const all = new Float32Array(await Bun.file(bins).arrayBuffer());
			let at = 0;
			const take = (w: number, h: number): Grid => {
				const d = all.slice(at, at + w * h);
				at += w * h;
				return { w, h, d };
			};
			const land = { ...kept.land } as Land;
			for (const key of GRIDS) land[key] = take(kept.w, kept.h);
			land.ground = { ...kept.ground, grid: take(kept.ground.w, kept.ground.h) };
			log(`${name}: land reused`);
			return land;
		}
	}

	if (!existsSync(`${CACHE}/heights.bin`)) throw new Error('The terrain has not been built yet: run scripts/atlas/ploania.ts once first.');
	const survey = await readSurvey(SOURCE, W, H);
	log('surveyed the old map');
	const terrain = await terrainOf();
	const { stops, roads }: { stops: Record<string, [number, number]>; roads: { name: string; stops: string[] }[] } = await Bun.file(
		new URL('./roads.json', import.meta.url)
	).json();
	const routes: Route[] = roads.map((road) => ({
		name: road.name,
		stops: road.stops.map((stop) => ({ name: stop, x: stops[stop][0] * W, y: stops[stop][1] * H }))
	}));
	// The same town the world map was painted with: the same heatmaps, the same roads.
	const town = settle(survey, terrain, await readHeat(HEAT, W, H), SEED, log, await readStrokes(SPANS, W, H), routes);

	const gx = Math.floor(x0) - MARGIN;
	const gy = Math.floor(y0) - MARGIN;
	const w = Math.ceil(x1) + MARGIN - gx;
	const h = Math.ceil(y1) + MARGIN - gy;
	const inBox = (x: number, y: number, by = 6) => x > x0 - by && x < x1 + by && y > y0 - by && y < y1 + by;
	const ground = refine(survey, terrain, [x0, y0, x1, y1], 0.25, SEED);

	const land: Land = {
		name,
		x0,
		y0,
		x1,
		y1,
		gx,
		gy,
		coast: cut(survey.coast, gx, gy, w, h),
		sand: cut(survey.sand, gx, gy, w, h),
		forest: cut(survey.forest, gx, gy, w, h),
		lake: cut(survey.lake, gx, gy, w, h),
		mountains: cut(survey.mountains, gx, gy, w, h),
		clear: cut(town.clear, gx, gy, w, h),
		felt: cut(town.felt, gx, gy, w, h),
		ground,
		rivers: [],
		roads: [],
		squares: town.squares.filter(([x, y]) => inBox(x, y)).map((square) => [...square]),
		buildings: town.buildings.filter((b) => inBox(b.x, b.y)),
		plots: town.plots.filter((p) => inBox(p.x, p.y))
	};
	for (const river of terrain.rivers) {
		const p = river.points;
		let crosses = false;
		for (let k = 0; k < p.length; k += 3) if (inBox(p[k], p[k + 1], MARGIN)) crosses = true;
		if (crosses) land.rivers.push(Array.from(p));
	}
	for (const road of town.roads) {
		const p = road.points;
		let crosses = false;
		for (let k = 0; k < p.length; k += 2) if (inBox(p[k], p[k + 1], MARGIN)) crosses = true;
		if (crosses) land.roads.push({ points: Array.from(p), path: !!road.path });
	}

	mkdirSync(CACHE, { recursive: true });
	const total = GRIDS.length * w * h + ground.grid.d.length;
	const all = new Float32Array(total);
	let at = 0;
	for (const key of GRIDS) {
		all.set(land[key].d, at);
		at += w * h;
	}
	all.set(ground.grid.d, at);
	await Bun.write(bins, all);
	const plain: Record<string, unknown> = { ...land };
	for (const key of GRIDS) delete plain[key];
	delete plain.ground;
	await Bun.write(
		meta,
		JSON.stringify({ box, w, h, ground: { x0: ground.x0, y0: ground.y0, cell: ground.cell, w: ground.grid.w, h: ground.grid.h }, land: plain })
	);
	log(`${name}: land read from the world, ${land.buildings.length} of its buildings, ${land.roads.length} roads, ${land.rivers.length} streams`);
	return land;
}
