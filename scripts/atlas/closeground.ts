// The ground of a close-up: the land the world's atlas has in a region's
// box, measured in feet and worked out fine enough to walk on. The coast is
// the world's coast and the hills are the world's hills. What is added is
// what the world map had no room for: the dunes behind a beach, the brooks
// of the small valleys, bars of sand under shallow water, reefs.
//
// Then the painter: the sea, the shore, grass, sand and fields, lit as the
// world's map is. What people built is drawn over this by the other files.

import { blur, cells, clamp, fbm, noise, patchwork, sample, sampleLinear, smoothstep, type Grid } from './fields.ts';
import { SEED, type Land } from './closeland.ts';
import { hash, line, tint, type Sheet } from './closedraw.ts';

/** How many feet stand for one of the world's units of height: its mountains are about one unit high. */
const RISE = 8000;
/** The ground is worked out every this many feet. */
export const CELL = 8;
/** And this far beyond the box, so that what is measured at its edge has ground to measure. */
const MARGIN = 480;

export interface Brook {
	/** x, y in feet, source first. */
	points: number[];
	/** Half its width at each point, in feet. */
	half: number[];
	/** One of the world's streams, not one found here. */
	main: boolean;
}

export interface Ground {
	land: Land;
	/** The box in feet, and how many feet a survey cell of the world is. */
	wide: number;
	tall: number;
	ft: number;
	/** The grids below: their corner in feet (it is negative: they start outside the box), and their size in cells. */
	gx: number;
	gy: number;
	gw: number;
	gh: number;
	/** Feet to the waterline, positive on land. */
	shore: Grid;
	/** The same before anything was dug out of the shore: where the beach is. */
	beach: Grid;
	/** How sheltered the water is, 0..1: a harbour's is still, and dredged. */
	calm: Grid;
	/** Feet above the sea. */
	elev: Grid;
	/** How the light falls on the ground: 1 on the flat, more on a slope turned to it. */
	lit: Grid;
	/** How steep the ground is: feet up for a foot along. */
	steep: Grid;
	/** How sandy the sea floor near a spot is: paler water. In the land's own grid. */
	lagoon: Grid;
	brooks: Brook[];
	/** Where running water is, with a bank to spare: nothing is built there. */
	wet: Uint8Array;
	/** Every bit of open ground is under the plough: no pasture, and nothing left wild. */
	tilled?: boolean;
}

// The sea, shallow to deep, as the world's map has it: how far from the shore in survey cells, and the colour there.
const SEA: [number, number, number, number][] = [
	[0, 150, 204, 200],
	[2.5, 112, 182, 192],
	[8, 82, 154, 180],
	[24, 60, 128, 164],
	[70, 46, 108, 150],
	[160, 37, 88, 132]
];

// What grows in a field, as the world's map has it: green crops, ripe ones, stubble, ploughed earth, fallow.
const CROPS: [number, number, number][] = [
	[128, 172, 82],
	[108, 152, 74],
	[146, 180, 92],
	[208, 192, 112],
	[222, 208, 142],
	[190, 172, 104],
	[152, 120, 86],
	[150, 162, 98]
];

/** A heap of numbers that gives back the least first. */
class Heap {
	private keys: number[] = [];
	private vals: number[] = [];
	get size() {
		return this.keys.length;
	}
	push(key: number, val: number) {
		const { keys, vals } = this;
		let i = keys.length;
		keys.push(key);
		vals.push(val);
		while (i > 0) {
			const up = (i - 1) >> 1;
			if (keys[up] <= key) break;
			keys[i] = keys[up];
			vals[i] = vals[up];
			i = up;
		}
		keys[i] = key;
		vals[i] = val;
	}
	pop(): number {
		const { keys, vals } = this;
		const top = vals[0];
		const key = keys.pop()!;
		const val = vals.pop()!;
		const n = keys.length;
		if (n > 0) {
			let i = 0;
			for (;;) {
				let kid = i * 2 + 1;
				if (kid >= n) break;
				if (kid + 1 < n && keys[kid + 1] < keys[kid]) kid++;
				if (keys[kid] >= key) break;
				keys[i] = keys[kid];
				vals[i] = vals[kid];
				i = kid;
			}
			keys[i] = key;
			vals[i] = val;
		}
		return top;
	}
}

/** The coast as the world's map draws it, in feet: the same bays and points, and then smaller ones. */
function coastOf(land: Land, ft: number, x: number, y: number): number {
	const u = land.x0 + x / ft;
	const v = land.y0 + y / ft;
	let d = sample(land.coast, u - land.gx, v - land.gy);
	if (d > -8 && d < 8) {
		// These three are the world map's own.
		d += 1.1 * fbm(u / 9, v / 9, SEED + 40, 3);
		d += 0.3 * noise(u / 2.4, v / 2.4, SEED + 43) + 0.143 * noise(u / 1.143, v / 1.143, SEED + 44) + 0.068 * noise(u / 0.544, v / 0.544, SEED + 45);
		// And these are too small for it.
		d += 0.03 * noise(u / 0.24, v / 0.24, SEED + 46) + 0.014 * noise(u / 0.1, v / 0.1, SEED + 47);
	}
	return d * ft;
}

/** What has been dug out of the shore and what shelters it: each a shape, its corners x, y in fractions of the map. */
export interface Dug {
	/** Dug out: water where there was land. */
	basins?: [number, number][][];
	/** Water that lies in the lee of something: still. */
	lee?: [number, number][][];
}

/** Feet from a spot to the edge of a shape: less than none inside it. */
function edgeOf(shape: number[], x: number, y: number): number {
	let least = Infinity;
	let inside = false;
	const n = shape.length / 2;
	for (let k = 0, j = n - 1; k < n; j = k++) {
		const ax = shape[j * 2];
		const ay = shape[j * 2 + 1];
		const bx = shape[k * 2];
		const by = shape[k * 2 + 1];
		const dx = bx - ax;
		const dy = by - ay;
		const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-6));
		least = Math.min(least, Math.hypot(x - ax - dx * t, y - ay - dy * t));
		if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * dx) inside = !inside;
	}
	return inside ? -least : least;
}

/**
 * The sand of a sandy shore reaches down to the water. The world's map has
 * it thin there, where its beach is a line; this is what to add to it.
 */
