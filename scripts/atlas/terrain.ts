// Turns a survey into ground: land pushed up where the mountains were
// drawn, worn down by the water that runs off it, and the rivers that
// water makes on its way to the sea.
//
// Distances are in survey cells throughout. Heights run from 0 at sea
// level to about 1 at the highest summit.

import { blur, clamp, distanceTo, fbm, grid, noise, resample, ridged, sample, sampleLinear, smoothstep, type Grid } from './fields.ts';
import type { Survey } from './survey.ts';

export interface Summit {
	/** In fractions of the map. */
	x: number;
	y: number;
	/** How far its slopes reach, in fractions of the map's width. */
	reach: number;
	height: number;
	/** How far across the crater in its top is, rim to middle, in fractions of the map's width. None if left out. */
	crater?: number;
}

/** A volcano's crater: the top of a summit cut off at the rim and hollowed out. */
export interface Crater {
	/** Its middle and how far out the rim is, in survey cells. */
	u: number;
	v: number;
	radius: number;
	/** How high the rim stands and the bottom lies. */
	rim: number;
	floor: number;
	/**
	 * Set for a volcano raised on a mountain that was already worn (see
	 * raiseVolcano): how far the ground under it was pushed up.
	 */
	raised?: number;
}

/** How deep a crater is for how wide it is: rim to floor, for a rim one survey cell from the middle. */
const DEEP = 0.011;

/**
 * How far a spot is from the middle of a crater: 0 in the middle, 1 on the
 * rim. The rim is not quite a circle.
 */
export function craterSpan(c: Crater, u: number, v: number, seed: number): number {
	return Math.hypot(u - c.u, v - c.v) / (c.radius * (1 + 0.12 * fbm(u / 9, v / 9, seed + 110, 2)));
}

/** Cuts the craters into a piece of ground whose corner and cell size are given in survey cells. */
export function stampCraters(g: Grid, x0: number, y0: number, cell: number, craters: Crater[], repose: number, seed: number) {
	for (const c of craters) {
		// Round a raised volcano the wall goes on down until it meets the ground, to the sea if it must.
		const steep = repose * c.radius;
		const most = c.raised ? 2.8 + Math.max(0, c.rim - 2.1 * steep) / (0.8 * steep) : 1.5;
		const reach = c.radius * Math.max(2.1, most * 1.15);
		const left = Math.max(0, Math.floor((c.u - reach - x0) / cell));
		const right = Math.min(g.w - 1, Math.ceil((c.u + reach - x0) / cell));
		const top = Math.max(0, Math.floor((c.v - reach - y0) / cell));
		const bottom = Math.min(g.h - 1, Math.ceil((c.v + reach - y0) / cell));
		for (let y = top; y <= bottom; y++) {
			for (let x = left; x <= right; x++) {
				const u = x0 + (x + 0.5) * cell;
				const v = y0 + (y + 0.5) * cell;
				const span = craterSpan(c, u, v, seed);
				if (span >= most) continue;
				const i = y * g.w + x;
				// Gullies down the walls, inside and out, and broken rock all over:
				// cut into the worn ground smooth, it would look pressed in with a thumb.
				const angle = Math.atan2(v - c.v, u - c.u);
				const gullies = noise(Math.cos(angle) * 5.5 + 40, Math.sin(angle) * 5.5 + span * 0.8, seed + 111);
				const rubble = fbm(u / 2.1, v / 2.1, seed + 112, 3);
				const depth = c.rim - c.floor;
				// A lip stands up along the rim itself.
				const lip = 0.12 * depth * Math.max(0, 1 - Math.abs(span - 1) / 0.2);
				if (span < 1) {
					// The bowl: steep under the rim, a floor in the middle.
					const wall = smoothstep(0.3, 0.75, span) * (1 - smoothstep(0.92, 1, span));
					g.d[i] = c.floor + depth * Math.pow(span, 2.4) + lip + depth * (0.09 * gullies * wall + 0.05 * rubble);
				} else if (c.raised) {
					// The mountain's own ridges are the slopes of this one. Only where
					// the ground lies below the rim is a wall built up to it: steepest
					// under the rim, easing as it comes down, furrowed like the bowl,
					// and run into the ground it meets with no crease between them.
					const t = span - 1;
					const fall = steep * (t < 1.5 ? (2 - 0.4 * t) * t : 2.1 + 0.8 * (t - 1.5));
					const bent = angle + 0.11 * fbm(u / 14, v / 14, seed + 114, 2);
					const rib = (many: number, k: number) =>
						1 - 2 * Math.abs(noise(Math.cos(bent) * many + 40, Math.sin(bent) * many + span * 0.5, seed + 115 + k));
					const ribs = (rib(3.4, 0) + 0.45 * rib(8, 1)) * smoothstep(0, 0.7, t);
					const broken = rubble + 0.6 * fbm(u / 0.9, v / 0.9, seed + 117, 2);
					const outer = c.rim + lip - fall + depth * (0.2 * (ribs - 0.5) * (0.5 + 0.5 * Math.min(t, 1)) + 0.2 * broken) * smoothstep(1, 1.1, span);
					const soft = 0.3 * depth;
					const over = clamp(0.5 + (0.5 * (outer - g.d[i])) / soft);
					g.d[i] += (outer - g.d[i]) * over + soft * over * (1 - over);
				} else {
					// The rim runs all the way round: where a valley had cut down
					// through it, the slope outside is built back up to it.
					const outer =
						c.rim +
						lip -
						repose * 1.5 * (span - 1) * c.radius -
						depth * 0.6 * smoothstep(1.2, 1.5, span) +
						depth * (0.16 * gullies + 0.07 * rubble) * smoothstep(1, 1.1, span);
					if (g.d[i] < outer) g.d[i] = outer;
				}
			}
		}
	}
}

