// Builds on the land wherever a heatmap says people live. The heatmap is a
// picture the same shape as the world: the lighter a spot is against its
// background, the closer the houses stand there. A white patch is a city,
// built with its fields around it, thinning out with distance: the farms
// and villages that feed it are taken as read. A patch too small to be a
// city is a hold, as a lord's seat is: one great building with small
// houses round it, and no lanes or fields of its own.
// Every patch is one or the other. Nothing drawn is passed over.
// A patch drawn in a colour belongs to one of the PEOPLES below, and is
// built their way.
//
// The patches are taken as where the settlements are and how big, not as
// their exact outlines: see grow(). Each settlement is joined by road to
// the ones next to it. A road crosses a river by a bridge of its own
// making, and the sea only where a bridge was drawn for it: see bridges.ts.
//
// Everything is worked out once, in survey cells, so the world's map and a
// region's closer one show the same streets and the same roofs.

import sharp from 'sharp';
import { bridgeParts, shoreToShore, type Span } from './bridges.ts';
import { blur, clamp, distanceTo, fbm, sample, sampleLinear, smoothstep, type Grid } from './fields.ts';
import { AWNINGS, notable, REACH, TASTE, type Kind } from './notable.ts';
import { riverHalfWidth, type View } from './paint.ts';
import type { Survey } from './survey.ts';
import { coastAt, type Terrain } from './terrain.ts';

type RGB = [number, number, number];

export interface People {
	name: string;
	/** The hue it is drawn in on the heatmap, in degrees: from, to. None for plain white. */
	hue?: [number, number];
	/** Roofs where houses stand close, and where they stand apart. */
	roofs: RGB[];
	thatch: RGB[];
	/** The roof of a hall, and of a tower. */
	hall: RGB;
	ground: RGB;
	lane: RGB;
	/** How much of the ground between the houses is trodden bare. */
	bare: number;
	/** Roofs of the better houses at the heart of a town, and the stone they build in. */
	rich: RGB[];
	stone: RGB;
	/** How many of the buildings are round. */
	round: number;
	/** How long a house is for its depth: 0 is square, 1 is a longhouse. */
	long: number;
	size: number;
}

export const PEOPLES: People[] = [
	{
		name: 'common',
		roofs: [
			[178, 94, 62],
			[164, 84, 58],
			[190, 110, 72],
			[150, 86, 60],
			[134, 96, 70],
			[112, 112, 120]
		],
		thatch: [
			[150, 114, 68],
			[134, 100, 60],
			[120, 92, 62]
		],
		hall: [92, 104, 128],
		ground: [188, 170, 130],
		lane: [222, 206, 168],
		bare: 1,
		rich: [
			[96, 108, 132],
			[120, 60, 52],
			[86, 120, 104],
			[196, 150, 80],
			[70, 74, 84]
		],
		stone: [176, 170, 158],
		round: 0,
		long: 1,
		size: 1
	},
	{
		// Elven Territories: pale domes and halls under the trees.
		name: 'elven',
		hue: [80, 160],
		roofs: [
			[232, 232, 214],
			[214, 226, 208],
			[176, 212, 196],
			[150, 196, 186],
			[240, 238, 226]
		],
		thatch: [
			[214, 222, 200],
			[190, 210, 190]
		],
		hall: [246, 244, 232],
		ground: [150, 170, 120],
		lane: [226, 228, 200],
		bare: 0.45,
		rich: [
			[250, 248, 240],
			[160, 206, 200],
			[206, 190, 236],
			[236, 214, 150]
		],
		stone: [228, 228, 214],
		round: 0.6,
		long: 0.5,
		size: 1.05
	},
	{
		// Dragonpeak: black stone and red roofs on the burnt rock of the volcano.
		name: 'dragonpeak',
		hue: [330, 40],
		roofs: [
			[150, 44, 38],
			[128, 36, 34],
			[170, 58, 40],
			[74, 62, 62],
			[96, 50, 46]
		],
		thatch: [
			[110, 56, 48],
			[82, 68, 66]
		],
		hall: [196, 70, 36],
		ground: [98, 86, 82],
		lane: [150, 134, 124],
		bare: 0.9,
		rich: [
			[200, 84, 40],
			[60, 52, 54],
			[176, 40, 40],
			[212, 150, 60]
		],
		stone: [88, 80, 80],
		round: 0.08,
		long: 0.8,
		size: 1.05
	},
	{
		// Tharuz-Khadir: square stone houses under slate and copper.
		name: 'tharuz-khadir',
		hue: [160, 215],
		roofs: [
			[104, 118, 136],
			[88, 102, 122],
			[124, 134, 146],
			[96, 150, 138],
			[150, 112, 76]
		],
		thatch: [
			[124, 130, 136],
			[110, 118, 128]
		],
		hall: [86, 166, 150],
		ground: [176, 172, 164],
		lane: [214, 212, 204],
		bare: 1,
		rich: [
			[84, 170, 152],
			[176, 128, 70],
			[70, 84, 104],
			[200, 196, 186]
		],
		stone: [150, 150, 150],
		round: 0,
		long: 0.15,
		size: 1.15
	}
];

export interface Heat {
	/** 0..1: how closely built. */
	density: Grid;
	/** Whose ground each cell is: an index into PEOPLES. */
	people: Uint8Array;
}

/** Reads a heatmap picture at the survey's size. */
export async function readHeat(file: string, w: number, h: number): Promise<Heat> {
	const px = await sharp(file, { limitInputPixels: false })
		.flatten({ background: '#000000' })
		.resize(w, h, { fit: 'fill' })
		.raw()
		.toBuffer();
	// The background is whatever grey most of the picture is.
	const count = new Uint32Array(256);
	for (let i = 0; i < w * h; i += 7) count[Math.round((px[i * 3] + px[i * 3 + 1] + px[i * 3 + 2]) / 3)]++;
	let paper = 0;
	for (let k = 1; k < 256; k++) if (count[k] > count[paper]) paper = k;
	const floor = paper + 5;

	const density: Grid = { w, h, d: new Float32Array(w * h) };
	const drawn = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) {
		const r = px[i * 3];
		const g = px[i * 3 + 1];
		const b = px[i * 3 + 2];
		const most = Math.max(r, g, b);
		const least = Math.min(r, g, b);
		const vivid = most - least;
		if (vivid > 12) {
			let hue = 0;
			if (most === r) hue = ((g - b) / vivid) * 60;
			else if (most === g) hue = 120 + ((b - r) / vivid) * 60;
			else hue = 240 + ((r - g) / vivid) * 60;
			if (hue < 0) hue += 360;
			for (let k = 1; k < PEOPLES.length; k++) {
				const [from, to] = PEOPLES[k].hue!;
				if (from < to ? hue >= from && hue <= to : hue >= from || hue <= to) drawn[i] = k;
			}
			if (drawn[i]) {
				density.d[i] = Math.max(clamp(vivid / 105), clamp(((r + g + b) / 3 - floor) / (250 - floor)));
				continue;
			}
		}
		density.d[i] = clamp(((r + g + b) / 3 - floor) / (250 - floor));
	}

	// Whose ground a cell is: whoever has drawn most around it. This carries a people out past its patch's edge.
	const people = new Uint8Array(w * h);
	const most = new Float32Array(w * h);
	for (let k = 0; k < PEOPLES.length; k++) {
		const theirs: Grid = { w, h, d: new Float32Array(w * h) };
		for (let i = 0; i < w * h; i++) if (drawn[i] === k) theirs.d[i] = density.d[i];
		const spread = blur(theirs, 7);
		for (let i = 0; i < w * h; i++) {
			if (spread.d[i] > most[i] && spread.d[i] > 0.002) {
				most[i] = spread.d[i];
				people[i] = k;
			}
		}
	}
	return { density, people };
}

export interface Building {
	x: number;
	y: number;
	/** Half its length and half its depth; when round, both are its radius. */
	hl: number;
	hw: number;
	/** The way its length runs. */
	c: number;
	s: number;
	tall: number;
	r: number;
	g: number;
	b: number;
	round: boolean;
	/** A flat roof, or anything else with no ridge to it: a stall's awning, a pond. */
	flat?: boolean;
	/** How brightly it is lit, when that is not to depend on the ground under its middle: a bridge, which has the sea there. */
	sun?: number;
}

/** A piece of ground laid out for something: a garden, a graveyard, a paved yard. */
export interface Plot {
	x: number;
	y: number;
	hl: number;
	hw: number;
	c: number;
	s: number;
	r: number;
	g: number;
	b: number;
	/** Whether a wall runs round it. */
	wall: boolean;
}

export interface Lane {
	ax: number;
	ay: number;
	bx: number;
	by: number;
	half: number;
	people: number;
}

export interface Town {
	w: number;
	h: number;
	/** How built-up the ground is, softened: what clears the woods and bares the earth. */
	clear: Grid;
	people: Uint8Array;
	buildings: Building[];
	lanes: Lane[];
	/** Open squares: x, y, radius, people. */
	squares: [number, number, number, number][];
	plots: Plot[];
	/** How much the cities make themselves felt on the land around: where their fields are. */
	felt: Grid;
	/** Roads between settlements: x, y a point, and for each stretch whether it crosses water. A path is a road half as wide. */
	roads: { points: Float32Array; bridge: Uint8Array; path?: boolean }[];
	/** Ground cleared by hand round the places in `works`. */
	clearings: Clearing[];
}

/**
 * A place built by hand and not read from the heatmap, round something the
 * land already has: a ring of ground cleared about it, buildings on the ring
 * with their fronts to the middle, and a path up to it from a city. In survey cells.
 */