function shoreSand(lagoon: Grid, land: Land, u: number, v: number, s: number, tilled = false): number {
	// Where all the open ground is tilled no turf is left between the beach and the dunes: it is sand to the water.
	if (tilled) return s > 900 ? 0 : 1.5 * smoothstep(900, 520, s) * smoothstep(0.06, 0.26, sampleLinear(lagoon, u - land.gx, v - land.gy));
	if (s > 640) return 0;
	return 0.36 * smoothstep(640, 240, s) * smoothstep(0.06, 0.26, sampleLinear(lagoon, u - land.gx, v - land.gy));
}

export function buildGround(land: Land, miles: number, log: (line: string) => void, dug: Dug = {}, tilled = false): Ground {
	const wide = miles * 5280;
	const ft = wide / (land.x1 - land.x0);
	const tall = (land.y1 - land.y0) * ft;
	const gx = -MARGIN;
	const gy = -MARGIN;
	const gw = Math.ceil((wide + 2 * MARGIN) / CELL);
	const gh = Math.ceil((tall + 2 * MARGIN) / CELL);
	const n = gw * gh;
	const shore: Grid = { w: gw, h: gh, d: new Float32Array(n) };
	const beach: Grid = { w: gw, h: gh, d: new Float32Array(n) };
	const still: Grid = { w: gw, h: gh, d: new Float32Array(n) };
	const elev: Grid = { w: gw, h: gh, d: new Float32Array(n) };
	const inFeet = (shapes: [number, number][][] = []) =>
		shapes.map((shape) => {
			const pts = shape.flatMap(([fx, fy]) => [fx * wide, fy * tall]);
			let x0 = Infinity;
			let y0 = Infinity;
			let x1 = -Infinity;
			let y1 = -Infinity;
			for (let k = 0; k < pts.length; k += 2) {
				x0 = Math.min(x0, pts[k]);
				x1 = Math.max(x1, pts[k]);
				y0 = Math.min(y0, pts[k + 1]);
				y1 = Math.max(y1, pts[k + 1]);
			}
			return { pts, x0: x0 - 700, y0: y0 - 700, x1: x1 + 700, y1: y1 + 700 };
		});
	const basins = inFeet(dug.basins);
	const lee = inFeet(dug.lee);
	const lagoon = blur(land.sand, 26);
	// The world's ground has every gully the rain cut in it. Seen this close they would be ravines, so they are softened.
	const patch = { ...land.ground, grid: blur(land.ground.grid, 3) };

	for (let j = 0; j < gh; j++) {
		const y = gy + (j + 0.5) * CELL;
		for (let i = 0; i < gw; i++) {
			const x = gx + (i + 0.5) * CELL;
			const at = j * gw + i;
			let s = coastOf(land, ft, x, y);
			beach.d[at] = s;
			// A harbour dug out of the shore: its water is the sea's, come further in.
			for (const basin of basins) {
				if (x < basin.x0 || y < basin.y0 || x > basin.x1 || y > basin.y1) continue;
				const edge = edgeOf(basin.pts, x, y);
				if (edge < 0) still.d[at] = 1;
				if (edge < s) s = edge;
			}
			for (const shape of lee) {
				if (x < shape.x0 || y < shape.y0 || x > shape.x1 || y > shape.y1) continue;
				if (edgeOf(shape.pts, x, y) < 0) still.d[at] = 1;
			}
			shore.d[at] = s;
			if (s <= 0) continue;
			const u = land.x0 + x / ft;
			const v = land.y0 + y / ft;
			let e = Math.max(0, sample(patch.grid, (u - patch.x0) / patch.cell, (v - patch.y0) / patch.cell)) * RISE;
			// Where the land comes up off the shore it comes up a little faster: the bank an old shoreline leaves.
			const bench = smoothstep(18, 42, e);
			e += 0.7 * (18 + 24 * bench - e) * smoothstep(12, 18, e) * (1 - smoothstep(42, 54, e));
			// Down to the sea at the water's edge, up a shelving beach.
			const up = smoothstep(0, 420, s);
			e = e * up + Math.min(s, 500) * 0.013;
			// Dunes on the sand behind the beach.
			const sandy = smoothstep(0.34, 0.52, sampleLinear(land.sand, u - land.gx, v - land.gy) + shoreSand(lagoon, land, u, v, beach.d[at], tilled));
			if (sandy > 0) {
				const back = smoothstep(190, 380, beach.d[at]) * sandy;
				const ridge = 1 - Math.abs(fbm(x / 210, y / 210, SEED + 201, 3));
				e += back * (7 * ridge * ridge * (0.5 + 0.5 * fbm(x / 600, y / 600, SEED + 202, 2)) + 1.6 * fbm(x / 46, y / 46, SEED + 203, 2));
			}
			// The swells and hollows too small for the world's map.
			e += (1.5 * fbm(x / 170, y / 170, SEED + 204, 3) + 0.5 * noise(x / 38, y / 38, SEED + 205)) * up;
			elev.d[at] = Math.max(0.05, e);
		}
	}
	log(`ground worked out every ${CELL} feet: ${gw}x${gh}`);

	const g: Ground = {
		land,
		wide,
		tall,
		ft,
		gx,
		gy,
		gw,
		gh,
		shore,
		beach,
		calm: blur(still, 7),
		elev,
		lit: { w: gw, h: gh, d: new Float32Array(n) },
		steep: { w: gw, h: gh, d: new Float32Array(n) },
		lagoon,
		brooks: [],
		wet: new Uint8Array(n),
		tilled
	};
	findBrooks(g, log);
	light(g);
	return g;
}

/** Works out how the light falls on every cell of the ground, and how steep it is. */
function light(g: Ground) {
	const { gw, gh, elev } = g;
	// How much the ground is stood on end before it is lit: it is nearly flat, and should not look it.
	const TILT = 2.2;
	const LX = -0.56;
	const LY = -0.6;
	const LZ = 0.57;
	for (let j = 0; j < gh; j++) {
		for (let i = 0; i < gw; i++) {
			const at = j * gw + i;
			const l = elev.d[j * gw + Math.max(0, i - 1)];
			const r = elev.d[j * gw + Math.min(gw - 1, i + 1)];
			const u = elev.d[Math.max(0, j - 1) * gw + i];
			const d = elev.d[Math.min(gh - 1, j + 1) * gw + i];
			const sx = (r - l) / (2 * CELL);
			const sy = (d - u) / (2 * CELL);
			g.steep.d[at] = Math.hypot(sx, sy);
			const nx = -sx * TILT;
			const ny = -sy * TILT;
			g.lit.d[at] = (nx * LX + ny * LY + LZ) / Math.sqrt(nx * nx + ny * ny + 1) / LZ;
		}
	}
}