export interface Volcano {
	/** The middle of its crater, in fractions of the map. */
	x: number;
	y: number;
	/** How far across the crater is, rim to middle, in fractions of the map's width. */
	crater: number;
	/** How far the mountain under it is pushed up, in the terrain's heights. */
	rise: number;
}

/** How far out from a raised volcano the ground is pushed up, in crater radii. */
const SWELL = 3.4;

/**
 * Puts a raised volcano into a piece of worn ground whose corner and cell
 * size are given in survey cells: the ground swells up under it, valleys
 * and ridges and all, and the crater is cut into the top. Once for each
 * piece of ground: a second time would push it up again.
 */
export function raiseOn(g: Grid, x0: number, y0: number, cell: number, c: Crater, repose: number, seed: number) {
	swell(g, x0, y0, cell, c, seed);
	stampCraters(g, x0, y0, cell, [c], repose, seed);
}

/** Pushes the ground up under a raised volcano, most at its middle and less and less further out. */
function swell(g: Grid, x0: number, y0: number, cell: number, c: Crater, seed: number) {
	const reach = c.radius * SWELL * 1.15;
	const left = Math.max(0, Math.floor((c.u - reach - x0) / cell));
	const right = Math.min(g.w - 1, Math.ceil((c.u + reach - x0) / cell));
	const top = Math.max(0, Math.floor((c.v - reach - y0) / cell));
	const bottom = Math.min(g.h - 1, Math.ceil((c.v + reach - y0) / cell));
	for (let y = top; y <= bottom; y++) {
		for (let x = left; x <= right; x++) {
			const i = y * g.w + x;
			// Not the sea.
			if (g.d[i] <= 0) continue;
			const span = craterSpan(c, x0 + (x + 0.5) * cell, y0 + (y + 0.5) * cell, seed);
			if (span < SWELL) g.d[i] += (c.raised ?? 0) * (1 - smoothstep(0.6, SWELL, span));
		}
	}
}

/**
 * Raises a volcano on a mountain that is already worn, at the very spot it
 * is asked for: a summit given to buildTerrain changes how the whole land
 * around it wears, rivers and all, and its crater goes wherever the
 * wearing left the highest ground. This one moves nothing else. The
 * mountain is pushed up where it stands, so its ridges and valleys become
 * the volcano's slopes, and the top is cut off at the rim and hollowed
 * out. The rim is put where most of the ground that far out stands, so
 * little of it has to be built and the highest crags stand over it.
 */
export function raiseVolcano(terrain: Terrain, at: Volcano, seed: number): Crater {
	const u = at.x * terrain.w;
	const v = at.y * terrain.h;
	const radius = at.crater * terrain.w;
	const crater: Crater = { u, v, radius, rim: 0, floor: 0, raised: at.rise };
	// The swelling first, with no crater yet, to see where the rim comes.
	swell(terrain.height, 0, 0, 1, crater, seed);
	const around: number[] = [];
	for (let a = 0; a < 96; a++) {
		const angle = (a / 96) * Math.PI * 2;
		around.push(sampleLinear(terrain.height, u + Math.cos(angle) * radius, v + Math.sin(angle) * radius));
	}
	around.sort((a, b) => a - b);
	crater.rim = around[Math.floor(around.length * 0.55)];
	crater.floor = crater.rim - DEEP * radius;
	terrain.craters.push(crater);
	stampCraters(terrain.height, 0, 0, 1, [crater], terrain.repose, seed);
	return crater;
}

export interface River {
	/** x, y in survey cells and the water it carries there, three numbers a point, source first. */
	points: Float32Array;
}