export interface Works {
	name: string;
	x: number;
	y: number;
	/** The ring that is cleared and built on: from this far out from the middle to this far. */
	inner: number;
	outer: number;
	/** A spot in the city the path comes up from. */
	from: [number, number];
}

export interface Clearing {
	x: number;
	y: number;
	inner: number;
	outer: number;
	seed: number;
}

/** How much of the ground at a spot was cleared by hand: all of it inside a clearing's edge, which is nearly a circle, as a thing laid out is. */
function clearedAt(clearings: Clearing[], u: number, v: number, ring = false): number {
	let most = 0;
	for (const c of clearings) {
		if (Math.abs(u - c.x) > c.outer * 1.15 || Math.abs(v - c.y) > c.outer * 1.15) continue;
		const far = Math.hypot(u - c.x, v - c.y);
		const edge = c.outer * (1 + 0.06 * fbm(u / 7, v / 7, c.seed + 61, 2));
		let much = smoothstep(edge + 0.5, edge - 0.5, far);
		// The ground that is trodden is the ring, not what the ring goes round.
		if (ring) much *= smoothstep(c.inner - 0.7, c.inner + 0.3, far);
		most = Math.max(most, much);
	}
	return most;
}

/** A block of houses is about this many cells across. */
const BLOCK = 4.6;

function hash(a: number, b: number, seed: number): number {
	let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(seed, 1442695041);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967296;
}

function dice(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Whether two buildings stand clear of each other. */
function apart(a: Building, b: Building, gap: number): boolean {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const reach = a.hl + a.hw + b.hl + b.hw + gap;
	if (Math.abs(dx) > reach || Math.abs(dy) > reach) return true;
	for (const r of [a, b]) {
		for (let k = 0; k < 2; k++) {
			const ax = k ? -r.s : r.c;
			const ay = k ? r.c : r.s;
			const ra = a.hl * Math.abs(a.c * ax + a.s * ay) + a.hw * Math.abs(-a.s * ax + a.c * ay);
			const rb = b.hl * Math.abs(b.c * ax + b.s * ay) + b.hw * Math.abs(-b.s * ax + b.c * ay);
			if (Math.abs(dx * ax + dy * ay) > ra + rb + gap) return true;
		}
	}
	return false;
}

/**
 * A road the map has markers along: it is laid from each stop to the next,
 * by the easiest way between the two. Stops are in survey cells. A stop two
 * roads share is where they meet, and a stretch two roads share is laid once.
 */
export interface Route {
	name: string;
	stops: { name: string; x: number; y: number }[];
}

/** How far a marked road's stop may stand from walkable ground, or from a city, and still be taken as on it: in cells. */
const NEAR = 12;

/** How near a city a marked road's stop has to stand, to be a way into it: in cells from the city's edge. */
const GATE = 24;

/** A settlement: its heart, whose it is, and the cells it covers. */
interface Spot {
	x: number;
	y: number;
	people: number;
	cells: number[];
	/** How many of its cells are built closely enough to count as town. */
	mass: number;
	/** A city, or else a hold. */
	city: boolean;
}

/**
 * How many closely built cells a patch needs to be a city. Anything less is a hold: one great building
 * at its heart, bigger than any a city has, and small houses round it. A hold has no lanes, no sights
 * and no fields, and one road, from its gate to the nearest road or city.
 */
const CITY = 350;

/** How many cells of a hold's patch there are to each of the houses round it. */
const HOMES = 6;

/** How far a city's fields reach, in cells: they thin out over about twice this from its edge. A bigger city reaches further. */
const FARMS = 28;

/** How hard a way may be, from the end of a bridge no road crosses to the nearest road or city, and still be laid: about this many cells of level ground. */
const SPUR = 300;

/** How much of the ground around a spot the old map drew as mountains, for it to count as being on one. */
const MOUNTAIN = 0.3;

/**
 * Turns the patches as they were drawn into settlements as they grow. A
 * hand draws round, even patches; a town is closest-built at its heart,
 * thins towards its edge, has an outline that wanders, and strews a few
 * houses beyond it. How strongly a patch was drawn still sets how close
 * its houses stand. Patches of two peoples that touch stay two settlements.
 */
function grow(drawn: Grid, people: Uint8Array, seed: number): { density: Grid; core: Float32Array; people: Uint8Array; spots: Spot[] } {
	const { w, h } = drawn;
	const folk = people.slice();
	const halo = blur(drawn, 9);
	// The outline, pulled about: in long bends and in short ones.
	const bent = new Float32Array(w * h);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const i = y * w + x;
			if (halo.d[i] < 0.004) continue;
			const u = x + 0.5;
			const v = y + 0.5;
			const bu = u + 5 * fbm(u / 34, v / 34, seed + 31, 2) + 1.7 * fbm(u / 9, v / 9, seed + 33, 2);
			const bv = v + 5 * fbm(u / 34, v / 34, seed + 32, 2) + 1.7 * fbm(u / 9, v / 9, seed + 34, 2);
			bent[i] = sampleLinear(drawn, bu, bv);
			folk[i] = people[clamp(bv | 0, 0, h - 1) * w + clamp(bu | 0, 0, w - 1)];
		}
	}
	const outside = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) outside[i] = bent[i] >= 0.12 ? 0 : 1;
	// Where two peoples meet is an edge too: each has its own heart.
	const edge = outside.slice();
	for (let y = 1; y < h - 1; y++) {
		for (let x = 1; x < w - 1; x++) {
			const i = y * w + x;
			if (outside[i]) continue;
			for (const j of [i - 1, i + 1, i - w, i + w]) if (!outside[j] && folk[j] !== folk[i]) edge[i] = 1;
		}
	}
	const depth = distanceTo(edge, w, h);

	// Each patch has a heart, the spot deepest inside it. How near the heart a cell is: 1 there, 0 at the edge.
	const core = new Float32Array(w * h);
	const seen = new Uint8Array(w * h);
	const spots: Spot[] = [];
	for (let start = 0; start < w * h; start++) {
		if (outside[start] || seen[start]) continue;
		const patch: number[] = [start];
		seen[start] = 1;
		let heart = start;
		for (let k = 0; k < patch.length; k++) {
			const i = patch[k];
			if (depth[i] > depth[heart]) heart = i;
			const x = i % w;
			for (const j of [i - 1, i + 1, i - w, i + w]) {
				if (j < 0 || j >= w * h || seen[j] || outside[j] || folk[j] !== folk[start] || Math.abs((j % w) - x) > 1) continue;
				seen[j] = 1;
				patch.push(j);
			}
		}
		const hx = heart % w;
		const hy = (heart / w) | 0;
		let far = 1;
		for (const i of patch) far = Math.max(far, Math.hypot((i % w) - hx, ((i / w) | 0) - hy));
		let mass = 0;
		for (const i of patch) {
			const out = Math.hypot((i % w) - hx, ((i / w) | 0) - hy) / far;
			core[i] = (depth[i] / (depth[heart] || 1)) * (0.6 + 0.4 * (1 - out));
			if (Math.pow(bent[i], 0.7) * (0.35 + 0.85 * core[i]) >= 0.5) mass++;
		}
		const city = mass >= CITY;
		spots.push({ x: hx + 0.5, y: hy + 0.5, people: folk[start], cells: patch, mass, city });
		// A hold is not built street by street as a city is, and nothing is strewn around it,
		// so it counts for nothing here: no lanes are laid in it and no fields round it. See settle().
		if (!city) for (const i of patch) bent[i] = 0;
	}
	// Strokes too faint to be a patch at all go the same way.
	for (let i = 0; i < w * h; i++) if (outside[i]) bent[i] = 0;
	const around = blur({ w, h, d: bent }, 9);

	const density: Grid = { w, h, d: new Float32Array(w * h) };
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const i = y * w + x;
			if (around.d[i] < 0.004) continue;
			const u = x + 0.5;
			const v = y + 0.5;
			const c = core[i];
			// Inside the patch: as strongly as it was drawn at the heart, a third of that at the edge, unevenly.
			let inside = Math.pow(bent[i], 0.7) * (0.35 + 0.85 * c);
			inside *= 1 + 0.45 * (1 - c) * fbm(u / 11, v / 11, seed + 35, 3);
			// Around it: houses here and there, fewer the further out.
			const strewn = Math.min(0.42, 0.6 * around.d[i] * (0.35 + 0.65 * (1 + fbm(u / 6, v / 6, seed + 36, 2))));
			density.d[i] = clamp(Math.max(inside, strewn));
		}
	}
	return { density, core, people: folk, spots };
}