/**
 * Finds where water runs on the ground: every hollow is filled to its brim,
 * each spot then drains to its lowest neighbour, and where enough ground
 * drains through one place there is a brook. The world's own streams are
 * cut into the ground first, so that the water finds them.
 */
function findBrooks(g: Ground, log: (line: string) => void) {
	const { land, ft } = g;
	const STEP = 3;
	const cell = CELL * STEP;
	const w = Math.floor(g.gw / STEP);
	const h = Math.floor(g.gh / STEP);
	const n = w * h;
	// The ground smoothed: a brook follows the valley, not every bump in it.
	const coarse: Grid = { w, h, d: new Float32Array(n) };
	const sea = new Uint8Array(n);
	for (let j = 0; j < h; j++) {
		for (let i = 0; i < w; i++) {
			let sum = 0;
			let dry = 0;
			for (let b = 0; b < STEP; b++) {
				for (let a = 0; a < STEP; a++) {
					const at = (j * STEP + b) * g.gw + i * STEP + a;
					sum += g.elev.d[at];
					if (g.shore.d[at] > 0) dry++;
				}
			}
			coarse.d[j * w + i] = sum / (STEP * STEP);
			if (dry < (STEP * STEP) / 2) sea[j * w + i] = 1;
		}
	}
	const smooth = blur(coarse, 2.2).d;
	// A valley floor is never quite level: without this the water would cross a flat in a straight line.
	for (let c = 0; c < n; c++) {
		const x = g.gx + ((c % w) + 0.5) * cell;
		const y = g.gy + (((c / w) | 0) + 0.5) * cell;
		smooth[c] += 0.9 * fbm(x / 260, y / 260, SEED + 209, 3);
	}
	const toCell = (x: number, y: number): [number, number] => [(x - g.gx) / cell, (y - g.gy) / cell];

	// The world's streams, in feet, a little more winding than the world's map had room to draw them.
	const mains: Brook[] = [];
	for (const river of land.rivers) {
		const pts: number[] = [];
		const half: number[] = [];
		for (let k = 0; k < river.length; k += 3) {
			const x = (river[k] - land.x0) * ft;
			const y = (river[k + 1] - land.y0) * ft;
			if (x < g.gx || y < g.gy || x > g.gx + g.gw * CELL || y > g.gy + g.gh * CELL) continue;
			pts.push(x, y);
			half.push(clamp(5 + 5 * Math.pow(river[k + 2] / 1000, 0.6), 6, 15));
		}
		if (pts.length >= 4) mains.push({ points: pts, half, main: true });
	}
	for (const brook of mains) {
		brook.points = meander(brook.points, 60, 26, SEED + 210);
		const m = brook.points.length / 2;
		const was = brook.half;
		brook.half = Array.from({ length: m }, (_, k) => was[Math.min(was.length - 1, Math.floor((k / m) * was.length))]);
		for (let k = 0; k < m; k++) {
			const [ci, cj] = toCell(brook.points[k * 2], brook.points[k * 2 + 1]);
			for (let b = Math.floor(cj) - 2; b <= Math.floor(cj) + 2; b++) {
				for (let a = Math.floor(ci) - 2; a <= Math.floor(ci) + 2; a++) {
					if (a < 0 || b < 0 || a >= w || b >= h) continue;
					const near = Math.hypot(a + 0.5 - ci, b + 0.5 - cj);
					if (near < 2.2) smooth[b * w + a] -= 5 * (1 - near / 2.2);
				}
			}
		}
	}

	// Fill the hollows, from the sea inwards.
	const filled = new Float32Array(n).fill(Infinity);
	const heap = new Heap();
	for (let at = 0; at < n; at++) {
		const i = at % w;
		const j = (at / w) | 0;
		if (sea[at] || i === 0 || j === 0 || i === w - 1 || j === h - 1) {
			filled[at] = sea[at] ? -1 : smooth[at];
			heap.push(filled[at], at);
		}
	}
	const order: number[] = [];
	const done = new Uint8Array(n);
	while (heap.size) {
		const at = heap.pop();
		if (done[at]) continue;
		done[at] = 1;
		order.push(at);
		const i = at % w;
		const j = (at / w) | 0;
		for (let b = -1; b <= 1; b++) {
			for (let a = -1; a <= 1; a++) {
				if ((!a && !b) || i + a < 0 || j + b < 0 || i + a >= w || j + b >= h) continue;
				const to = at + b * w + a;
				if (filled[to] !== Infinity) continue;
				filled[to] = Math.max(smooth[to], filled[at] + 0.002);
				heap.push(filled[to], to);
			}
		}
	}
	// Each cell drains to its lowest neighbour, and passes on all that drains to it: the highest cells first.
	const to = new Int32Array(n).fill(-1);
	const water = new Float32Array(n).fill(1);
	for (let at = 0; at < n; at++) {
		if (sea[at]) continue;
		const i = at % w;
		const j = (at / w) | 0;
		let best = 0;
		for (let b = -1; b <= 1; b++) {
			for (let a = -1; a <= 1; a++) {
				if ((!a && !b) || i + a < 0 || j + b < 0 || i + a >= w || j + b >= h) continue;
				const fall = (filled[at] - filled[at + b * w + a]) / Math.hypot(a, b);
				if (fall > best) {
					best = fall;
					to[at] = at + b * w + a;
				}
			}
		}
	}
	for (let k = order.length - 1; k >= 0; k--) {
		const at = order[k];
		if (to[at] >= 0 && !sea[at]) water[to[at]] += water[at];
	}

	// A brook begins where this many acres drain through one spot.
	const LEAST = (60 * 43560) / (cell * cell);
	const taken = new Uint8Array(n);
	const nearMain = (x: number, y: number) => {
		for (const brook of mains) {
			for (let k = 0; k < brook.points.length; k += 2) if (Math.hypot(brook.points[k] - x, brook.points[k + 1] - y) < 170) return true;
		}
		return false;
	};
	const heads: number[] = [];
	for (let at = 0; at < n; at++) {
		if (sea[at] || water[at] < LEAST) continue;
		const i = at % w;
		const j = (at / w) | 0;
		let fed = false;
		for (let b = -1; b <= 1; b++) {
			for (let a = -1; a <= 1; a++) {
				if ((!a && !b) || i + a < 0 || j + b < 0 || i + a >= w || j + b >= h) continue;
				const from = at + b * w + a;
				if (to[from] === at && water[from] >= LEAST) fed = true;
			}
		}
		if (!fed) heads.push(at);
	}
	heads.sort((a, b) => water[b] - water[a]);
	const found: Brook[] = [];
	for (const head of heads) {
		const pts: number[] = [];
		const half: number[] = [];
		let at = head;
		let guard = 0;
		while (at >= 0 && !sea[at] && guard++ < 4000) {
			const x = g.gx + ((at % w) + 0.5) * cell;
			const y = g.gy + (((at / w) | 0) + 0.5) * cell;
			if (nearMain(x, y)) {
				// It has reached one of the world's streams, which is drawn on its own: stop at its bank.
				pts.push(x, y);
				half.push(2.5);
				break;
			}
			pts.push(x, y);
			half.push(clamp(1.6 + 1.5 * Math.pow(water[at] / LEAST, 0.45), 2, 6.5));
			if (taken[at]) break;
			taken[at] = 1;
			at = to[at];
		}
		if (at >= 0 && sea[at]) {
			pts.push(g.gx + ((at % w) + 0.5) * cell, g.gy + (((at / w) | 0) + 0.5) * cell);
			half.push(half[half.length - 1] ?? 3);
		}
		if (pts.length < 14) continue;
		const bent = meander(smoothLine(pts, 3), 26, 9, SEED + 211 + found.length);
		const m = bent.length / 2;
		found.push({ points: bent, half: Array.from({ length: m }, (_, k) => half[Math.min(half.length - 1, Math.floor((k / m) * half.length))]), main: false });
	}
	g.brooks = [...mains, ...found];

	// Where the water is, on the fine grid, with a bank each side.
	for (const brook of g.brooks) {
		for (let k = 0; k + 3 < brook.points.length; k += 2) {
			const ax = brook.points[k];
			const ay = brook.points[k + 1];
			const bx = brook.points[k + 2];
			const by = brook.points[k + 3];
			const reach = brook.half[k / 2] + 9;
			const len = Math.hypot(bx - ax, by - ay);
			for (let t = 0; t <= len; t += CELL / 2) {
				const x = ax + ((bx - ax) * t) / (len || 1);
				const y = ay + ((by - ay) * t) / (len || 1);
				const r = Math.ceil(reach / CELL);
				const ci = Math.floor((x - g.gx) / CELL);
				const cj = Math.floor((y - g.gy) / CELL);
				for (let b = cj - r; b <= cj + r; b++) {
					for (let a = ci - r; a <= ci + r; a++) {
						if (a < 0 || b < 0 || a >= g.gw || b >= g.gh) continue;
						if (Math.hypot((a + 0.5) * CELL + g.gx - x, (b + 0.5) * CELL + g.gy - y) <= reach) g.wet[b * g.gw + a] = 1;
					}
				}
			}
		}
	}
	log(`${mains.length} of the world's streams and ${found.length} brooks`);
}