export interface Terrain {
	w: number;
	h: number;
	height: Grid;
	/** How fast each cell is pushed up, and how much ground drains through it: what a closer look is worked out from. */
	lift: Grid;
	flow: Grid;
	/** The steepest a slope stands, in these heights. */
	repose: number;
	craters: Crater[];
	rivers: River[];
}

/** A piece of the ground worked out finer than the rest, for a closer look. */
export interface Patch {
	/** Its corner, in survey cells, and the size of one of its cells. */
	x0: number;
	y0: number;
	cell: number;
	grid: Grid;
}

/** The coast, with the small bays and points a traced outline doesn't have. `fine` is the smallest worth drawing. */
export function coastAt(coast: Grid, u: number, v: number, seed: number, fine: number): number {
	let d = sample(coast, u, v);
	if (d > -8 && d < 8) {
		d += 1.1 * fbm(u / 9, v / 9, seed + 40, 3);
		let wave = 2.4;
		let amp = 0.3;
		let k = 0;
		while (wave > fine * 2.5 && k < 4) {
			d += amp * noise(u / wave, v / wave, seed + 43 + k);
			wave /= 2.1;
			amp /= 2;
			k++;
		}
	}
	return d;
}

export interface TerrainOptions {
	seed: number;
	summits?: Summit[];
	log?: (line: string) => void;
}

const NEIGHBOURS = [
	[-1, -1, Math.SQRT2],
	[0, -1, 1],
	[1, -1, Math.SQRT2],
	[-1, 0, 1],
	[1, 0, 1],
	[-1, 1, Math.SQRT2],
	[0, 1, 1],
	[1, 1, Math.SQRT2]
] as const;

const OFF_EDGE = -2;

/** How water leaves a piece of ground: the order it reaches the sea in, and who each cell drains to. */
interface Drainage {
	/** Land cells, lowest first once every hollow is filled to its brim. */
	order: Int32Array;
	filled: Float64Array;
	/** The neighbour each cell drains to, -1 where it meets the sea, OFF_EDGE where it runs off the picture. */
	receiver: Int32Array;
	distance: Float32Array;
}

function chance(i: number, seed: number): number {
	let h = Math.imul(i, 374761393) ^ Math.imul(seed, 1274126177);
	h = Math.imul(h ^ (h >>> 13), 668265263);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function drain(height: Float32Array, w: number, h: number, sea: Uint8Array, seed: number): Drainage {
	const n = w * h;
	const filled = new Float64Array(n);
	const seen = new Uint8Array(n);
	let land = 0;
	for (let i = 0; i < n; i++) if (!sea[i]) land++;
	const order = new Int32Array(land);

	// A binary heap of cells, lowest first.
	const heap = new Int32Array(land + 1);
	const keys = new Float64Array(land + 1);
	let size = 0;
	const push = (cell: number, key: number) => {
		let i = size++;
		while (i > 0) {
			const parent = (i - 1) >> 1;
			if (keys[parent] <= key) break;
			heap[i] = heap[parent];
			keys[i] = keys[parent];
			i = parent;
		}
		heap[i] = cell;
		keys[i] = key;
	};
	const pop = (): number => {
		const top = heap[0];
		size--;
		if (size > 0) {
			const cell = heap[size];
			const key = keys[size];
			let i = 0;
			for (;;) {
				let child = 2 * i + 1;
				if (child >= size) break;
				if (child + 1 < size && keys[child + 1] < keys[child]) child++;
				if (keys[child] >= key) break;
				heap[i] = heap[child];
				keys[i] = keys[child];
				i = child;
			}
			heap[i] = cell;
			keys[i] = key;
		}
		return top;
	};

	// Water finds its way back up from the shore, and from the edge of the picture.
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const i = y * w + x;
			if (sea[i]) continue;
			let shore = x === 0 || y === 0 || x === w - 1 || y === h - 1;
			if (!shore) {
				for (const [dx, dy] of NEIGHBOURS) {
					if (sea[i + dy * w + dx]) {
						shore = true;
						break;
					}
				}
			}
			if (shore) {
				seen[i] = 1;
				filled[i] = height[i];
				push(i, height[i]);
			}
		}
	}

	let count = 0;
	const EPS = 2e-7;
	while (size > 0) {
		const key = keys[0];
		const i = pop();
		order[count++] = i;
		const x = i % w;
		const y = (i - x) / w;
		for (const [dx, dy] of NEIGHBOURS) {
			const nx = x + dx;
			const ny = y + dy;
			if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
			const j = ny * w + nx;
			if (seen[j] || sea[j]) continue;
			seen[j] = 1;
			const level = Math.max(height[j], key + EPS);
			filled[j] = level;
			push(j, level);
		}
	}

	// Downhill is one of eight ways, and always taking the steepest draws
	// rivers with a ruler. So the way is drawn by lot among the downhill
	// ones, the steeper the likelier: the same lot every time for a cell.
	const receiver = new Int32Array(n).fill(-1);
	const distance = new Float32Array(n).fill(1);
	const drops = new Float64Array(8);
	for (let k = 0; k < count; k++) {
		const i = order[k];
		const x = i % w;
		const y = (i - x) / w;
		let total = 0;
		let toSea = false;
		for (let d = 0; d < 8; d++) {
			const [dx, dy, dist] = NEIGHBOURS[d];
			const nx = x + dx;
			const ny = y + dy;
			drops[d] = 0;
			if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
			const j = ny * w + nx;
			if (sea[j]) {
				toSea = true;
				distance[i] = dist;
				break;
			}
			const drop = (filled[i] - filled[j]) / dist;
			if (drop > 0) {
				drops[d] = Math.pow(drop, 1.3);
				total += drops[d];
			}
		}
		if (toSea) continue;
		if (total === 0) {
			// Nothing lower beside it and no sea: the water leaves by the edge of the picture.
			receiver[i] = OFF_EDGE;
			continue;
		}
		let pick = chance(i, seed) * total;
		for (let d = 0; d < 8; d++) {
			if (drops[d] === 0) continue;
			pick -= drops[d];
			if (pick <= 0 || d === 7) {
				receiver[i] = i + NEIGHBOURS[d][1] * w + NEIGHBOURS[d][0];
				distance[i] = NEIGHBOURS[d][2];
				break;
			}
		}
		if (receiver[i] < 0) {
			for (let d = 7; d >= 0; d--) {
				if (drops[d] > 0) {
					receiver[i] = i + NEIGHBOURS[d][1] * w + NEIGHBOURS[d][0];
					distance[i] = NEIGHBOURS[d][2];
					break;
				}
			}
		}
	}
	return { order: count === land ? order : order.subarray(0, count), filled, receiver, distance };
}