export function settle(
	survey: Survey,
	terrain: Terrain,
	heat: Heat,
	seed: number,
	log: (line: string) => void,
	strokes: Span[] = [],
	routes: Route[] = [],
	works: Works[] = []
): Town {
	const { w, h } = survey;
	const { density: D, core, people, spots } = grow(heat.density, heat.people, seed);
	const small = spots.filter((spot) => !spot.city).length;
	log(`${spots.length - small} cities and ${small} holds read from the heatmap`);
	const at = (x: number, y: number) => sampleLinear(D, x, y);
	const cell = (x: number, y: number) => clamp(y | 0, 0, h - 1) * w + clamp(x | 0, 0, w - 1);
	const folk = (x: number, y: number) => people[cell(x, y)];

	// Where the rivers run, with a bank to spare.
	const stream = new Uint8Array(w * h);
	for (const river of terrain.rivers) {
		const p = river.points;
		for (let k = 0; k < p.length / 3 - 1; k++) {
			const flow = p[k * 3 + 5];
			if (flow < 900) continue;
			const reach = riverHalfWidth(flow) * (flow >= 3500 ? 1 : 0.65) + 0.8;
			const ax = p[k * 3];
			const ay = p[k * 3 + 1];
			const dx = p[k * 3 + 3] - ax;
			const dy = p[k * 3 + 4] - ay;
			const len2 = dx * dx + dy * dy || 1e-6;
			for (let y = Math.floor(Math.min(ay, ay + dy) - reach); y <= Math.ceil(Math.max(ay, ay + dy) + reach); y++) {
				for (let x = Math.floor(Math.min(ax, ax + dx) - reach); x <= Math.ceil(Math.max(ax, ax + dx) + reach); x++) {
					if (x < 0 || y < 0 || x >= w || y >= h) continue;
					const t = clamp(((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / len2);
					if (Math.hypot(x + 0.5 - ax - dx * t, y + 0.5 - ay - dy * t) <= reach) stream[y * w + x] = 1;
				}
			}
		}
	}
	const land = (x: number, y: number, margin: number) =>
		coastAt(survey.coast, x, y, seed, 0.125) > margin && sample(survey.lake, x, y) + 0.5 * fbm(x / 6, y / 6, seed + 90, 2) < -margin * 0.7;
	const dry = (x: number, y: number, margin: number) => land(x, y, margin) && !stream[cell(x, y)];
	const bridges = strokes.map((stroke) => shoreToShore(stroke, (x, y) => land(x, y, 0)));

	const buildings: Building[] = [];
	const lanes: Lane[] = [];
	const squares: Town['squares'] = [];

	// Ground kept clear of houses: squares, and what stands on them.
	const kept = new Map<number, [number, number, number][]>();
	const keep = (x: number, y: number, r: number) => {
		for (let j = Math.floor((y - r) / 32); j <= Math.floor((y + r) / 32); j++) {
			for (let i = Math.floor((x - r) / 32); i <= Math.floor((x + r) / 32); i++) {
				const key = j * 4096 + i;
				if (!kept.has(key)) kept.set(key, []);
				kept.get(key)!.push([x, y, r]);
			}
		}
	};
	const isKept = (x: number, y: number, r: number) => {
		const list = kept.get(Math.floor(y / 32) * 4096 + Math.floor(x / 32));
		if (!list) return false;
		for (const [kx, ky, kr] of list) if (Math.hypot(x - kx, y - ky) < kr + r) return true;
		return false;
	};

	const roofOf = (who: People, close: number, roll: () => number): RGB => {
		const from = close < 0.45 && roll() < 0.8 ? who.thatch : roll() < smoothstep(0.5, 1, close) * 0.45 ? who.rich : who.roofs;
		const [r, g, b] = from[Math.floor(roll() * from.length)];
		const shift = (roll() - 0.5) * 22;
		return [r + shift, g + shift * 0.9, b + shift * 0.8];
	};

	// ------------------------------------------------------------ hearts
	// Each city has a heart, the deepest dry spot in it, and a square there. A hold has its keep there.
	const peaks = blur(survey.mountains, 6);
	const plots: Plot[] = [];
	const ends: [number, number][] = [];
	/** Where the holds' roads start from. */
	const seats: [number, number][] = [];
	const towns: { spot: Spot; city: boolean; r: number; roll: () => number }[] = [];
	let lofty = 0;
	for (const spot of spots) {
		let best = -1;
		for (const i of spot.cells) {
			if (best >= 0 && core[i] <= core[best]) continue;
			if (dry((i % w) + 0.5, ((i / w) | 0) + 0.5, 1.5)) best = i;
		}
		if (best < 0) continue;
		spot.x = (best % w) + 0.5;
		spot.y = ((best / w) | 0) + 0.5;
		// No road goes up into the mountains, except to the city of a mountain people.
		const { city } = spot;
		const high = sampleLinear(peaks, spot.x, spot.y) > MOUNTAIN;
		if (high && spot.people === 0) lofty++;
		else (city ? ends : seats).push([spot.x, spot.y]);
		const r = clamp(Math.sqrt(spot.mass) / 24, 1.3, 3.4);
		if (city) {
			squares.push([spot.x, spot.y, r, spot.people]);
			keep(spot.x, spot.y, r + 0.2);
		}
		towns.push({ spot, city, r, roll: dice(Math.floor(hash(best % w, (best / w) | 0, seed + 3) * 4294967296)) });
	}
	log(towns.filter((town) => town.city).length + ' given a square; ' + lofty + ' in the mountains left without a road');

	// ------------------------------------------------------------- roads
	// Roads where the map's markers say they run, and for the rest a road from each city to the ones next to it.
	const roads: Town['roads'] = [];
	const way = new Uint8Array(w * h);
	{
		const gw = w >> 1;
		const gh = h >> 1;

		// The way is found over a grid of every second cell: round the hills, over as few rivers as will do.
		const walk = new Int8Array(gw * gh);
		// A bridge is a row of cells over the water that can be walked too: which bridge's, counted from one.
		// It is stepped onto and off at its two ends only, and those are kept as the exact spots the bridge ends at.
		const deck = new Uint16Array(gw * gh);
		const gate = new Map<number, [number, number]>();
		const crossed = new Uint8Array(bridges.length);
		const at = (x: number, y: number) => clamp(Math.floor(y / 2), 0, gh - 1) * gw + clamp(Math.floor(x / 2), 0, gw - 1);
		bridges.forEach(({ ax, ay, bx, by }, b) => {
			const far = Math.hypot(bx - ax, by - ay);
			for (let t = 0; t <= far; t += 0.5) {
				const x = ax + ((bx - ax) * t) / (far || 1);
				const y = ay + ((by - ay) * t) / (far || 1);
				if (!deck[at(x, y)]) deck[at(x, y)] = b + 1;
				// Houses keep off it, as they do off a road.
				way[cell(x, y)] = 1;
			}
			deck[at(ax, ay)] = deck[at(bx, by)] = b + 1;
			gate.set(at(ax, ay), [ax, ay]);
			gate.set(at(bx, by), [bx, by]);
		});
		const open = (n: number) => {
			if (deck[n]) return true;
			if (!walk[n]) walk[n] = land((n % gw) * 2 + 1, ((n / gw) | 0) * 2 + 1, 0.5) ? 1 : -1;
			return walk[n] > 0;
		};
		const onto = (a: number, b: number) => deck[a] === deck[b] || ((!deck[a] || gate.has(a)) && (!deck[b] || gate.has(b)));
		const under = (n: number) => (((n / gw) | 0) * 2 + 1) * w + (n % gw) * 2 + 1;
		const trod = new Uint8Array(gw * gh);
		const high = terrain.height.d;
		const joins = new Map<number, number[]>();
		const join = (a: number, b: number) => {
			if (!joins.has(a)) joins.set(a, []);
			if (!joins.get(a)!.includes(b)) joins.get(a)!.push(b);
		};
		// Where the roads of the cities and the holds start from.
		const hub = new Uint8Array(gw * gh);
		for (const [x, y] of [...ends, ...seats]) hub[at(x, y)] = 1;
		/**
		 * Lays a road along the easiest way from one spot to another, unless that way costs more than `most`.
		 * With no other spot given, the first is a hold or the end of a bridge, and the road goes from there
		 * to the nearest road, city or hold: from a bridge's end, by any way but over that bridge.
		 * `room` is how far beyond the two spots the way may wander. With `roads`, a city or a hold is no place to stop: only a road is.
		 */
		/** How much easier the going is along a road already laid. */
		let follow = 0.4;
		/** While set, every cell a road is first laid over is noted in it. */
		let fresh: Uint8Array | null = null;
		const lay =(sx: number, sy: number, most: number, to: [number, number] | null, room = to ? 70 : 100, roads = false): boolean => {
			const [tx, ty] = to ?? [sx, sy];
			const x0 = Math.max(0, Math.floor((Math.min(sx, tx) - room) / 2));
			const x1 = Math.min(gw - 1, Math.ceil((Math.max(sx, tx) + room) / 2));
			const y0 = Math.max(0, Math.floor((Math.min(sy, ty) - room) / 2));
			const y1 = Math.min(gh - 1, Math.ceil((Math.max(sy, ty) + room) / 2));
			const bw = x1 - x0 + 1;
			const bh = y1 - y0 + 1;
			const cost = new Float32Array(bw * bh).fill(Infinity);
			const from = new Int32Array(bw * bh).fill(-1);
			const start = (clamp(Math.floor(sy / 2), y0, y1) - y0) * bw + clamp(Math.floor(sx / 2), x0, x1) - x0;
			let goal = (clamp(Math.floor(ty / 2), y0, y1) - y0) * bw + clamp(Math.floor(tx / 2), x0, x1) - x0;
			const shun = to ? 0 : deck[at(sx, sy)];
			const gx = goal % bw;
			const gy = (goal / bw) | 0;
			const left = (n: number) => (to ? 0.8 * Math.hypot((n % bw) - gx, ((n / bw) | 0) - gy) : 0);
			// A heap of the places still to look from, the most promising on top.
			const heapN: number[] = [];
			const heapF: number[] = [];
			const push = (n: number, f: number) => {
				let k = heapN.length;
				heapN.push(n);
				heapF.push(f);
				while (k > 0) {
					const up = (k - 1) >> 1;
					if (heapF[up] <= f) break;
					heapN[k] = heapN[up];
					heapF[k] = heapF[up];
					k = up;
				}
				heapN[k] = n;
				heapF[k] = f;
			};
			const pop = (): number => {
				const top = heapN[0];
				const n = heapN.pop()!;
				const f = heapF.pop()!;
				const size = heapN.length;
				if (size) {
					let k = 0;
					for (;;) {
						let down = 2 * k + 1;
						if (down >= size) break;
						if (down + 1 < size && heapF[down + 1] < heapF[down]) down++;
						if (heapF[down] >= f) break;
						heapN[k] = heapN[down];
						heapF[k] = heapF[down];
						k = down;
					}
					heapN[k] = n;
					heapF[k] = f;
				}
				return top;
			};
			cost[start] = 0;
			push(start, left(start));
			const settled = new Uint8Array(bw * bh);
			let found = false;
			while (heapN.length) {
				const n = pop();
				if (settled[n]) continue;
				settled[n] = 1;
				const lx = n % bw;
				const ly = (n / bw) | 0;
				const G = (ly + y0) * gw + lx + x0;
				if (to ? n === goal : n !== start && (trod[G] || (hub[G] && !roads))) {
					goal = n;
					found = true;
					break;
				}
				const cg = under(G);
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						const mx = lx + dx;
						const my = ly + dy;
						if ((!dx && !dy) || mx < 0 || my < 0 || mx >= bw || my >= bh) continue;
						const m = my * bw + mx;
						if (settled[m]) continue;
						const N = (my + y0) * gw + mx + x0;
						if (!open(N) || !onto(G, N) || (shun && deck[N] === shun)) continue;
						const cn = under(N);
						const len = dx && dy ? 2.83 : 2;
						const rise = Math.abs(high[cn] - high[cg]) / len;
						let step = len * (1 + Math.min(30, (rise / 0.004) ** 2));
						if (stream[cn]) step += stream[cg] ? len * 2 : 14;
						// Along a bridge the going is level and easy: that is what it was built for.
						if (deck[N] && deck[N] === deck[G]) step = len * 0.6;
						else if (trod[N]) step *= follow;
						else if (D.d[cn] > 0.3) step *= 0.8;
						if (cost[n] + step < cost[m]) {
							cost[m] = cost[n] + step;
							from[m] = n;
							push(m, cost[m] + left(m));
						}
					}
				}
			}
			// No way by land, or one so hard nobody would build it.
			if (!found || cost[goal] > most) return false;
			for (let n = goal; from[n] >= 0; n = from[n]) {
				const A = (((n / bw) | 0) + y0) * gw + (n % bw) + x0;
				const B = (((from[n] / bw) | 0) + y0) * gw + (from[n] % bw) + x0;
				if (fresh) {
					if (!trod[A]) fresh[A] = 1;
					if (!trod[B]) fresh[B] = 1;
				}
				trod[A] = trod[B] = 1;
				// The bridge itself is the road over the water: no line is drawn along it.
				if (deck[A] && deck[A] === deck[B]) {
					crossed[deck[A] - 1] = 1;
					continue;
				}
				join(A, B);
				join(B, A);
			}
			return true;
		};
		// The roads the map has markers along come first, and are laid however hard the way is:
		// somebody did build them. Every other road then follows them where it can.
		if (routes.length) {
			// Which city each cell is part of, counted from one.
			const part = new Uint16Array(w * h);
			towns.forEach(({ spot, city }, k) => {
				if (city) for (const i of spot.cells) part[i] = k + 1;
			});
			// A marker is put down by eye: one in the shallows, or just outside a town, is meant for the shore and the town.
			const stand = (x: number, y: number): [number, number] | null => {
				let best: [number, number] | null = null;
				let least = NEAR + 1;
				const reach = Math.ceil(NEAR / 2);
				for (let dy = -reach; dy <= reach; dy++) {
					for (let dx = -reach; dx <= reach; dx++) {
						const gx = Math.floor(x / 2) + dx;
						const gy = Math.floor(y / 2) + dy;
						if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) continue;
						const n = gy * gw + gx;
						const far = Math.hypot(gx * 2 + 1 - x, gy * 2 + 1 - y);
						if (far >= least || (deck[n] && !gate.has(n)) || !open(n)) continue;
						least = far;
						best = [gx * 2 + 1, gy * 2 + 1];
					}
				}
				return best;
			};
			const cityAt = (x: number, y: number): number => {
				let best = 0;
				let least = GATE + 1;
				for (let dy = -GATE; dy <= GATE; dy++) {
					for (let dx = -GATE; dx <= GATE; dx++) {
						const far = Math.hypot(dx, dy);
						const px = Math.floor(x) + dx;
						const py = Math.floor(y) + dy;
						if (far >= least || px < 0 || py < 0 || px >= w || py >= h || !part[py * w + px]) continue;
						least = far;
						best = part[py * w + px];
					}
				}
				return best;
			};
			const stood = new Map<string, [number, number] | null>();
			const done = new Set<string>();
			let stretches = 0;
			let length = 0;
			for (const route of routes) {
				for (const stop of route.stops) {
					if (stood.has(stop.name)) continue;
					stood.set(stop.name, stand(stop.x, stop.y));
					if (!stood.get(stop.name)) log(`${route.name}: ${stop.name} stands in the water, and no road comes to it`);
				}
				for (let k = 0; k < route.stops.length - 1; k++) {
					const a = route.stops[k].name;
					const b = route.stops[k + 1].name;
					const A = stood.get(a);
					const B = stood.get(b);
					if (!A || !B || done.has(a + '\n' + b)) continue;
					done.add(a + '\n' + b);
					done.add(b + '\n' + a);
					// Round a bay or a mountain if it has to: first looked for nearby, then far and wide.
					follow = 0.85;
					const found = lay(A[0], A[1], Infinity, B, 120) || lay(A[0], A[1], Infinity, B, 500);
					follow = 0.4;
					if (found) {
						stretches++;
						length += Math.hypot(A[0] - B[0], A[1] - B[1]);
					} else log(`${route.name}: no way by land from ${a} to ${b}`);
				}
			}
			// A stop in a city, or at its gate, is where the road comes into it: from there it goes on to the square.
			// A city with stops on two sides of it has two roads in.
			let entered = 0;
			const into = new Set<number>();
			for (const stop of stood.values()) {
				if (!stop) continue;
				const k = cityAt(stop[0], stop[1]);
				if (!k) continue;
				const { spot } = towns[k - 1];
				if (lay(stop[0], stop[1], Infinity, [spot.x, spot.y], 120)) {
					entered++;
					into.add(k);
				}
			}
			// A city no stop stands by, with a marked road within reach, is joined to it as a hold would be.
			let strays = 0;
			for (const [x, y] of ends) if (!trod[at(x, y)] && lay(x, y, SPUR, null, SPUR / 2, true)) strays++;
			log(
				`${routes.length} marked roads: ${stretches} stretches laid from stop to stop, ${Math.round(length)} cells as the crow flies; ` +
					`${into.size} cities entered by ${entered} ways, ${strays} more joined to the nearest marked road`
			);
		}

		// Then a road from each city no marked road came to, to the ones next to it: two are next to each other
		// when no third lies between them. A city on a marked road has the roads it was given, and no others.
		const lone = ends.map(([x, y]) => !trod[at(x, y)]);
		const links: [number, number, number][] = [];
		for (let a = 0; a < ends.length; a++) {
			for (let b = a + 1; b < ends.length; b++) {
				if (!lone[a] || !lone[b]) continue;
				const d = Math.hypot(ends[a][0] - ends[b][0], ends[a][1] - ends[b][1]);
				if (d > 420) continue;
				let between = false;
				for (let c = 0; c < ends.length && !between; c++) {
					if (c === a || c === b || !lone[c]) continue;
					between = Math.hypot(ends[c][0] - ends[a][0], ends[c][1] - ends[a][1]) < d && Math.hypot(ends[c][0] - ends[b][0], ends[c][1] - ends[b][1]) < d;
				}
				if (!between) links.push([d, a, b]);
			}
		}
		// The short ones first: a longer road then follows them where it can.
		links.sort((p, q) => p[0] - q[0]);
		let laid = 0;
		for (const [far, a, b] of links) if (lay(ends[a][0], ends[a][1], far * 9, ends[b])) laid++;
		// A hold is no stop on the way from one city to the next: it has a road of its own,
		// to the nearest road or city, over a bridge if that is the way.
		let seated = 0;
		for (const [x, y] of seats) if (trod[at(x, y)] || lay(x, y, SPUR, null)) seated++;
		if (seats.length) log(`${seated} of ${seats.length} holds joined to the roads`);
		// A bridge that no road between two cities came to cross is still on the way to somewhere:
		// each end of it is joined to the nearest road or city, if there is one within reach.
		let led = 0;
		bridges.forEach(({ ax, ay, bx, by }, b) => {
			if (crossed[b]) return;
			let joined = 0;
			if (trod[at(ax, ay)] || lay(ax, ay, SPUR, null)) joined++;
			if (trod[at(bx, by)] || lay(bx, by, SPUR, null)) joined++;
			if (joined) led++;
		});
		if (bridges.length) {
			const over = crossed.reduce((sum, c) => sum + c, 0);
			log(`${bridges.length} bridges over the sea: ${over} with a road over them, ${led} more joined to the roads`);
		}
		// Last of all, so that no other road is laid any differently for them: a path up to each place
		// built by hand, from the square of its city to the edge of its ring on the side the city lies.
		const footway = new Uint8Array(gw * gh);
		for (const site of works) {
			let city: Spot | null = null;
			for (const town of towns) {
				if (!town.city) continue;
				const far = Math.hypot(town.spot.x - site.from[0], town.spot.y - site.from[1]);
				if (!city || far < Math.hypot(city.x - site.from[0], city.y - site.from[1])) city = town.spot;
			}
			if (!city) continue;
			const far = Math.hypot(city.x - site.x, city.y - site.y) || 1;
			fresh = footway;
			const up = lay(site.x + ((city.x - site.x) / far) * (site.inner + 0.5), site.y + ((city.y - site.y) / far) * (site.inner + 0.5), Infinity, [city.x, city.y], 120);
			fresh = null;
			log(up ? `${site.name}: a path laid up to it, ${Math.round(far)} cells as the crow flies` : `${site.name}: no way up to it by land`);
		}

		// What was trodden is a web. Each stretch of it between two forks becomes one smooth line.
		// A road comes to a bridge at the very spot the bridge ends, and stops there.
		const where = (n: number): [number, number] => {
			if (gate.has(n)) return gate.get(n)!;
			const x = (n % gw) * 2 + 1;
			const y = ((n / gw) | 0) * 2 + 1;
			return [x + 0.9 * fbm(x / 7, y / 7, seed + 51, 2), y + 0.9 * fbm(x / 7, y / 7, seed + 52, 2)];
		};
		const done = new Set<number>();
		const key = (a: number, b: number) => {
			const lo = Math.min(a, b);
			const d = Math.max(a, b) - lo;
			return lo * 4 + (d === 1 ? 0 : d === gw - 1 ? 1 : d === gw ? 2 : 3);
		};
		let length = 0;
		const stretch = (a: number, b: number) => {
			const chain = [a, b];
			done.add(key(a, b));
			let prev = a;
			let cur = b;
			while (joins.get(cur)!.length === 2 && !gate.has(cur)) {
				const [p, q] = joins.get(cur)!;
				const next = p === prev ? q : p;
				if (done.has(key(cur, next))) break;
				done.add(key(cur, next));
				chain.push(next);
				prev = cur;
				cur = next;
			}
			let pts: number[] = [];
			for (let k = 0; k < chain.length; k++) if (k % 3 === 0 || k === chain.length - 1) pts.push(...where(chain[k]));
			for (let pass = 0; pass < 2; pass++) {
				const next = [pts[0], pts[1]];
				for (let k = 0; k < pts.length / 2 - 1; k++) {
					const ax = pts[k * 2];
					const ay = pts[k * 2 + 1];
					const bx = pts[k * 2 + 2];
					const by = pts[k * 2 + 3];
					next.push(ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25, ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75);
				}
				next.push(pts[pts.length - 2], pts[pts.length - 1]);
				pts = next;
			}
			const count = pts.length / 2;
			const bridge = new Uint8Array(count - 1);
			for (let k = 0; k < count - 1; k++) {
				const ax = pts[k * 2];
				const ay = pts[k * 2 + 1];
				const bx = pts[k * 2 + 2];
				const by = pts[k * 2 + 3];
				const far = Math.hypot(bx - ax, by - ay);
				length += far;
				bridge[k] = stream[cell((ax + bx) / 2, (ay + by) / 2)];
				// Houses keep off it.
				for (let t = 0; t <= far; t += 0.5) {
					const x = ax + ((bx - ax) * t) / (far || 1);
					const y = ay + ((by - ay) * t) / (far || 1);
					for (const [ox, oy] of [
						[0, 0],
						[0.7, 0],
						[-0.7, 0],
						[0, 0.7],
						[0, -0.7]
					]) {
						way[cell(x + ox, y + oy)] = 1;
					}
				}
			}
			// A stretch nothing but a path was laid along is a path.
			const path = chain.slice(1, -1).every((n) => footway[n]) && (footway[chain[0]] === 1 || footway[chain[chain.length - 1]] === 1);
			roads.push({ points: Float32Array.from(pts), bridge, path });
		};
		for (const [n, list] of joins) if (list.length !== 2 || gate.has(n)) for (const m of list) if (!done.has(key(n, m))) stretch(n, m);
		for (const [n, list] of joins) for (const m of list) if (!done.has(key(n, m))) stretch(n, m);
		log(`${laid} roads laid between neighbours, ${Math.round(length)} cells of them`);
	}

	// ------------------------------------------------------ town centres
	// What a town has besides houses, on and around its square. See notable.ts.
	const free = (x: number, y: number, reach: number) => {
		if (isKept(x, y, reach + 0.6) || !dry(x, y, 1.5) || way[cell(x, y)]) return false;
		for (let k = 0; k < 12; k++) {
			const a = (k / 12) * Math.PI * 2;
			for (const far of [0.55, 1]) {
				const px = x + Math.cos(a) * reach * far;
				const py = y + Math.sin(a) * reach * far;
				if (way[cell(px, py)] || (far === 1 && !dry(px, py, 1.2))) return false;
			}
		}
		return true;
	};
	let sights = 0;
	for (const { spot, city, r, roll } of towns) {
		const who = PEOPLES[spot.people];
		const grand = spot.mass > 2500;
		const { x, y } = spot;

		if (!city) {
			// A hold: one great building at the heart, its gate towards the road that comes to it.
			let turn = roll() * Math.PI * 2;
			const first = Math.floor(roll() * 48);
			seek: for (const far of [3.2, 4, 4.8]) {
				for (let k = 0; k < 48; k++) {
					const a = ((first + k) / 48) * Math.PI * 2;
					if (!way[cell(x + Math.cos(a) * far, y + Math.sin(a) * far)]) continue;
					turn = a - Math.PI / 2;
					break seek;
				}
			}
			const made = notable('hold', x, y, turn, who, roll);
			buildings.push(...made.buildings);
			plots.push(...made.plots);
			keep(x, y, made.reach);
			// Small houses round it, as far as the patch reaches, each turned to face it. No lanes
			// run between them: the one road is the way in and the way out.
			const round: Building[] = [];
			const want = Math.round(spot.cells.length / HOMES);
			for (let tries = 0; round.length < want && tries < want * 30; tries++) {
				const i = spot.cells[Math.floor(roll() * spot.cells.length)];
				const hx = (i % w) + roll();
				const hy = ((i / w) | 0) + roll();
				if (Math.hypot(hx - x, hy - y) < made.reach + 0.4) continue;
				const facing = Math.atan2(hy - y, hx - x) + Math.PI / 2 + (roll() - 0.5) * 0.8;
				const big = who.size * 0.75;
				let hw = (0.33 + 0.14 * roll()) * big;
				let hl = (0.5 + 0.34 * roll()) * big;
				hl = hw * 1.05 + (hl - hw * 1.05) * who.long;
				if (roll() < who.round) hl = hw = (hl + hw) * 0.5;
				const [r, g, b] = roofOf(who, 0.25 + 0.5 * roll(), roll);
				const c = Math.cos(facing);
				const s = Math.sin(facing);
				const home: Building = { x: hx, y: hy, hl, hw, c, s, tall: 0.26 + 0.2 * roll(), r, g, b, round: hl === hw };
				if (!dry(hx, hy, 1.5) || way[cell(hx, hy)] || way[cell(hx + c * hl, hy + s * hl)] || way[cell(hx - c * hl, hy - s * hl)]) continue;
				if (round.some((other) => !apart(home, other, 0.3))) continue;
				round.push(home);
				buildings.push(home);
			}
			continue;
		}

		// The square: something to look at in the middle, stalls round it, and the hall on a side no road comes in by.
		buildings.push({ x, y, hl: 0.38, hw: 0.38, c: 1, s: 0, tall: 0.6, r: who.stone[0], g: who.stone[1], b: who.stone[2], round: true, flat: true });
		for (let k = 0, n = Math.round(r * 3.5); k < n; k++) {
			const a = ((k + roll() * 0.5) / n) * Math.PI * 2;
			const sx = x + Math.cos(a) * r * 0.66;
			const sy = y + Math.sin(a) * r * 0.66;
			if (way[cell(sx, sy)]) continue;
			const [ar, ag, ab] = AWNINGS[Math.floor(roll() * AWNINGS.length)];
			buildings.push({ x: sx, y: sy, hl: 0.27, hw: 0.19, c: -Math.sin(a), s: Math.cos(a), tall: 0.14, r: ar, g: ag, b: ab, round: false, flat: true });
		}
		const first = Math.floor(roll() * 8);
		for (let k = 0; k < 8; k++) {
			const turn = ((first + k) / 8) * Math.PI * 2;
			const hl = r * (who.long > 0.4 ? 1.05 : 0.8);
			const hw = r * (who.long > 0.4 ? 0.55 : 0.8);
			const round = who.round > 0.5;
			const hx = x + Math.sin(turn) * (r + hw + 0.25);
			const hy = y - Math.cos(turn) * (r + hw + 0.25);
			const ex = Math.cos(turn) * hl;
			const ey = Math.sin(turn) * hl;
			if (!dry(hx, hy, 1.5) || way[cell(hx, hy)] || way[cell(hx + ex, hy + ey)] || way[cell(hx - ex, hy - ey)]) continue;
			const [hr, hg, hb] = who.hall;
			buildings.push({ x: hx, y: hy, hl: round ? hw * 1.15 : hl, hw: round ? hw * 1.15 : hw, c: Math.cos(turn), s: Math.sin(turn), tall: grand ? 1.1 : 0.75, r: hr, g: hg, b: hb, round });
			keep(hx, hy, Math.max(hl, hw) + 0.3);
			if (grand) {
				// A tower at one end of it.
				const tx = hx + Math.cos(turn) * (hl + 0.55);
				const ty = hy + Math.sin(turn) * (hl + 0.55);
				buildings.push({ x: tx, y: ty, hl: 0.5, hw: 0.5, c: 1, s: 0, tall: 2, r: hr * 0.86, g: hg * 0.86, b: hb * 0.86, round: true });
				keep(tx, ty, 0.8);
			}
			break;
		}

		// Then the sights of the town, the more of them the bigger it is, each where its houses stand close.
		const want = clamp(Math.round(spot.mass / 380), 1, 40);
		const taste = TASTE[who.name];
		const kinds = Object.keys(taste) as Kind[];
		const built: Partial<Record<Kind, number>> = {};
		// A city has one keep, and a very big one an arena.
		const first2: Kind[] = [];
		if (grand && who.name !== 'elven') first2.push('keep');
		if (spot.mass > 7000 && who.round < 0.5) first2.push('arena');
		for (let k = 0, tries = 0; k < want && tries < want * 60; tries++) {
			if (first2.length && tries > 150) first2.shift();
			const i = spot.cells[Math.floor(roll() * spot.cells.length)];
			if (roll() > smoothstep(0.5, 1, D.d[i])) continue;
			let kind = first2[0];
			if (!kind) {
				// Whatever this people likes to build, and less of what the town already has.
				let total = 0;
				for (const one of kinds) total += taste[one]! / (1 + (built[one] ?? 0));
				let pick = roll() * total;
				kind = kinds[0];
				for (const one of kinds) {
					pick -= taste[one]! / (1 + (built[one] ?? 0));
					if (pick <= 0) {
						kind = one;
						break;
					}
				}
			}
			const nx = (i % w) + 0.5;
			const ny = ((i / w) | 0) + 0.5;
			if (!free(nx, ny, REACH[kind])) continue;
			const made = notable(kind, nx, ny, roll() * Math.PI * 2, who, roll);
			buildings.push(...made.buildings);
			plots.push(...made.plots);
			keep(nx, ny, made.reach);
			if (first2[0] === kind) first2.shift();
			built[kind] = (built[kind] ?? 0) + 1;
			sights++;
			k++;
		}
	}
	log(sights + ' sights raised in them');

	// ------------------------------------------------------ built by hand
	// A ring of cleared ground round each place in `works`: the big buildings a crowd needs, spaced
	// evenly round it, and houses between them. Every one has its front to the middle.
	const clearings: Clearing[] = [];
	for (const site of works) {
		const roll = dice(Math.floor(hash(site.x | 0, site.y | 0, seed + 5) * 4294967296));
		const who = PEOPLES[folk(site.x, site.y)];
		clearings.push({ x: site.x, y: site.y, inner: site.inner, outer: site.outer, seed });
		const deep = site.outer - site.inner;
		const mid = site.inner + deep * 0.52;
		const kinds: Kind[] = ['inn', 'stores', 'temple', 'inn', 'guildhall', 'market', 'stores'];
		const count = Math.max(3, Math.floor((2 * Math.PI * mid) / 10));
		const first = roll() * Math.PI * 2;
		let halls = 0;
		for (let k = 0; k < count; k++) {
			const kind = kinds[k % kinds.length];
			for (let tries = 0; tries < 8; tries++) {
				const a = first + ((k + (roll() - 0.5) * 0.6) / count) * Math.PI * 2;
				const far = mid + (roll() - 0.5) * 1;
				const nx = site.x + Math.cos(a) * far;
				const ny = site.y + Math.sin(a) * far;
				if (!free(nx, ny, REACH[kind])) continue;
				const made = notable(kind, nx, ny, a + Math.PI / 2, who, roll);
				buildings.push(...made.buildings);
				plots.push(...made.plots);
				keep(nx, ny, made.reach);
				halls++;
				break;
			}
		}
		const homes: Building[] = [];
		const want = Math.round((Math.PI * (site.outer ** 2 - site.inner ** 2)) / 12);
		const near = site.inner + 0.9;
		const out = site.outer * 0.94 - 0.9;
		for (let tries = 0; homes.length < want && tries < want * 40; tries++) {
			const a = roll() * Math.PI * 2;
			const far = Math.sqrt(near * near + roll() * (out * out - near * near));
			const hx = site.x + Math.cos(a) * far;
			const hy = site.y + Math.sin(a) * far;
			const facing = a + Math.PI / 2 + (roll() - 0.5) * 0.5;
			const big = who.size * 0.8;
			let hw = (0.33 + 0.14 * roll()) * big;
			let hl = (0.5 + 0.34 * roll()) * big;
			hl = hw * 1.05 + (hl - hw * 1.05) * who.long;
			if (roll() < who.round) hl = hw = (hl + hw) * 0.5;
			const [r, g, b] = roofOf(who, 0.4 + 0.5 * roll(), roll);
			const c = Math.cos(facing);
			const s = Math.sin(facing);
			const home: Building = { x: hx, y: hy, hl, hw, c, s, tall: 0.26 + 0.2 * roll(), r, g, b, round: hl === hw };
			if (isKept(hx, hy, hl + 0.3) || !dry(hx, hy, 1.5) || way[cell(hx, hy)] || way[cell(hx + c * hl, hy + s * hl)] || way[cell(hx - c * hl, hy - s * hl)]) continue;
			if (homes.some((other) => !apart(home, other, 0.35))) continue;
			homes.push(home);
			buildings.push(home);
		}
		log(`${site.name}: ${halls} halls and ${homes.length} houses built round it`);
	}

	// ------------------------------------------------------------ blocks
	// The ground is cut into blocks, one around each of a scatter of points, with lanes where two blocks meet.
	const cols = Math.ceil(w / BLOCK);
	const rows = Math.ceil(h / BLOCK);
	const lived = new Uint8Array(cols * rows);
	for (let i = 0; i < w * h; i++) {
		if (D.d[i] > 0.06) lived[Math.floor(((i / w) | 0) / BLOCK) * cols + Math.floor((i % w) / BLOCK)] = 1;
	}
	const worth = (i: number, j: number) => {
		for (let b = j - 1; b <= j + 1; b++) {
			for (let a = i - 1; a <= i + 1; a++) if (a >= 0 && b >= 0 && a < cols && b < rows && lived[b * cols + a]) return true;
		}
		return false;
	};
	const spot = (i: number, j: number): [number, number] => {
		const x = (i + 0.5 + 0.66 * (hash(i, j, seed + 11) - 0.5)) * BLOCK;
		const y = (j + 0.5 + 0.66 * (hash(i, j, seed + 12) - 0.5)) * BLOCK;
		// Bent a little over a longer distance, so streets don't run in rows.
		return [x + 2.4 * fbm(x / 38, y / 38, seed + 21, 2), y + 2.4 * fbm(x / 38, y / 38, seed + 22, 2)];
	};

	for (let j = 0; j < rows; j++) {
		for (let i = 0; i < cols; i++) {
			if (!worth(i, j)) continue;
			const self = j * cols + i;
			const [sx, sy] = spot(i, j);
			const reach = 2.4 * BLOCK;
			let px = [sx - reach, sx + reach, sx + reach, sx - reach];
			let py = [sy - reach, sy - reach, sy + reach, sy + reach];
			let tag = [-1, -1, -1, -1];
			for (let b = j - 2; b <= j + 2; b++) {
				for (let a = i - 2; a <= i + 2; a++) {
					if (a === i && b === j) continue;
					const [nx, ny] = spot(a, b);
					const mx = (sx + nx) / 2;
					const my = (sy + ny) / 2;
					const dx = nx - sx;
					const dy = ny - sy;
					const other = a >= 0 && b >= 0 && a < cols && b < rows ? b * cols + a : -2;
					const qx: number[] = [];
					const qy: number[] = [];
					const qt: number[] = [];
					for (let k = 0; k < px.length; k++) {
						const k2 = (k + 1) % px.length;
						const da = (px[k] - mx) * dx + (py[k] - my) * dy;
						const db = (px[k2] - mx) * dx + (py[k2] - my) * dy;
						if (da <= 0) {
							qx.push(px[k]);
							qy.push(py[k]);
							qt.push(tag[k]);
						}
						if (da <= 0 !== db <= 0) {
							const t = da / (da - db);
							qx.push(px[k] + (px[k2] - px[k]) * t);
							qy.push(py[k] + (py[k2] - py[k]) * t);
							// Leaving, the next side runs along the cut; coming back in, the rest of this side.
							qt.push(da <= 0 ? other : tag[k]);
						}
					}
					px = qx;
					py = qy;
					tag = qt;
					if (px.length < 3) break;
				}
				if (px.length < 3) break;
			}
			if (px.length < 3) continue;

			const roll = dice(Math.floor(hash(i, j, seed + 13) * 4294967296));
			const sides = px.length;
			// Each side: where it starts, the way it runs, the way into the block, how long.
			const side: [number, number, number, number, number, number, number][] = [];
			for (let k = 0; k < sides; k++) {
				const k2 = (k + 1) % sides;
				const len = Math.hypot(px[k2] - px[k], py[k2] - py[k]);
				const ux = (px[k2] - px[k]) / (len || 1);
				const uy = (py[k2] - py[k]) / (len || 1);
				let nx = -uy;
				let ny = ux;
				if ((sx - px[k]) * nx + (sy - py[k]) * ny < 0) {
					nx = -nx;
					ny = -ny;
				}
				side.push([px[k], py[k], ux, uy, nx, ny, len]);
			}
			const inside = (x: number, y: number, inset: number) => {
				for (const [ax, ay, , , nx, ny] of side) if ((x - ax) * nx + (y - ay) * ny < inset) return false;
				return true;
			};

			const here: Building[] = [];
			const place = (bld: Building, inset: number, mate?: Building): boolean => {
				const { x, y, hl, hw, c, s } = bld;
				if (isKept(x, y, Math.max(hl, hw) * 0.8)) return false;
				for (const [a, b] of [
					[1, 1],
					[1, -1],
					[-1, 1],
					[-1, -1]
				]) {
					if (!inside(x + c * hl * a - s * hw * b, y + s * hl * a + c * hw * b, inset)) return false;
				}
				if (!dry(x, y, 1.5) || !dry(x + c * hl, y + s * hl, 1.3) || !dry(x - c * hl, y - s * hl, 1.3)) return false;
				if (way[cell(x, y)] || way[cell(x + c * hl, y + s * hl)] || way[cell(x - c * hl, y - s * hl)]) return false;
				for (const other of here) if (other !== mate && !apart(bld, other, 0.07)) return false;
				here.push(bld);
				buildings.push(bld);
				return true;
			};
			const house = (x: number, y: number, ux: number, uy: number, close: number, small: number): Building => {
				const who = PEOPLES[folk(x, y)];
				// The biggest houses stand at the heart of a town.
				const grand = smoothstep(0.5, 1, close);
				// And no two of them alike: some half as big again, some under flat stone roofs.
				const big = who.size * small * (0.8 + 0.6 * grand) * (1 + grand * (roll() - 0.4) * 0.7);
				const flat = roll() < grand * 0.1;
				let hw = (0.33 + 0.14 * roll()) * big;
				let hl = (0.5 + 0.34 * roll()) * big;
				hl = hw * 1.05 + (hl - hw * 1.05) * who.long;
				const tone = 0.88 + 0.24 * roll();
				const [r, g, b] = flat ? [who.stone[0] * tone, who.stone[1] * tone, who.stone[2] * tone] : roofOf(who, close, roll);
				const round = roll() < who.round;
				if (round) hl = hw = (hl + hw) * 0.5;
				return { x, y, hl, hw, c: ux, s: uy, tall: 0.26 + 0.2 * roll() + 0.5 * grand, r, g, b, round, flat };
			};
			// A house at the heart of a town may have a wing built out behind it.
			const wing = (main: Building, nx: number, ny: number, close: number) => {
				if (main.round || roll() > smoothstep(0.5, 1, close) * 0.4) return;
				const hl = main.hw * (0.9 + 0.5 * roll());
				const hw = main.hw * (0.75 + 0.2 * roll());
				const end = (roll() < 0.5 ? -1 : 1) * (main.hl - hw);
				const out = main.hw + hl * 0.7;
				place({ ...main, hl, hw, c: -main.s, s: main.c, x: main.x + main.c * end + nx * out, y: main.y + main.s * end + ny * out }, 0.1, main);
			};

			for (let k = 0; k < sides; k++) {
				const [ax, ay, ux, uy, nx, ny, len] = side[k];
				if (len < 0.8) continue;
				const other = tag[k];

				// The lane along this side, drawn by whichever of the two blocks comes first.
				if (other !== -1 && (other < 0 || other > self || !worth(other % cols, (other / cols) | 0))) {
					const pieces = Math.ceil(len / 1.3);
					const bridge = hash(self, other, seed + 5) < 0.3;
					for (let p = 0; p < pieces; p++) {
						const t0 = (p / pieces) * len;
						const t1 = ((p + 1) / pieces) * len;
						const mx = ax + ux * (t0 + t1) * 0.5;
						const my = ay + uy * (t0 + t1) * 0.5;
						const close = at(mx, my);
						if (close < 0.3 || !land(mx, my, 0.7)) continue;
						if (stream[cell(mx, my)] && !bridge) continue;
						lanes.push({ ax: ax + ux * t0, ay: ay + uy * t0, bx: ax + ux * t1, by: ay + uy * t1, half: 0.13 + 0.1 * close, people: folk(mx, my) });
					}
				}

				// Houses fronting it.
				let t = 0.15 + 0.4 * roll();
				for (let guard = 0; guard < 40; guard++) {
					const fx = ax + ux * t + nx;
					const fy = ay + uy * t + ny;
					const close = at(fx, fy);
					const back = 0.26 + (1 - close) * 0.5 * roll();
					const bld = house(fx, fy, ux, uy, close, 1);
					if (t + 2 * bld.hl > len - 0.1) break;
					bld.x = ax + ux * (t + bld.hl) + nx * (back + bld.hw);
					bld.y = ay + uy * (t + bld.hl) + ny * (back + bld.hw);
					const there = at(bld.x, bld.y);
					if (roll() < smoothstep(0.08, 0.7, there) && place(bld, 0.15)) wing(bld, nx, ny, there);
					t += 2 * bld.hl + 0.05 + 0.6 * roll() * (1 - close);
				}
			}

			// Where the houses stand closest, the yards behind them are built over too.
			const core = at(sx, sy);
			if (core > 0.45) {
				let x0 = Infinity;
				let y0 = Infinity;
				let x1 = -Infinity;
				let y1 = -Infinity;
				for (let k = 0; k < sides; k++) {
					x0 = Math.min(x0, px[k]);
					x1 = Math.max(x1, px[k]);
					y0 = Math.min(y0, py[k]);
					y1 = Math.max(y1, py[k]);
				}
				const tries = Math.round((x1 - x0) * (y1 - y0) * 1.7 * core);
				for (let k = 0; k < tries; k++) {
					const x = x0 + roll() * (x1 - x0);
					const y = y0 + roll() * (y1 - y0);
					if (!inside(x, y, 1.15)) continue;
					// Each stands square to the nearest lane.
					let along = side[0];
					let least = Infinity;
					for (const one of side) {
						const off = (x - one[0]) * one[4] + (y - one[1]) * one[5];
						if (off < least) {
							least = off;
							along = one;
						}
					}
					const close = at(x, y);
					if (roll() > smoothstep(0.5, 0.9, close)) continue;
					const bld = house(x, y, along[2], along[3], close, 0.8);
					if (place(bld, 0.9)) wing(bld, along[4], along[5], close);
				}
			}
		}
	}
	// A lane nobody lives along is no lane.
	const homes = new Uint8Array(w * h);
	for (const b of buildings) {
		for (let y = (b.y | 0) - 2; y <= (b.y | 0) + 2; y++) {
			for (let x = (b.x | 0) - 2; x <= (b.x | 0) + 2; x++) if (x >= 0 && y >= 0 && x < w && y < h) homes[y * w + x] = 1;
		}
	}
	const used = lanes.filter((l) => homes[cell((l.ax + l.bx) / 2, (l.ay + l.by) / 2)]);
	log(`${buildings.length} buildings along ${used.length} stretches of lane`);
	// The ground is trodden bare where the houses are, not where the heatmap was painted.
	const footing: Grid = { w, h, d: new Float32Array(w * h) };
	for (const b of buildings) footing.d[cell(b.x, b.y)] += 4 * b.hl * b.hw;
	for (const [x, y, r] of squares) footing.d[cell(x, y)] += 3 * r * r;
	const clear = blur(footing, 1.7);
	for (let i = 0; i < w * h; i++) clear.d[i] = clamp(clear.d[i] * 5);
	// The bridges last: they stand over the water, and bare no ground.
	for (const bridge of bridges) buildings.push(...bridgeParts(bridge));
	return { w, h, clear, people, buildings, lanes: used, squares, plots, felt: blur(D, FARMS), roads, clearings };
}