/** Rounds the corners of a line of points. */
function smoothLine(pts: number[], passes: number): number[] {
	let cur = pts;
	for (let p = 0; p < passes; p++) {
		const n = cur.length / 2;
		const next = [cur[0], cur[1]];
		for (let k = 1; k < n - 1; k++) {
			next.push((cur[k * 2 - 2] + 2 * cur[k * 2] + cur[k * 2 + 2]) / 4, (cur[k * 2 - 1] + 2 * cur[k * 2 + 1] + cur[k * 2 + 3]) / 4);
		}
		next.push(cur[n * 2 - 2], cur[n * 2 - 1]);
		cur = next;
	}
	return cur;
}

/** A line given a point every few feet, pushed from side to side as running water wanders: `swing` feet, a bend every `wave` or so. */
function meander(pts: number[], wave: number, swing: number, seed: number): number[] {
	const out: number[] = [];
	let far = 0;
	const total = (() => {
		let sum = 0;
		for (let k = 0; k + 3 < pts.length; k += 2) sum += Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]);
		return sum;
	})();
	for (let k = 0; k + 3 < pts.length; k += 2) {
		const ax = pts[k];
		const ay = pts[k + 1];
		const bx = pts[k + 2];
		const by = pts[k + 3];
		const len = Math.hypot(bx - ax, by - ay) || 1e-6;
		const steps = Math.max(1, Math.round(len / 7));
		for (let s = 0; s < steps; s++) {
			const t = s / steps;
			const at = far + len * t;
			// Tied down at its ends, so it still begins and ends where it did.
			const free = Math.min(1, at / 80, (total - at) / 80);
			const off = swing * free * (fbm(at / wave, seed * 0.37, seed, 2) + 0.4 * noise(at / (wave * 0.31), 7.7, seed + 1));
			out.push(ax + (bx - ax) * t + (-(by - ay) / len) * off, ay + (by - ay) * t + ((bx - ax) / len) * off);
		}
		far += len;
	}
	out.push(pts[pts.length - 2], pts[pts.length - 1]);
	return smoothLine(out, 2);
}

// ------------------------------------------------------------------ reading

const read = (g: Ground, grid: Grid, x: number, y: number) => sampleLinear(grid, (x - g.gx) / CELL, (y - g.gy) / CELL);

/** Feet to the waterline at a spot: positive on land. */
export const shoreAt = (g: Ground, x: number, y: number) => read(g, g.shore, x, y);
/** The same, of the shore as it was before anything was dug out of it. */
export const beachAt = (g: Ground, x: number, y: number) => read(g, g.beach, x, y);
export const elevAt = (g: Ground, x: number, y: number) => read(g, g.elev, x, y);
export const steepAt = (g: Ground, x: number, y: number) => read(g, g.steep, x, y);