/**
 * How much ground drains through each cell, itself included, in cells.
 * `feed` is what each cell brings: 1, or more where a river comes in from
 * beyond the edge.
 */
function gather(d: Drainage, n: number, feed?: Float32Array): Float32Array {
	const flow = new Float32Array(n);
	for (let k = d.order.length - 1; k >= 0; k--) {
		const i = d.order[k];
		flow[i] += feed ? feed[i] : 1;
		const to = d.receiver[i];
		if (to >= 0) flow[to] += flow[i];
	}
	return flow;
}

/** How fast running water cuts. */
const CUT = 2;
/** The steepest a slope stands before it slides, in height per survey cell, before heights are scaled to 1. */
const REPOSE = 0.021;

/**
 * Lets the land rise and the water wear it, round after round. `lift` is
 * how fast each cell is pushed up. A cell ends up as far above the one it
 * drains to as its lift can hold against the water passing through: a long
 * way on a ridge, hardly at all in a river. That is what makes valleys
 * branch like real ones, with ridges between. `cell` is the size of a cell
 * in survey cells.
 */
function wear(
	g: Grid,
	lift: Grid,
	sea: Uint8Array,
	rounds: number,
	step: number,
	cell: number,
	seed: number,
	repose = REPOSE,
	feed?: Float32Array
) {
	const { w, h, d } = g;
	const n = w * h;
	for (let round = 0; round < rounds; round++) {
		const net = drain(d, w, h, sea, seed);
		const flow = gather(net, n, feed);
		for (let k = 0; k < net.order.length; k++) {
			const i = net.order[k];
			const to = net.receiver[i];
			// Ground the water leaves the picture from stays as it is: what it drains to is out of sight.
			if (to === OFF_EDGE) continue;
			const base = to >= 0 ? d[to] : 0;
			const far = net.distance[i] * cell;
			const pull = (CUT * step * Math.sqrt(flow[i] * cell * cell)) / far;
			const level = (net.filled[i] + step * lift.d[i] + pull * base) / (1 + pull);
			d[i] = Math.min(level, base + repose * far);
		}
		// Soften a touch, so a valley has a floor and not just a crack one cell wide.
		const soft = blur(g, 0.7);
		for (let k = 0; k < net.order.length; k++) {
			const i = net.order[k];
			d[i] = d[i] * 0.86 + soft.d[i] * 0.14;
		}
	}
}

function seaOf(survey: Survey, w: number, h: number): Uint8Array {
	const coast = resample(survey.coast, w, h, undefined, false);
	const sea = new Uint8Array(w * h);
	for (let i = 0; i < sea.length; i++) sea[i] = coast.d[i] <= 0 ? 1 : 0;
	return sea;
}