/** For the painter: how much of the woods at a spot was felled to clear the ground. */
export function fellingOf(town: Town): NonNullable<View['felled']> {
	return (u, v) => clearedAt(town.clearings, u, v);
}

/** For the painter: how much the cities are felt at a spot, which is where their fields lie. */
export function farmsOf(town: Town): NonNullable<View['farms']> {
	return (u, v) => sampleLinear(town.felt, u, v);
}

/** For the painter: how bare the ground at a spot is, and its colour. */
export function groundOf(town: Town): NonNullable<View['built']> {
	return (u, v, tone) => {
		// Ground cleared by hand is trodden all over, houses or none.
		const close = Math.max(sampleLinear(town.clear, u, v), 0.75 * clearedAt(town.clearings, u, v, true));
		if (close < 0.04) return 0;
		const who = PEOPLES[town.people[clamp(v | 0, 0, town.h - 1) * town.w + clamp(u | 0, 0, town.w - 1)]];
		const open = smoothstep(0.04, 0.35, close);
		tone[0] = who.ground[0];
		tone[1] = who.ground[1];
		tone[2] = who.ground[2];
		return open * (0.42 + 0.36 * clamp(close)) * who.bare;
	};
}

// The light comes from the north-west, as it does for the hills.
const LX = -0.682;
const LY = -0.731;