/** Whether running water is at a spot, or its bank. */
export function wetAt(g: Ground, x: number, y: number): boolean {
	const i = Math.floor((x - g.gx) / CELL);
	const j = Math.floor((y - g.gy) / CELL);
	return i >= 0 && j >= 0 && i < g.gw && j < g.gh && g.wet[j * g.gw + i] === 1;
}

/** How sandy the ground at a spot is, 0..1, as the world's map has it. */
export function sandAt(g: Ground, x: number, y: number): number {
	const { land, ft } = g;
	const u = land.x0 + x / ft;
	const v = land.y0 + y / ft;
	return smoothstep(0.3, 0.6, sampleLinear(land.sand, u - land.gx, v - land.gy) + 0.1 * fbm(u / 7, v / 7, SEED + 101, 3) + shoreSand(g.lagoon, land, u, v, read(g, g.beach, x, y), g.tilled));
}

/** How built-up the world's map has a spot, 0..1. */
export function builtAt(g: Ground, x: number, y: number): number {
	const { land, ft } = g;
	return clamp(sampleLinear(land.clear, land.x0 + x / ft - land.gx, land.y0 + y / ft - land.gy));
}

export interface Field {
	/** How much of a field there is at the spot: none where the ground is left wild. */
	sown: number;
	/** What grows in it: an index into the crops. */
	crop: number;
	/** A number of the field's own, 0..1. */
	own: number;
	/** How far across the field the spot is, in feet, the way its furrows are counted. */
	across: number;
	/** Feet to the hedge round the field, roughly. */
	hedge: number;
}

/**
 * The field at a spot. The fields are the world map's own: the same
 * parishes, each lying its own way, cut into the same long fields.
 */
export function fieldAt(g: Ground, x: number, y: number, out: Field, plot: Float32Array): void {
	const { land, ft } = g;
	const u = land.x0 + x / ft;
	const v = land.y0 + y / ft;
	out.sown = 0;
	let near = 1;
	if (!g.tilled) {
		const felt = sampleLinear(land.felt, u - land.gx, v - land.gy);
		if (felt <= 0.003) return;
		near = smoothstep(0.012, 0.13, felt * (1 + 0.6 * fbm(u / 45, v / 45, SEED + 120, 3)));
		if (near <= 0) return;
	}
	patchwork(u / 34, v / 34, SEED + 121, plot);
	const parish = plot[0];
	const bound = plot[1] * 34 * ft;
	const turn = parish * Math.PI;
	const along = u * Math.cos(turn) + v * Math.sin(turn);
	const across = -u * Math.sin(turn) + v * Math.cos(turn);
	patchwork(along / 7, across / 3.2, SEED + 122 + Math.floor(parish * 997), plot);
	if (!g.tilled && (plot[0] * 173.3) % 1 >= near * 0.94) return;
	out.sown = 1;
	out.own = plot[0];
	out.crop = Math.floor(plot[0] * 7.999);
	// Where all of it is tilled, what would have been pasture is sown like the rest.
	if (g.tilled && out.crop === 7) out.crop = Math.floor(((plot[0] * 7.999) % 1) * 6.999);
	out.across = across * ft;
	out.hedge = Math.min(plot[1] * 4.6 * ft, bound * 0.5);
}

// ----------------------------------------------------------------- painting

export interface GroundLook {
	/** How trodden the ground at a spot is, 0..1: bare earth among houses. */
	trod: (x: number, y: number) => number;
	/** How sooty: the ground round the works. */
	soot: (x: number, y: number) => number;
	/** How far inside a town: no field is sown there. */
	town: (x: number, y: number) => number;
}