export function buildTerrain(survey: Survey, opts: TerrainOptions): Terrain {
	const log = opts.log ?? (() => {});
	const { w: W, h: H } = survey;
	const seed = opts.seed;
	const foothills = blur(survey.mountains, 26);
	// How far into a range each cell lies: a range is highest along its spine
	// and comes down to its edges, not a block with walls.
	const outside = new Uint8Array(W * H);
	for (let i = 0; i < outside.length; i++) outside[i] = survey.mountains.d[i] > 0.42 ? 0 : 1;
	const inward = distanceTo(outside, W, H);
	const spine = grid(W, H);
	for (let i = 0; i < inward.length; i++) spine.d[i] = 1 - Math.exp(-inward[i] / 30);
	const range = blur(spine, 5);

	/** The shape the land is pushed towards: plains, hills at the feet of the ranges, the ranges, the summits. */
	const shapeAt = (u: number, v: number): number => {
		const shore = sampleLinear(survey.coast, u, v);
		if (shore <= 0) return 0;
		// Bend the ground the noise is read from, so ranges curve.
		const bx = u + 60 * fbm(u / 300, v / 300, seed + 11, 3);
		const by = v + 60 * fbm(u / 300, v / 300, seed + 12, 3);
		const lowland =
			0.035 +
			0.07 * (1 - Math.exp(-shore / 110)) +
			0.04 * fbm(bx / 260, by / 260, seed + 1, 4) +
			0.035 * fbm(bx / 70, by / 70, seed + 2, 3);
		const hills =
			0.17 * smoothstep(0.03, 0.5, sampleLinear(foothills, u, v)) * (0.6 + 0.4 * fbm(bx / 110, by / 110, seed + 3, 3));
		const peaks = 0.8 * sampleLinear(range, u, v) * (0.4 + 0.6 * ridged(bx / 130, by / 130, seed + 4, 5));
		let top = 0;
		for (const s of opts.summits ?? []) {
			const dist = Math.hypot(u - s.x * W, v - s.y * H) / (s.reach * W);
			top += s.height * Math.pow(Math.max(0, 1 - dist), 1.5);
		}
		let level = Math.max(0.012, lowland) + hills + peaks + top;
		// Down to the water at the coast: sooner on plains than under cliffs.
		level *= smoothstep(0, 16, shore) * 0.8 + smoothstep(0, 5, shore) * 0.2;
		// A lake lies in a hollow.
		level *= 1 - 0.85 * smoothstep(-10, 3, sampleLinear(survey.lake, u, v));
		return Math.max(0.004, level);
	};

	let ground = grid(1, 1);
	let lifted = grid(1, 1);
	// Coarse first, then twice as fine, twice: the big valleys are found
	// where there is room to see them, and each finer pass cuts the smaller
	// ones into what the last one left.
	for (const [cell, rounds, step] of [
		[4, 26, 0.5],
		[2, 10, 0.4],
		[1, 6, 0.3]
	] as const) {
		const w = W / cell;
		const h = H / cell;
		const sea = seaOf(survey, w, h);
		const lift = grid(w, h);
		const start = cell === 4 ? null : resample(ground, w, h);
		const next = grid(w, h);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const i = y * w + x;
				if (sea[i]) continue;
				const u = (x + 0.5) * cell;
				const v = (y + 0.5) * cell;
				const shape = shapeAt(u, v);
				// Harder and softer rock, so no two valleys wear alike.
				const grain = 1 + 0.35 * fbm(u / (cell * 6), v / (cell * 6), seed + 20 + cell, 3);
				lift.d[i] = Math.pow(shape, 1.9) * grain;
				// The first ground is uneven, so the first streams wander and don't run straight down a smooth slope.
				const uneven = 0.02 * fbm(u / 45, v / 45, seed + 40, 4) + 0.006 * (chance(i, seed + 41) - 0.5);
				next.d[i] = Math.max(0.001, start ? start.d[i] : shape * 0.6 + uneven * smoothstep(0, 20, sampleLinear(survey.coast, u, v)));
			}
		}
		ground = next;
		lifted = lift;
		wear(ground, lift, sea, rounds, step, cell, seed + cell);
		log(`worn at ${w}x${h}`);
	}

	const sea = seaOf(survey, W, H);
	const net = drain(ground.d, W, H, sea, seed + 1);
	const flow = gather(net, W * H);
	// Hollows are full to the brim now, so nothing is left below its way out.
	for (const i of net.order) ground.d[i] = net.filled[i];

	// The highest ground is 1, whatever the wearing left of it.
	const sorted = ground.d.filter((v) => v > 0.05).sort();
	const at = (q: number) => sorted[Math.floor((sorted.length - 1) * q)];
	const peak = sorted.length ? at(0.9998) : 1;
	log(`heights: half ${at(0.5).toFixed(3)}, 90% ${at(0.9).toFixed(3)}, 99% ${at(0.99).toFixed(3)}, top ${peak.toFixed(3)}`);
	for (let i = 0; i < ground.d.length; i++) {
		ground.d[i] /= peak;
		lifted.d[i] /= peak;
	}

	// A crater goes in the top of each summit that has one: at the highest
	// ground near where the summit was put, with its rim where most of the
	// ground that far out stands.
	const repose = REPOSE / peak;
	const craters: Crater[] = [];
	for (const s of opts.summits ?? []) {
		if (!s.crater) continue;
		const near = s.reach * W * 0.35;
		let best = -1;
		let cu = s.x * W;
		let cv = s.y * H;
		for (let y = Math.max(0, Math.floor(s.y * H - near)); y < Math.min(H, s.y * H + near); y++) {
			for (let x = Math.max(0, Math.floor(s.x * W - near)); x < Math.min(W, s.x * W + near); x++) {
				if (ground.d[y * W + x] > best) {
					best = ground.d[y * W + x];
					cu = x + 0.5;
					cv = y + 0.5;
				}
			}
		}
		const radius = s.crater * W;
		const around: number[] = [];
		for (let a = 0; a < 96; a++) {
			const angle = (a / 96) * Math.PI * 2;
			around.push(sampleLinear(ground, cu + Math.cos(angle) * radius, cv + Math.sin(angle) * radius));
		}
		around.sort((a, b) => a - b);
		const rim = around[Math.floor(around.length * 0.5)];
		craters.push({ u: cu, v: cv, radius, rim, floor: rim - DEEP * radius });
		log(`crater at ${cu.toFixed(0)}, ${cv.toFixed(0)}: summit ${best.toFixed(2)}, rim ${rim.toFixed(2)}`);
	}
	stampCraters(ground, 0, 0, 1, craters, repose, seed);

	const rivers = traceRivers(net, flow, W, H, 900, range, seed, survey.lake);
	log(`${rivers.length} rivers`);
	return { w: W, h: H, height: ground, lift: lifted, flow: { w: W, h: H, d: flow }, repose, craters, rivers };
}