/** Draws the lanes, the shadows and the roofs of a town over a painted view. */
export function drawTown(rgb: Uint8Array, view: View, town: Town) {
	const { width, height } = view;
	const s = (view.x1 - view.x0) / width;
	const k = 1 / s;
	const n = width * height;

	// How the ground under each building is lit, before anything is drawn on it: a roof on a dark slope is darker too.
	// A long one, a bridge, may reach into the view from far outside it.
	const visible = town.buildings.filter((b) => {
		const reach = 6 + Math.max(b.hl, b.hw);
		return b.x > view.x0 - reach && b.x < view.x1 + reach && b.y > view.y0 - reach && b.y < view.y1 + reach;
	});
	const sun = new Float32Array(visible.length);
	for (let j = 0; j < visible.length; j++) {
		if (visible[j].sun) {
			sun[j] = visible[j].sun!;
			continue;
		}
		const x = clamp(Math.floor((visible[j].x - view.x0) * k), 0, width - 1);
		const y = clamp(Math.floor((visible[j].y - view.y0) * k), 0, height - 1);
		const i = (y * width + x) * 3;
		sun[j] = clamp(0.58 + (0.42 * (rgb[i] + rgb[i + 1] + rgb[i + 2])) / 420, 0.72, 1.05);
	}

	// Roads, lanes and squares: each pixel keeps whichever covers it most.
	const fine = k >= 3;
	const ROAD = PEOPLES.length;
	const BRIDGE = ROAD + 1;
	const VERGE = ROAD + 2;
	const tones: RGB[] = [...PEOPLES.map((p) => p.lane), [206, 186, 144], [182, 176, 166], [118, 100, 74]];
	const solid = [...PEOPLES.map(() => 0.7), 0.92, 0.96, 0.5];
	const lane = new Uint8Array(n);
	const whose = new Uint8Array(n);
	const mark = (i: number, cover: number, tone: number, over = false) => {
		const c = Math.round(clamp(cover) * 255);
		if (over ? c > 0 && c >= lane[i] : c > lane[i]) {
			lane[i] = c;
			whose[i] = tone;
		}
	};
	const line = (x0: number, y0: number, x1: number, y1: number, half: number, tone: number, over = false) => {
		const ax = (x0 - view.x0) * k;
		const ay = (y0 - view.y0) * k;
		const bx = (x1 - view.x0) * k;
		const by = (y1 - view.y0) * k;
		const reach = half + 1;
		const minX = Math.max(0, Math.floor(Math.min(ax, bx) - reach));
		const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + reach));
		const minY = Math.max(0, Math.floor(Math.min(ay, by) - reach));
		const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by) + reach));
		if (minX > maxX || minY > maxY) return;
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy || 1e-6;
		for (let y = minY; y <= maxY; y++) {
			for (let x = minX; x <= maxX; x++) {
				const t = clamp(((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / len2);
				const dist = Math.hypot(x + 0.5 - ax - dx * t, y + 0.5 - ay - dy * t);
				if (dist < half + 0.5) mark(y * width + x, half - dist + 0.5, tone, over);
			}
		}
	};
	// A road has a darker verge when there is room to show one; a bridge is stone, and a little wider.
	const broad = Math.max(0.7, 0.3 * k);
	for (const pass of fine ? [VERGE, ROAD] : [ROAD]) {
		for (const { points, bridge, path } of town.roads) {
			// A path is half a road's width, and too slight to have a verge.
			if (path && pass === VERGE) continue;
			const wide = path ? Math.max(0.6, broad * 0.55) : broad;
			for (let j = 0; j < bridge.length; j++) {
				const half = pass === VERGE ? wide + 0.9 : wide + (bridge[j] ? 0.12 * k : 0);
				line(points[j * 2], points[j * 2 + 1], points[j * 2 + 2], points[j * 2 + 3], half, pass === VERGE ? VERGE : bridge[j] ? BRIDGE : ROAD, pass !== VERGE);
			}
		}
	}
	for (const l of town.lanes) line(l.ax, l.ay, l.bx, l.by, Math.max(0.45, l.half * k), l.people);
	for (const [sx, sy, sr, people] of town.squares) {
		const cx = (sx - view.x0) * k;
		const cy = (sy - view.y0) * k;
		const r = sr * k;
		for (let y = Math.max(0, Math.floor(cy - r - 1)); y <= Math.min(height - 1, Math.ceil(cy + r + 1)); y++) {
			for (let x = Math.max(0, Math.floor(cx - r - 1)); x <= Math.min(width - 1, Math.ceil(cx + r + 1)); x++) {
				const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
				if (dist < r + 0.5) mark(y * width + x, r - dist + 0.5, people);
			}
		}
	}
	for (let i = 0; i < n; i++) {
		if (!lane[i]) continue;
		const [lr, lg, lb] = tones[whose[i]];
		// A lane in the shade of a hill is in the shade too.
		const lit = clamp(0.55 + (0.45 * (rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2])) / 450, 0.7, 1.08);
		const a = (lane[i] / 255) * solid[whose[i]];
		rgb[i * 3] += (lr * lit - rgb[i * 3]) * a;
		rgb[i * 3 + 1] += (lg * lit - rgb[i * 3 + 1]) * a;
		rgb[i * 3 + 2] += (lb * lit - rgb[i * 3 + 2]) * a;
	}

	// How much of a pixel a building covers, and where in the building the pixel is.
	const stamp = (b: Building, ox: number, oy: number, each: (i: number, cover: number, along: number, across: number, edge: number) => void) => {
		const cx = (b.x - view.x0) * k + ox;
		const cy = (b.y - view.y0) * k + oy;
		// Nothing is drawn smaller than a pixel and a half: a house is there or it is not.
		const hl = Math.max(0.75, b.hl * k);
		const hw = Math.max(0.75, b.hw * k);
		const reach = (b.round ? hl : Math.hypot(hl, hw)) + 1;
		const minX = Math.max(0, Math.floor(cx - reach));
		const maxX = Math.min(width - 1, Math.ceil(cx + reach));
		const minY = Math.max(0, Math.floor(cy - reach));
		const maxY = Math.min(height - 1, Math.ceil(cy + reach));
		for (let y = minY; y <= maxY; y++) {
			for (let x = minX; x <= maxX; x++) {
				const dx = x + 0.5 - cx;
				const dy = y + 0.5 - cy;
				if (b.round) {
					const dist = Math.hypot(dx, dy);
					const cover = clamp(hl - dist + 0.5);
					if (cover > 0) each(y * width + x, cover, dx / hl, dy / hl, hl - dist);
					continue;
				}
				const along = dx * b.c + dy * b.s;
				const across = -dx * b.s + dy * b.c;
				const cover = clamp(hl - Math.abs(along) + 0.5) * clamp(hw - Math.abs(across) + 0.5);
				if (cover > 0) each(y * width + x, cover, along / hl, across / hw, Math.min(hl - Math.abs(along), hw - Math.abs(across)));
			}
		}
	};

	// Gardens, graveyards and yards go down first, with their walls.
	for (const p of town.plots) {
		const rim = Math.max(1.2, 0.13 * k);
		stamp({ ...p, tall: 0, round: false }, 0, 0, (i, cover, _along, _across, edge) => {
			const wall = p.wall && edge < rim;
			const a = cover * 0.93;
			rgb[i * 3] += ((wall ? 104 : p.r) - rgb[i * 3]) * a;
			rgb[i * 3 + 1] += ((wall ? 98 : p.g) - rgb[i * 3 + 1]) * a;
			rgb[i * 3 + 2] += ((wall ? 90 : p.b) - rgb[i * 3 + 2]) * a;
		});
	}

	// Shadows, laid down together so that two of them don't make the ground twice as dark.
	const shade = new Uint8Array(n);
	for (const b of visible) {
		const far = b.tall * k;
		if (far < 0.35) continue;
		for (const step of far > 2.5 ? [0.33, 0.66, 1] : [0.5, 1]) {
			stamp(b, -LX * far * step, -LY * far * step, (i, cover) => {
				const c = Math.round(cover * 255);
				if (c > shade[i]) shade[i] = c;
			});
		}
	}
	for (let i = 0; i < n; i++) {
		if (!shade[i]) continue;
		const a = shade[i] / 255;
		rgb[i * 3] *= 1 - 0.44 * a;
		rgb[i * 3 + 1] *= 1 - 0.4 * a;
		rgb[i * 3 + 2] *= 1 - 0.3 * a;
	}

	// Roofs: a ridge down the middle, one side to the light and one away from it.
	for (let j = 0; j < visible.length; j++) {
		const b = visible[j];
		// The way the far side of the roof faces.
		const facing = -b.s * LX + b.c * LY;
		stamp(b, 0, 0, (i, soft, along, across, edge) => {
			// A hard edge: a roof covers a pixel or leaves it be.
			const cover = clamp((soft - 0.5) * 2.5 + 0.5);
			if (cover <= 0) return;
			let lit: number;
			if (b.flat) lit = 1.03;
			else if (b.round) {
				const out = Math.hypot(along, across);
				lit = 1 + 0.3 * (along * LX + across * LY) + (fine ? 0.1 * (1 - out) : 0);
			} else {
				lit = 1 + 0.26 * facing * (across > 0 ? 1 : -1);
				// Hipped at the ends, when there is room to see it.
				if (fine && (1 - Math.abs(along)) * b.hl < (1 - Math.abs(across)) * b.hw) {
					lit = 1 + 0.26 * (b.c * LX + b.s * LY) * (along > 0 ? 1 : -1);
				}
			}
			if (fine && edge < 0.9) lit *= 0.8;
			lit *= sun[j];
			const r = b.r * lit;
			const g = b.g * lit;
			const bl = b.b * lit;
			rgb[i * 3] += (clamp(r, 0, 255) - rgb[i * 3]) * cover;
			rgb[i * 3 + 1] += (clamp(g, 0, 255) - rgb[i * 3 + 1]) * cover;
			rgb[i * 3 + 2] += (clamp(bl, 0, 255) - rgb[i * 3 + 2]) * cover;
		});
	}
}