/** Paints the sea and the bare land of a sheet. */
export function paintGround(g: Ground, sh: Sheet, look: GroundLook) {
	const { land, ft } = g;
	const { width, height, k } = sh;
	const fine = 1 / k;
	const plot = new Float32Array(2);
	const field: Field = { sown: 0, crop: 0, own: 0, across: 0, hedge: 0 };
	const south = (land.y0 + land.y1) / 2 / 3072;
	const cold = smoothstep(0.42, 0.05, south);
	const hot = smoothstep(0.62, 0.92, south);
	// Things too small to show at this size are left out, not drawn as a blur.
	const close = smoothstep(4.5, 2.2, fine);
	const rgb = sh.rgb;

	for (let py = 0; py < height; py++) {
		const y = sh.y0 + (py + 0.5) / k;
		const v = land.y0 + y / ft;
		for (let px = 0; px < width; px++) {
			const x = sh.x0 + (px + 0.5) / k;
			const u = land.x0 + x / ft;
			const i = (py * width + px) * 3;
			const gi = (x - g.gx) / CELL;
			const gj = (y - g.gy) / CELL;
			let s = sample(g.shore, gi, gj);
			if (s > -40 && s < 40) s += 2.2 * noise(x / 17, y / 17, SEED + 220) + 1.1 * noise(x / 7, y / 7, SEED + 221);
			let r: number;
			let gr: number;
			let b: number;

			if (s <= 0) {
				// ------------------------------------------------------- the sea
				const d = -s;
				const calm = sampleLinear(g.calm, gi, gj);
				let depth = d / ft;
				depth *= 1 + 0.4 * fbm(u / 150, v / 150, SEED + 91, 3);
				// A harbour is dredged: deeper than the shore it was dug from.
				depth += 7 * calm * (0.8 + 0.4 * fbm(x / 260, y / 260, SEED + 94, 2));
				let n = 1;
				while (n < SEA.length - 1 && SEA[n][0] < depth) n++;
				const lo = SEA[n - 1];
				const hi = SEA[n];
				const t = clamp((depth - lo[0]) / (hi[0] - lo[0]));
				r = lo[1] + (hi[1] - lo[1]) * t;
				gr = lo[2] + (hi[2] - lo[2]) * t;
				b = lo[3] + (hi[3] - lo[3]) * t;
				const pale = clamp(sampleLinear(g.lagoon, u - land.gx, v - land.gy) * 2.2) * smoothstep(120, 4, depth);
				r += pale * 34 + hot * 4 - cold * 2;
				gr += pale * 30 + hot * 8 - cold * 6;
				b += pale * 8 - cold * 4;
				// The swell the world's map has, and the smaller waves it has not.
				const swell = fbm(u / 40, v / 28, SEED + 92, 4) * 5 + noise(u / 3.1, v / 2.2, SEED + 93) * 2.2;
				const chop = (fbm(x / 34, y / 21, SEED + 222, 3) * 3.2 + close * noise(x / 6.5, y / 3.8, SEED + 223) * 2.6) * (1 - 0.6 * calm);
				r += swell + chop;
				gr += swell + chop;
				b += (swell + chop) * 0.8;

				// The floor of the shallows shows through: bars of sand, and darker troughs between them.
				const floor = d * 0.02 * (1 + 0.55 * fbm(x / 240, y / 240, SEED + 224, 3));
				const bar = fbm(x / 150 + 0.004 * d, y / 150, SEED + 225, 3);
				const deep = Math.max(0, floor + 2.2 * bar);
				const seen = Math.exp(-deep / 3.4) * smoothstep(900, 60, d) * (1 - calm);
				if (seen > 0.01) {
					const ripple = close * 5 * noise(x / 9 + y / 31, y / 5.5, SEED + 226);
					r += (206 + ripple - r) * seen * 0.5;
					gr += (204 + ripple - gr) * seen * 0.42;
					b += (160 + ripple - b) * seen * 0.3;
				}
				// Reefs, on the stretches of coast that are rock: dark under the water, breaking it where they come up.
				const rocky = smoothstep(0.12, 0.42, fbm(x / 1500, y / 1500, SEED + 227, 2)) * smoothstep(620, 40, d) * (1 - smoothstep(0.02, 0.3, calm));
				if (rocky > 0.01) {
					const reef = fbm(x / 70, y / 70, SEED + 228, 4) + 0.5 * rocky - 0.52;
					if (reef > 0) {
						const up = smoothstep(0, 0.16, reef);
						const stone = 8 * noise(x / 5, y / 5, SEED + 229);
						r += (96 + stone - r) * up * 0.6;
						gr += (104 + stone - gr) * up * 0.55;
						b += (98 + stone - b) * up * 0.5;
						// Foam round the heads that reach the air.
						const head = smoothstep(0.2, 0.26, reef);
						const foam = smoothstep(0.13, 0.2, reef) * (1 - head);
						r += (246 - r) * foam * 0.7 + (118 + stone * 2 - r) * head;
						gr += (248 - gr) * foam * 0.7 + (108 + stone * 2 - gr) * head;
						b += (244 - b) * foam * 0.7 + (94 + stone * 2 - b) * head;
					}
					// Weed in the lee of them.
					const weed = smoothstep(0.1, 0.5, fbm(x / 110, y / 110, SEED + 230, 3) + rocky - 0.8) * smoothstep(40, 140, d);
					r += (52 - r) * weed * 0.34;
					gr += (96 - gr) * weed * 0.3;
					b += (92 - b) * weed * 0.26;
				}
				// Waves coming in: crests that follow the shore, breaking white as they reach it.
				if (d < 260) {
					const phase = d / (11 + 0.05 * d) + 2.4 * fbm(x / 130, y / 130, SEED + 231, 2);
					const crest = Math.pow(Math.max(0, Math.sin(phase * 2.1)), 7);
					const broken = smoothstep(-0.25, 0.35, fbm(x / 48, y / 48, SEED + 232, 2));
					const white = crest * broken * smoothstep(260, 30, d) * 0.5 * close * (1 - calm);
					r += (250 - r) * white;
					gr += (252 - gr) * white;
					b += (250 - b) * white;
				}
				const surf = smoothstep(11, 0, d) * (0.75 + 0.25 * noise(x / 9, y / 9, SEED + 233)) * (1 - calm);
				r += (250 - r) * surf * 0.8;
				gr += (252 - gr) * surf * 0.8;
				b += (248 - b) * surf * 0.8;
			} else {
				// ------------------------------------------------------ the land
				const level = sampleLinear(g.elev, gi, gj) / RISE;
				const mottle = fbm(u / 90, v / 90, SEED + 100, 4);
				const speck = fbm(u / 7, v / 7, SEED + 101, 3);
				const turf = fbm(x / 90, y / 90, SEED + 240, 3);
				const blade = close * noise(x / 5, y / 5, SEED + 241);
				// Grass, as the world's map has it, and what it is made of seen closer.
				const dry = clamp(0.38 + 1.1 * mottle + level * 1.8 - hot * 0.35 + 0.22 * turf);
				r = 118 + 50 * dry + 6 * cold - 14 * hot + 8 * speck + 5 * turf + 4 * blade;
				gr = 160 + 8 * dry - 8 * cold + 8 * hot + 7 * speck + 6 * turf + 5 * blade;
				b = 78 + 22 * dry + 14 * cold - 12 * hot + 4 * speck + 2 * turf + 2 * blade;
				// Rougher ground here and there: darker, with scrub.
				const rough = smoothstep(0.18, 0.5, fbm(x / 420, y / 420, SEED + 242, 3) + 0.3 * turf);
				if (rough > 0) {
					const scrub = rough * (0.35 + 0.65 * smoothstep(0.42, 0.2, cells(x / 13, y / 13, SEED + 243))) * 0.5;
					r += (92 - r) * scrub;
					gr += (126 - gr) * scrub;
					b += (70 - b) * scrub;
				}

				// Fields.
				const strand = sampleLinear(g.beach, gi, gj);
				const sand = smoothstep(0.3, 0.6, sampleLinear(land.sand, u - land.gx, v - land.gy) + 0.1 * speck + shoreSand(g.lagoon, land, u, v, strand, g.tilled));
				const within = smoothstep(0, 0.1, look.town(x, y));
				const trodden = Math.max(look.trod(x, y), 0.2 * within);
				const tame = (g.tilled ? smoothstep(150, 240, s) : smoothstep(1.5 * ft, 4 * ft, s)) * (1 - sand) * (1 - smoothstep(0.1, 0.4, trodden)) * (1 - within);
				let hedged = 0;
				if (tame > 0.01) {
					fieldAt(g, x, y, field, plot);
					if (field.sown) {
						let crop = CROPS[field.crop];
						let fade = 0.9 + 0.2 * ((field.own * 61) % 1);
						// Seen close a field is not one crop from hedge to hedge. It is strips, each its own holder's,
						// sown a week apart or cut a week sooner, with a balk of turf left between one and the next.
						const wide = 46 + 64 * ((field.own * 29) % 1);
						const lane = field.across / wide;
						const strip = Math.floor(lane);
						const mine = Math.floor(field.own * 9973);
						const lot = hash(strip, mine, SEED + 262);
						let other = crop;
						if (field.crop !== 7 && lot < 0.3) other = CROPS[(field.crop + 1 + Math.floor(lot * 20)) % 7];
						fade *= 0.92 + 0.16 * hash(strip, mine, SEED + 263);
						if (other !== crop) crop = [(crop[0] + other[0]) / 2, (crop[1] + other[1]) / 2, (crop[2] + other[2]) / 2];
						const edge = Math.min(lane - strip, 1 - (lane - strip)) * wide;
						const balk = field.crop === 7 ? 0 : smoothstep(2.8, 1.1, edge) * close * 0.7;
						let fr = crop[0] * fade + 6 * speck;
						let fg = crop[1] * fade + 5 * speck;
						let fb = crop[2] * fade + 3 * speck;
						// What is in it, seen closer: rows of a green crop, the furrows of the plough, the swathes of a mown field.
						const rows = field.crop === 6 ? 9 : field.crop >= 3 && field.crop <= 5 ? 14 : 7;
						const furrow = close * Math.sin((field.across * 2 * Math.PI) / rows) * (field.crop === 6 ? 9 : field.crop === 7 ? 0 : 5);
						const patchy = 7 * fbm(x / 60, y / 60, SEED + 244 + field.crop, 2) + 3 * blade;
						fr += furrow + patchy;
						fg += furrow + patchy;
						fb += furrow * 0.7 + patchy * 0.6;
						if (field.crop === 7) {
							// Pasture: grass, grazed short.
							fr = r + 6;
							fg = gr + 4;
							fb = b - 2;
						}
						const amount = tame * 0.92 * (1 - balk);
						r += (fr - r) * amount;
						gr += (fg - gr) * amount;
						b += (fb - b) * amount;
						hedged = smoothstep(9, 4, field.hedge) * tame;
					} else if (tame > 0.6) {
						// Rough pasture is walled in great closes, the walls of loose stone, down in places.
						patchwork(u / 15, v / 15, SEED + 264, plot);
						const far = plot[1] * 15 * ft;
						const wall = smoothstep(3.4, 1.4, far) * smoothstep(-0.35, 0.05, noise(x / 110, y / 110, SEED + 265)) * close;
						if (wall > 0) {
							const stone = 12 * noise(x / 2.5, y / 2.5, SEED + 266);
							r += (172 + stone - r) * wall * 0.8;
							gr += (168 + stone - gr) * wall * 0.8;
							b += (156 + stone - b) * wall * 0.8;
						}
						// And where the rock comes through the turf.
						const crag = smoothstep(0.34, 0.5, fbm(x / 240, y / 240, SEED + 267, 3) + 0.25 * level * 40) * smoothstep(0.38, 0.2, cells(x / 9, y / 9, SEED + 268));
						if (crag > 0) {
							const stone = 14 * noise(x / 3, y / 3, SEED + 269);
							r += (158 + stone - r) * crag * 0.75;
							gr += (154 + stone - gr) * crag * 0.75;
							b += (144 + stone - b) * crag * 0.75;
						}
					}
				}
				if (hedged > 0) {
					// The hedge round a field: bushes, not a line.
					const bush = 0.6 + 0.4 * smoothstep(0.5, 0.15, cells(x / 6.5, y / 6.5, SEED + 245));
					const a = hedged * bush * 0.85;
					r += (66 + 14 * blade - r) * a;
					gr += (100 + 14 * blade - gr) * a;
					b += (54 + 8 * blade - b) * a;
				}

				// Sand: the beach, wet by the water and dry above it, and the dunes behind, with grass taking hold of them.
				const beach = smoothstep(210, 70, strand + 60 * speck) * 0.9;
				const sandy = Math.max(sand, beach);
				if (sandy > 0) {
					const lie = fbm(x / 300, y / 300, SEED + 246, 2);
					const ripple = close * 4.5 * Math.sin((x * 0.83 + y * 0.56) / 4.2 + 5 * lie + 2 * noise(x / 26, y / 26, SEED + 247));
					const grain = 5 * noise(x / 3, y / 3, SEED + 248) * close + 6 * fbm(x / 70, y / 70, SEED + 249, 3);
					let sr = 232 + grain + ripple;
					let sg = 212 + grain + ripple;
					let sb = 164 + grain * 0.7 + ripple * 0.7;
					// Damp below the tide line, and a line of weed where the last tide left it.
					const damp = smoothstep(120, 14, strand + 26 * noise(x / 90, y / 90, SEED + 250));
					sr -= damp * 40;
					sg -= damp * 36;
					sb -= damp * 22;
					const wrack = smoothstep(7, 2, Math.abs(strand - 96 - 22 * noise(x / 140, y / 140, SEED + 251))) * smoothstep(-0.2, 0.5, noise(x / 7, y / 7, SEED + 252)) * (0.5 + 0.5 * noise(x / 60, y / 60, SEED + 274)) * close;
					sr += (104 - sr) * wrack * 0.4;
					sg += (94 - sg) * wrack * 0.4;
					sb += (66 - sb) * wrack * 0.4;
					// Shingle, in patches.
					const shingle = smoothstep(0.25, 0.5, fbm(x / 260, y / 260, SEED + 253, 2)) * smoothstep(240, 120, strand);
					if (shingle > 0) {
						const pebble = 14 * noise(x / 2.4, y / 2.4, SEED + 254) * close;
						sr += (168 + pebble - sr) * shingle * 0.6;
						sg += (164 + pebble - sg) * shingle * 0.6;
						sb += (152 + pebble - sb) * shingle * 0.6;
					}
					r += (sr - r) * sandy;
					gr += (sg - gr) * sandy;
					b += (sb - b) * sandy;
					// Marram and rough grass on the dunes, in tufts, thicker the further from the sea.
					const held = smoothstep(170, 460, strand + 140 * lie) * sandy * (1 - smoothstep(0.05, 0.3, trodden));
					if (held > 0) {
						// Where it has held longest the sand is turf, thin and grey, with the sand showing through.
						const mat = held * smoothstep(0.02, 0.42, fbm(x / 300, y / 300, SEED + 271, 3) + 0.12 * lie) * (0.3 + 0.2 * noise(x / 17, y / 17, SEED + 272));
						r += (150 + 8 * blade - r) * mat;
						gr += (160 + 8 * blade - gr) * mat;
						b += (104 + 5 * blade - b) * mat;
						// And in the lows between the dunes, where the water lies near, rushes and a darker green.
						const slack = held * smoothstep(0.3, 0.52, fbm(x / 210, y / 210, SEED + 273, 2)) * smoothstep(0.1, -0.25, lie);
						r += (112 - r) * slack * 0.6;
						gr += (140 - gr) * slack * 0.6;
						b += (84 - b) * slack * 0.6;
						// In drifts: thick in the hollows between the dunes, thin on their backs.
						const drift = smoothstep(-0.25, 0.3, fbm(x / 150, y / 150, SEED + 256, 3)) * (0.35 + 0.65 * smoothstep(-0.2, 0.35, fbm(x / 520, y / 520, SEED + 260, 2)));
						const tuft = smoothstep(0.5, 0.18, cells(x / 7.5, y / 7.5, SEED + 255)) * drift;
						const a = held * tuft * 0.85;
						r += (128 + 10 * blade - r) * a;
						gr += (146 + 10 * blade - gr) * a;
						b += (88 + 6 * blade - b) * a;
					}
				}

				// Bare earth where the ground stands steep.
				const steep = sampleLinear(g.steep, gi, gj);
				const scar = smoothstep(0.2, 0.42, steep + 0.05 * turf) * (1 - sandy);
				if (scar > 0) {
					const tone = 10 * noise(x / 7, y / 7, SEED + 257);
					r += (170 + tone - r) * scar * 0.6;
					gr += (146 + tone - gr) * scar * 0.6;
					b += (106 + tone - b) * scar * 0.6;
				}

				// Trodden ground among houses, and the soot of the works on it.
				if (trodden > 0.02) {
					// Its edge is ragged: feet wear a ground in tongues, not in rings.
					const worn = trodden * (0.45 + 1.1 * fbm(x / 70, y / 70, SEED + 270, 3));
					const open = smoothstep(0.05, 0.4, worn) * (0.5 + 0.38 * clamp(trodden));
					const grit = 7 * speck + 5 * noise(x / 11, y / 11, SEED + 258) + 3 * blade;
					r += (188 + grit - r) * open;
					gr += (170 + grit - gr) * open;
					b += (130 + grit * 0.8 - b) * open;
				}
				const sooty = look.soot(x, y);
				if (sooty > 0.01) {
					const a = sooty * (0.55 + 0.25 * noise(x / 23, y / 23, SEED + 259));
					r += (104 - r) * a;
					gr += (98 - gr) * a;
					b += (94 - b) * a;
				}

				// The light: warm where it falls, blue in the shade.
				const light = sampleLinear(g.lit, gi, gj);
				if (light < 1) {
					const dark = clamp((1 - light) * 0.95);
					r *= 1 - dark * 0.5;
					gr *= 1 - dark * 0.45;
					b *= 1 - dark * 0.32;
				} else {
					const bright = clamp((light - 1) * 0.9);
					r += (255 - r) * bright * 0.42;
					gr += (250 - gr) * bright * 0.4;
					b += (232 - b) * bright * 0.3;
				}
				// The water's edge: wet, and darker for it.
				const brink = smoothstep(9, 0, s) * 0.22;
				r *= 1 - brink;
				gr *= 1 - brink;
				b *= 1 - brink * 0.8;
			}
			rgb[i] = r < 0 ? 0 : r > 255 ? 255 : r;
			rgb[i + 1] = gr < 0 ? 0 : gr > 255 ? 255 : gr;
			rgb[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
		}
	}
}

/** Draws the running water over the painted ground: the banks first, a little darker and reedy, then the water. */
export function drawBrooks(g: Ground, sh: Sheet) {
	const fine = 1 / sh.k;
	for (const pass of [0, 1]) {
		for (const brook of g.brooks) {
			const m = brook.points.length / 2;
			let far = 0;
			for (let n = 0; n < m - 1; n++) {
				const ax = brook.points[n * 2];
				const ay = brook.points[n * 2 + 1];
				const bx = brook.points[n * 2 + 2];
				const by = brook.points[n * 2 + 3];
				const len = Math.hypot(bx - ax, by - ay);
				// Over sand it spreads and runs shallow, the sand showing through it; out on the beach it is a sheet of wet.
				const s = read(g, g.beach, ax, ay);
				if (s < -4) continue;
				const onSand = Math.max(sandAt(g, ax, ay), smoothstep(210, 90, s));
				const out = smoothstep(150, 30, s);
				const half = brook.half[n] * (1 + 0.3 * onSand + 0.9 * out);
				const from = far;
				far += len;
				if (pass === 0) {
					// Its banks: rushes in the fields, damp sand on the shore.
					line(sh, ax, ay, bx, by, half + (brook.main ? 7 : 4.5) + 3 * onSand, (i, cover) =>
						tint(sh, i, 92 + 94 * onSand, 118 + 52 * onSand, 66 + 66 * onSand, cover * (0.5 - 0.15 * onSand))
					);
				} else {
					line(sh, ax, ay, bx, by, Math.max(half, fine * 0.55), (i, cover, t, across) => {
						const glint = 10 * noise((from + t * len) / 9, across / 3, SEED + 270);
						const rim = smoothstep(half * 0.5, half, Math.abs(across));
						// Braided over the sand: threads of water, and bars between them.
						const thread = onSand > 0.3 ? 0.55 + 0.45 * smoothstep(-0.2, 0.3, noise((from + t * len) / 14, across / 2.2, SEED + 271)) : 1;
						tint(
							sh,
							i,
							84 + glint - 14 * rim + 40 * onSand,
							150 + glint - 14 * rim + 24 * onSand,
							186 + glint * 0.6 - 10 * rim - 4 * onSand,
							cover * (1 - 0.3 * onSand - 0.25 * out) * thread
						);
					});
				}
			}
		}
	}
}