/**
 * Works a window of the ground out finer, for a map that looks closer:
 * the same land, with the smaller valleys the world's own cells had no
 * room for. `cell` is how fine, in survey cells: a half or a quarter.
 */
export function refine(
	survey: Survey,
	terrain: Terrain,
	win: [number, number, number, number],
	cell: number,
	seed: number
): Patch {
	// Some ground beyond the window too, so its edge is not where the water has to leave.
	const margin = 24;
	const x0 = Math.max(0, Math.floor(win[0] - margin));
	const y0 = Math.max(0, Math.floor(win[1] - margin));
	const x1 = Math.min(terrain.w, Math.ceil(win[2] + margin));
	const y1 = Math.min(terrain.h, Math.ceil(win[3] + margin));
	let patch: Patch = { x0: 0, y0: 0, cell: 1, grid: terrain.height };
	for (const [size, rounds, step] of [
		[0.5, 5, 0.3],
		[0.25, 4, 0.25]
	] as const) {
		if (size < cell) break;
		const w = Math.round((x1 - x0) / size);
		const h = Math.round((y1 - y0) / size);
		const from = patch;
		const ground = resample(from.grid, w, h, [
			(x0 - from.x0) / from.cell,
			(y0 - from.y0) / from.cell,
			(x1 - from.x0) / from.cell,
			(y1 - from.y0) / from.cell
		]);
		const sea = new Uint8Array(w * h);
		const lift = grid(w, h);
		const feed = new Float32Array(w * h).fill(1);
		for (let y = 0; y < h; y++) {
			const v = y0 + (y + 0.5) * size;
			for (let x = 0; x < w; x++) {
				const u = x0 + (x + 0.5) * size;
				const i = y * w + x;
				if (coastAt(survey.coast, u, v, seed, size) <= 0) {
					sea[i] = 1;
					ground.d[i] = 0;
					continue;
				}
				ground.d[i] = Math.max(0.0005, ground.d[i]);
				lift.d[i] =
					Math.max(0, sampleLinear(terrain.lift, u, v)) * (1 + 0.3 * fbm(u / (size * 6), v / (size * 6), seed + 20 + size * 8, 3));
				// A river that comes in over the edge brings the water of everything upstream of it.
				if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
					feed[i] = Math.max(1, sampleLinear(terrain.flow, u, v) / (size * size));
				}
			}
		}
		wear(ground, lift, sea, rounds, step, size, seed + size * 8, terrain.repose, feed);
		const net = drain(ground.d, w, h, sea, seed + 1);
		for (const i of net.order) ground.d[i] = net.filled[i];
		// Filling the hollows filled the craters too: cut them again.
		stampCraters(ground, x0, y0, size, terrain.craters, terrain.repose, seed);
		patch = { x0, y0, cell: size, grid: ground };
	}
	return patch;
}

/**
 * Follows every stream that carries at least `least` cells of water from
 * its source to where it ends: the sea, a bigger river, or a lake.
 *
 * A lake is where rivers end and one begins. The ground has a hollow where
 * each lake lies, so the water does run through it, but the way it takes
 * across a flat is nothing to draw: it clips a corner of the lake, or runs
 * along the shore, or comes out in two places. So a river that reaches a
 * lake's shore stops there, and each lake has one river out of it, where
 * most of its water leaves.
 */
function traceRivers(
	net: Drainage,
	flow: Float32Array,
	w: number,
	h: number,
	least: number,
	range: Grid,
	seed: number,
	lake: Grid
): River[] {
	const n = w * h;
	// Which lake each cell belongs to: the water and a few cells of shore around it.
	const SHORE = -3.5;
	const lakeOf = new Int32Array(n).fill(-1);
	let lakes = 0;
	const stack: number[] = [];
	for (let start = 0; start < n; start++) {
		if (lake.d[start] <= SHORE || lakeOf[start] >= 0) continue;
		lakeOf[start] = lakes;
		stack.push(start);
		while (stack.length) {
			const i = stack.pop()!;
			const x = i % w;
			const y = (i - x) / w;
			for (const [dx, dy] of NEIGHBOURS) {
				const nx = x + dx;
				const ny = y + dy;
				if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
				const j = ny * w + nx;
				if (lake.d[j] > SHORE && lakeOf[j] < 0) {
					lakeOf[j] = lakes;
					stack.push(j);
				}
			}
		}
		lakes++;
	}
	// Each lake's one way out: the cell on its shore that the most water leaves by.
	const outlet = new Int32Array(lakes).fill(-1);
	const outFlow = new Float32Array(lakes);
	for (const i of net.order) {
		const of = lakeOf[i];
		if (of < 0) continue;
		const next = net.receiver[i];
		if (next >= 0 && lakeOf[next] < 0 && flow[i] > outFlow[of]) {
			outFlow[of] = flow[i];
			outlet[of] = i;
		}
	}

	const fed = new Uint8Array(n);
	for (const i of net.order) {
		const next = net.receiver[i];
		if (next >= 0 && flow[i] >= least) fed[next] = 1;
	}
	const reach = (i: number) => {
		let end = i;
		while (net.receiver[end] >= 0) end = net.receiver[end];
		return flow[end];
	};
	// The rivers out of the lakes first, the biggest first, then every
	// stream from its source: a main stem is one line and the rest join it.
	const starts: [cell: number, rank: number][] = [];
	for (let of = 0; of < lakes; of++) if (outlet[of] >= 0 && outFlow[of] >= least) starts.push([outlet[of], 1e12 + outFlow[of]]);
	for (const i of net.order) if (flow[i] >= least && !fed[i] && lakeOf[i] < 0) starts.push([i, reach(i)]);
	starts.sort((a, b) => b[1] - a[1]);

	/** A few steps from a shore into its lake, so a line that ends there ends under the water. */
	const intoLake = (x: number, y: number): number[] => {
		const steps: number[] = [];
		for (let k = 0; k < 9 && sampleLinear(lake, x, y) < 2.5; k++) {
			const gx = sampleLinear(lake, x + 1, y) - sampleLinear(lake, x - 1, y);
			const gy = sampleLinear(lake, x, y + 1) - sampleLinear(lake, x, y - 1);
			const len = Math.hypot(gx, gy);
			if (len < 1e-4) break;
			x += gx / len;
			y += gy / len;
			steps.push(x, y);
		}
		return steps;
	};

	const taken = new Uint8Array(n);
	/** For each cell within a few of a river, the river cell it is beside. */
	const bank = new Int32Array(n).fill(-1);
	// Where each river cell ended up once its line was smoothed, so that a
	// stream joining a river ends on the river and not beside it.
	const placed = new Map<number, [number, number]>();
	const rivers: River[] = [];
	for (const [source] of starts) {
		const fromLake = lakeOf[source] >= 0;
		const cells: number[] = [];
		let i = source;
		let joined = false;
		let sunk = false;
		let beside = 0;
		while (i >= 0) {
			cells.push(i);
			if (taken[i]) {
				joined = true;
				break;
			}
			if (lakeOf[i] >= 0 && i !== source) {
				sunk = true;
				break;
			}
			// Running alongside a river for a while is as good as joining it: two
			// streams a few cells apart all the way to the sea are one river.
			beside = bank[i] >= 0 ? beside + 1 : 0;
			if (beside > 6) {
				cells.push(bank[i]);
				joined = true;
				break;
			}
			i = net.receiver[i];
		}
		// A stream too short to see is left out, unless it is what ties a lake to a river.
		if (cells.length < (fromLake || sunk ? 3 : 14)) continue;
		for (let k = fromLake ? 1 : 0; k < cells.length - (joined || sunk ? 1 : 0); k++) {
			const c = cells[k];
			taken[c] = 1;
			const cx = c % w;
			const cy = (c - cx) / w;
			for (let dy = -3; dy <= 3; dy++) {
				for (let dx = -3; dx <= 3; dx++) {
					const nx = cx + dx;
					const ny = cy + dy;
					if (nx >= 0 && ny >= 0 && nx < w && ny < h && bank[ny * w + nx] < 0) bank[ny * w + nx] = c;
				}
			}
		}

		const at = (c: number): [number, number] => [(c % w) + 0.5, Math.floor(c / w) + 0.5];
		// The line: out of a lake if it starts in one, then cell by cell, then
		// into the lake or out to sea by a step if that is where it ends.
		const head = fromLake ? intoLake(...at(source)) : [];
		const lead = head.length / 2;
		const last = lead + cells.length - 1;
		const tail = sunk ? intoLake(...at(cells[cells.length - 1])) : [];
		const pts = new Float32Array((lead + cells.length + (joined ? 0 : sunk ? tail.length / 2 : 1)) * 3);
		for (let k = 0; k < lead; k++) {
			pts[k * 3] = head[(lead - 1 - k) * 2];
			pts[k * 3 + 1] = head[(lead - 1 - k) * 2 + 1];
			pts[k * 3 + 2] = flow[source];
		}
		for (let k = 0; k < cells.length; k++) {
			const [x, y] = at(cells[k]);
			pts[(lead + k) * 3] = x;
			pts[(lead + k) * 3 + 1] = y;
			pts[(lead + k) * 3 + 2] = flow[cells[k]];
		}
		// It brings its own water to where it ends, not the water of what it meets.
		const own = pts[(last - 1) * 3 + 2];
		if (joined) {
			const where = placed.get(cells[cells.length - 1]);
			if (where) {
				pts[last * 3] = where[0];
				pts[last * 3 + 1] = where[1];
			}
			pts[last * 3 + 2] = own;
		} else if (sunk) {
			pts[last * 3 + 2] = own;
			for (let k = 0; k < tail.length / 2; k++) {
				pts[(last + 1 + k) * 3] = tail[k * 2];
				pts[(last + 1 + k) * 3 + 1] = tail[k * 2 + 1];
				pts[(last + 1 + k) * 3 + 2] = own;
			}
		} else {
			pts[(last + 1) * 3] = pts[last * 3] * 2 - pts[(last - 1) * 3];
			pts[(last + 1) * 3 + 1] = pts[last * 3 + 1] * 2 - pts[(last - 1) * 3 + 1];
			pts[(last + 1) * 3 + 2] = pts[last * 3 + 2];
		}
		const line = smoothLine(pts, 10);
		// On the plains a river winds. In the mountains it keeps to the valley cut for it.
		const free = joined ? line.length - 3 : line.length;
		for (let k = 0; k < free; k += 3) {
			const x = line[k];
			const y = line[k + 1];
			const loose = 1 - smoothstep(0.04, 0.35, sampleLinear(range, x, y));
			line[k] += loose * (3 * fbm(x / 38, y / 38, seed + 50, 2) + 1.1 * fbm(x / 11, y / 11, seed + 52, 2));
			line[k + 1] += loose * (3 * fbm(x / 38, y / 38, seed + 51, 2) + 1.1 * fbm(x / 11, y / 11, seed + 53, 2));
		}
		const done = smoothLine(line, 2);
		for (let k = 0; k < cells.length - (joined ? 1 : 0); k++) {
			placed.set(cells[k], [done[(lead + k) * 3], done[(lead + k) * 3 + 1]]);
		}
		rivers.push({ points: done });
	}
	return rivers;
}

/** Takes the staircase out of a line that went from cell to cell. The ends stay where they are. */
function smoothLine(pts: Float32Array, passes: number): Float32Array {
	let cur = pts;
	const n = pts.length / 3;
	for (let pass = 0; pass < passes; pass++) {
		const next = cur.slice();
		for (let k = 1; k < n - 1; k++) {
			for (let c = 0; c < 2; c++) {
				next[k * 3 + c] = (cur[(k - 1) * 3 + c] + 2 * cur[k * 3 + c] + cur[(k + 1) * 3 + c]) / 4;
			}
		}
		cur = next;
	}
	return cur;
}
