// Lays out a town for a close-up: its quarters, its streets, the blocks
// between them, and on every block its plots, each with a house on the
// street and a yard behind. What stands where is in the place's plan (see
// closeups/), which is a hand copy of what the map's markers say: the
// quarters they name, the streets between them, and the places that are
// more than houses, which closeworks.ts builds.
//
// The streets are laid as the world's towns are (see settle.ts): the ground
// is cut into blocks, one round each of a scatter of spots, with a street
// where two blocks meet. Here the spots are not strewn evenly. Each quarter
// sets them out its own way, close and crooked or in long straight rows;
// along a street the plan lays by hand they stand in pairs, one each side,
// so the street runs between their blocks; and round a place they stand in
// a ring, so its walls have a street along them.
//
// Everything is measured in feet from the top left corner of the box.

import { blur, clamp, distanceTo, fbm, smoothstep, type Grid } from './fields.ts';
import { dice, hash, type Sheet } from './closedraw.ts';
import { builtAt, sandAt, shoreAt, steepAt, wetAt, type Ground, type GroundLook } from './closeground.ts';
import { SEED } from './closeland.ts';
import { drawThings, plot, roof, round, stroke, type RGB, type Roof, type Thing } from './closethings.ts';
import { raisePlaces } from './closeworks.ts';
import { layWall, type Wall } from './closewall.ts';
import { scatterLife } from './closelife.ts';

export interface PlaceSpec {
	/** The marker it is, or what it is for. */
	name: string;
	kind: string;
	/** Its middle, in fractions of the map as a marker's place is. */
	at: [number, number];
	/** Half its length and half its depth, in feet. */
	size: [number, number];
	/** The way its length runs, in degrees round from east. */
	turn?: number;
	/** Stands in the open: no street is laid round it. */
	open?: boolean;
	[more: string]: unknown;
}

export interface Plan {
	name: string;
	/** The region's box on the world's map, in fractions of the world. */
	box: [number, number, number, number];
	/** How far it is across, as the map says. */
	miles: number;
	/** The quarters of the town: how each is built, and the spots it gathers round, x, y in fractions of the map and how far it reaches in feet. */
	quarters: { name: string; style: string; turn?: number; around: [number, number, number][] }[];
	/** Streets laid by hand, x, y in fractions of the map. `kind` world is the world's own roads, wherever they run. */
	streets: { name: string; kind: StreetKind | 'world'; points?: [number, number][] }[];
	places: PlaceSpec[];
	harbour?: Harbour;
	/** A wall round the town. `outside` names the quarters, or the styles of quarter, that it leaves out. */
	wall?: { outside?: string[] };
	/** 'all': every bit of open country is farmland, with no pasture and nothing left wild. */
	fields?: 'all';
}

/** What is built in the water and at its edge. Every spot is x, y in fractions of the map. */
export interface Harbour {
	/** Dug out of the shore: water where the world's map has land. */
	basins?: [number, number][][];
	/** Water that lies in the lee of a mole: still. */
	lee?: [number, number][][];
	/**
	 * Quays: each a line along the water's edge with the water on its left hand, and how far back it goes.
	 * `shore` says its points are only near the shore, and are to be moved to the water's edge; `timber` that it is a wharf on piles, not stone.
	 */
	quays?: { points: [number, number][]; wide: number; shore?: boolean; timber?: boolean }[];
	/** Arms of stone built out into the sea, a light at the end of some. */
	moles?: { points: [number, number][]; wide: number; light?: boolean; seaLeft?: boolean }[];
	/** Timber jetties, from the land out: either from one spot to another, or from a spot near the shore, straight out to sea, so many feet. */
	jetties?: { points?: [number, number][]; at?: [number, number]; long?: number; wide: number }[];
	/** Ships at their berths: where, heading (degrees round from east), and what kind. */
	ships?: { at: [number, number]; turn: number; kind: string; long?: number }[];
	/** Stretches of beach where boats are drawn up: a line along it, and how many. */
	beaches?: { points: [number, number][]; boats: number }[];
	/** Boats at anchor: round a spot, within so many feet, so many. */
	moorings?: { at: [number, number]; reach: number; boats: number }[];
	/** Fish weirs in the shallows: near where on the shore. */
	weirs?: [number, number][];
}

export type StreetKind = 'road' | 'high' | 'street' | 'lane' | 'alley' | 'track' | 'quay' | 'haul';

/** Half the width of each kind of street, in feet, and what it is surfaced with. */
export const STREETS: Record<StreetKind, { half: number; tone: RGB; look: 'setts' | 'earth' | 'ruts' }> = {
	road: { half: 14, tone: [206, 192, 162], look: 'setts' },
	high: { half: 11.5, tone: [202, 192, 170], look: 'setts' },
	quay: { half: 13, tone: [190, 186, 174], look: 'setts' },
	haul: { half: 6.5, tone: [188, 180, 164], look: 'setts' },
	street: { half: 7.5, tone: [208, 193, 158], look: 'earth' },
	lane: { half: 5, tone: [202, 186, 150], look: 'earth' },
	alley: { half: 3.6, tone: [198, 182, 148], look: 'earth' },
	track: { half: 4.5, tone: [200, 182, 142], look: 'ruts' }
};

interface Style {
	/** The blocks: how long and how deep, and how far each is pushed out of line (0 none, 1 all over the place). */
	along: number;
	across: number;
	jitter: number;
	/** A house's width on the street, its depth, and how far back from the street it stands: least and most. */
	lot: [number, number];
	deep: [number, number];
	back: [number, number];
	/** How often a house stands clear of the next, and by how much at most. */
	gap: number;
	gapMost: number;
	/** Feet to the eaves. */
	tall: [number, number];
	/** How far back a plot goes at most. */
	cap: number;
	yard: 'garden' | 'court' | 'sand' | 'earth' | 'cinder';
	fence: 'fence' | 'wall' | 'hedge' | 'none';
	/** How many of the ways between blocks are streets, the rest being lanes; and how many are not there at all. */
	streets: number;
	closed: number;
	/** How often a house has something built on to it: an outshot, a wing. */
	wing: number;
	/** Whether a whole block is roofed alike, as rows put up together are. */
	alike: boolean;
	/** Only the long sides of a block are built on. */
	rows: boolean;
	/** Every other row of blocks is set half a block along, as bricks are laid: the streets across them do not run through. */
	bond: boolean;
	roofs: { tone: RGB; cloth: Roof['cloth']; share: number }[];
	hip: number;
	/** How near the water its houses go, in feet. */
	shore: number;
	/**
	 * A quarter nobody laid out. Its blocks fall where they fall, and each is built up house against house:
	 * `fill` how much of a block's inside is built on (0 none, 1 all), `skew` how far out of true a house may stand (radians),
	 * `lap` how many feet one may be built into the next, `green` how much of what is left is garden,
	 * `square` how often a block is left open as a little market, `alleys` how many of its lanes are no more than alleys.
	 */
	grown?: { fill: number; skew: number; lap: number; green: number; square: number; alleys: number };
}

/** What roofs are covered in, and the colours each comes in: new and old, clean and weathered. */
const CLOTHS: Record<string, RGB[]> = {
	tile: [
		[178, 94, 62],
		[164, 84, 58],
		[190, 110, 72],
		[150, 86, 60],
		[134, 96, 70],
		[204, 128, 88],
		[172, 76, 64],
		[160, 108, 62],
		[210, 148, 104],
		[140, 70, 56],
		[186, 122, 60]
	],
	slate: [
		[112, 112, 120],
		[96, 104, 118],
		[90, 100, 136],
		[108, 98, 120],
		[128, 132, 132],
		[80, 88, 98],
		[104, 120, 124]
	],
	thatch: [
		[150, 114, 68],
		[134, 100, 60],
		[182, 148, 88],
		[122, 106, 72],
		[114, 120, 76],
		[162, 130, 74],
		[196, 166, 104]
	],
	plank: [
		[142, 130, 112],
		[120, 100, 80],
		[100, 86, 72],
		[162, 144, 116],
		[84, 72, 62],
		[132, 108, 78]
	],
	stone: [
		[128, 124, 116],
		[146, 138, 124],
		[162, 156, 138],
		[136, 138, 128]
	],
	lead: [
		[86, 120, 104],
		[124, 132, 136],
		[102, 134, 118]
	],
	iron: [
		[92, 94, 102],
		[78, 80, 88],
		[104, 96, 92]
	]
};
/** So much of each covering, in every colour it comes in. */
const blend = (mix: Record<string, number>): Style['roofs'] =>
	Object.entries(mix).flatMap(([cloth, share]) => CLOTHS[cloth].map((tone) => ({ tone, cloth: cloth as Roof['cloth'], share: share / CLOTHS[cloth].length })));

const STYLES: Record<string, Style> = {
	// The common run of the town. Most who live here farm the land outside the wall: one family to a house, the house long enough
	// for its beasts as well, shouldered against the next along a crooked street, with a yard behind for the barn, the stack and the garden.
	town: {
		along: 178, across: 132, jitter: 0.5, lot: [21, 50], deep: [24, 48], back: [0, 3], gap: 0.1, gapMost: 9, tall: [13, 30], cap: 52,
		yard: 'garden', fence: 'fence', streets: 0.3, closed: 0.14, wing: 0.4, alike: false, rows: false, bond: false, hip: 0.1, shore: 330,
		roofs: blend({ tile: 0.5, thatch: 0.2, slate: 0.12, plank: 0.1, stone: 0.08 }),
		grown: { fill: 0.01, skew: 0.13, lap: 3, green: 0.3, square: 0.03, alleys: 0.45 }
	},
	// The stone town that was here first: tighter still, taller, under slate and stone.
	old: {
		along: 142, across: 110, jitter: 0.64, lot: [17, 39], deep: [24, 48], back: [0, 1.5], gap: 0.05, gapMost: 5, tall: [19, 40], cap: 38,
		yard: 'court', fence: 'wall', streets: 0.14, closed: 0.12, wing: 0.5, alike: false, rows: false, bond: false, hip: 0.14, shore: 330,
		roofs: blend({ slate: 0.32, stone: 0.24, tile: 0.26, thatch: 0.08, plank: 0.1 }),
		grown: { fill: 0.02, skew: 0.2, lap: 4, green: 0.08, square: 0.035, alleys: 0.7 }
	},
	// The shore: boat crews' cottages on the sand, low, thatched or tarred, set down any way round with room for a boat between.
	lower: {
		along: 140, across: 104, jitter: 0.5, lot: [13, 23], deep: [13, 20], back: [0, 11], gap: 0.4, gapMost: 14, tall: [8, 14], cap: 40,
		yard: 'sand', fence: 'fence', streets: 0.1, closed: 0.3, wing: 0.3, alike: false, rows: false, bond: false, hip: 0.05, shore: 300,
		roofs: blend({ thatch: 0.5, plank: 0.3, tile: 0.14, slate: 0.06 }),
		grown: { fill: 0.028, skew: 0.55, lap: 1, green: 0, square: 0.02, alleys: 0.5 }
	},
	// Warehouses: long roofs shoulder to shoulder, every yard between them cut up by carts.
	stores: {
		along: 230, across: 150, jitter: 0.3, lot: [40, 112], deep: [30, 46], back: [0, 8], gap: 0.22, gapMost: 16, tall: [24, 38], cap: 10,
		yard: 'earth', fence: 'none', streets: 0.85, closed: 0.05, wing: 0.25, alike: false, rows: false, bond: false, hip: 0.1, shore: 420,
		grown: { fill: 0.55, skew: 0.07, lap: 1, green: 0, square: 0, alleys: 0.1 },
		roofs: [
			{ tone: [150, 86, 60], cloth: 'tile', share: 0.26 },
			{ tone: [134, 96, 70], cloth: 'tile', share: 0.22 },
			{ tone: [104, 108, 118], cloth: 'slate', share: 0.22 },
			{ tone: [96, 82, 70], cloth: 'plank', share: 0.18 },
			{ tone: [164, 84, 58], cloth: 'tile', share: 0.12 }
		]
	},
	// Round the iron works: smaller works, sheds and smithies under iron and soot, and the hovels of those who work them, jammed in between.
	works: {
		along: 220, across: 165, jitter: 0.4, lot: [20, 90], deep: [22, 56], back: [0, 10], gap: 0.25, gapMost: 14, tall: [14, 40], cap: 30,
		yard: 'cinder', fence: 'wall', streets: 0.5, closed: 0.1, wing: 0.4, alike: false, rows: false, bond: false, hip: 0.05, shore: 420,
		roofs: blend({ iron: 0.46, slate: 0.18, tile: 0.16, plank: 0.14, thatch: 0.06 }),
		grown: { fill: 0.2, skew: 0.12, lap: 2, green: 0, square: 0.01, alleys: 0.3 }
	},
	// Round the lord's hall: big houses built round their own courts, and gardens behind walls.
	hall: {
		along: 215, across: 165, jitter: 0.4, lot: [24, 50], deep: [22, 36], back: [0, 9], gap: 0.3, gapMost: 16, tall: [20, 36], cap: 92,
		yard: 'garden', fence: 'wall', streets: 0.6, closed: 0.1, wing: 0.7, alike: false, rows: false, bond: false, hip: 0.4, shore: 330,
		roofs: blend({ tile: 0.44, slate: 0.3, lead: 0.1, stone: 0.1, thatch: 0.06 }),
		grown: { fill: 0.018, skew: 0.08, lap: 1, green: 0.6, square: 0.015, alleys: 0.1 }
	},
	// Lodgings put up in a hurry and let by the tenday: long timber rows, all alike, with a strip of yard between.
	rows: {
		along: 330, across: 80, jitter: 0.06, lot: [15, 17.5], deep: [19, 21], back: [3, 4], gap: 0, gapMost: 0, tall: [11, 13], cap: 14,
		yard: 'earth', fence: 'none', streets: 0, closed: 0, wing: 0, alike: true, rows: true, bond: false, hip: 0, shore: 300,
		roofs: [
			{ tone: [170, 152, 122], cloth: 'plank', share: 0.3 },
			{ tone: [154, 138, 112], cloth: 'plank', share: 0.3 },
			{ tone: [138, 124, 102], cloth: 'plank', share: 0.2 },
			{ tone: [108, 100, 92], cloth: 'plank', share: 0.2 }
		]
	}
};

/** A box of ground lying any way round. */
export interface Rect {
	x: number;
	y: number;
	hl: number;
	hw: number;
	c: number;
	s: number;
}

export interface Place extends Rect {
	spec: PlaceSpec;
}

/** A hand-laid street, as a line of points a few feet apart. */
export interface Street {
	name: string;
	kind: StreetKind;
	pts: number[];
}

/** What is known of the town while it is being built: what the files that add to it ask of each other. */
export interface Site {
	g: Ground;
	plan: Plan;
	places: Place[];
	streets: Street[];
	things: Thing[];
	/** Which quarter a spot is in, or -1 where the town does not reach. */
	quarterAt: (x: number, y: number) => number;
	/** How far inside the town a spot is: 0 at its edge, about 1 at its heart. */
	depthAt: (x: number, y: number) => number;
	/** Whether a spot is on a hand-laid street, or within `by` feet of one. */
	onWay: (x: number, y: number, by?: number) => boolean;
	/** Which place a spot is in, or within `by` feet of: -1 for none. */
	inPlace: (x: number, y: number, by?: number) => number;
	/** Whether a box stands clear of everything built so far, by `gap` feet. */
	clear: (r: Rect, gap: number, but?: Rect) => boolean;
	/** Takes the ground a box stands on, so that nothing else is built there. */
	claim: (r: Rect) => void;
	/** Where smoke rises, and how much: x, y, how wide. */
	smokes: [number, number, number, number][];
	/** Where the ground is sooty: x, y, how far. */
	soots: [number, number, number][];
	/** What is drawn last of all, over the shadows: smoke. */
	afters: ((sh: Sheet) => void)[];
	/** How trodden a spot is made, by so many square feet of bare ground. */
	tread: (x: number, y: number, much: number) => void;
	fx: (f: number) => number;
	fy: (f: number) => number;
	log: (line: string) => void;
}

export interface Town {
	things: Thing[];
	look: GroundLook;
	after: (sh: Sheet) => void;
}

/** Whether two boxes stand clear of each other. */
function apart(a: Rect, b: Rect, gap: number): boolean {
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

/** A smooth line through a few points, as a point every `step` feet or so. */
export function curve(points: [number, number][], step = 20): number[] {
	const out: number[] = [];
	const n = points.length;
	const at = (k: number) => points[clamp(k, 0, n - 1)];
	for (let k = 0; k < n - 1; k++) {
		const [p0, p1, p2, p3] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
		const steps = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
		for (let s = 0; s < steps; s++) {
			const t = s / steps;
			const t2 = t * t;
			const t3 = t2 * t;
			for (const d of [0, 1]) {
				out.push(0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3));
			}
		}
	}
	out.push(points[n - 1][0], points[n - 1][1]);
	return out;
}

/** A spot the ground is cut into blocks round. */
interface Spot {
	x: number;
	y: number;
	quarter: number;
	/** The hand-laid street it stands beside, which side, and how far along: -1 for none. */
	street: number;
	side: number;
	nth: number;
	/** The place it rings, and whether from inside it. */
	place: number;
	inner: boolean;
	/** Left unbuilt: a little market. */
	open?: boolean;
}

export function buildTown(g: Ground, plan: Plan, log: (line: string) => void): Town {
	const fx = (f: number) => f * g.wide;
	const fy = (f: number) => f * g.tall;
	const things: Thing[] = [];

	// ----------------------------------------------------------------- places
	const places: Place[] = plan.places.map((spec) => {
		const turn = ((spec.turn ?? 0) * Math.PI) / 180;
		return { spec, x: fx(spec.at[0]), y: fy(spec.at[1]), hl: spec.size[0], hw: spec.size[1], c: Math.cos(turn), s: Math.sin(turn) };
	});
	const inPlace = (x: number, y: number, by = 0) => {
		for (let k = 0; k < places.length; k++) {
			const p = places[k];
			const dx = x - p.x;
			const dy = y - p.y;
			if (Math.abs(dx * p.c + dy * p.s) < p.hl + by && Math.abs(-dx * p.s + dy * p.c) < p.hw + by) return k;
		}
		return -1;
	};

	// ---------------------------------------------------------------- streets
	const streets: Street[] = [];
	for (const street of plan.streets) {
		if (street.kind === 'world') {
			// The world's own roads, where they cross the box: each ends where the world's map ends it.
			for (const road of g.land.roads) {
				const pts: [number, number][] = [];
				for (let k = 0; k < road.points.length; k += 2) {
					const x = (road.points[k] - g.land.x0) * g.ft;
					const y = (road.points[k + 1] - g.land.y0) * g.ft;
					if (x > -400 && y > -400 && x < g.wide + 400 && y < g.tall + 400) pts.push([x, y]);
				}
				if (pts.length > 2) streets.push({ name: street.name, kind: road.path ? 'track' : 'road', pts: curve(pts.filter((_, k) => k % 3 === 0 || k === pts.length - 1)) });
			}
		} else if (street.points) {
			streets.push({ name: street.name, kind: street.kind, pts: curve(street.points.map(([x, y]) => [fx(x), fy(y)] as [number, number])) });
		}
	}
	// A street that ends in a place ends at its edge.
	for (const street of streets) {
		const pts = street.pts;
		const inside = (k: number) => {
			const which = inPlace(pts[k], pts[k + 1], -3);
			return which >= 0 && !places[which].spec.open;
		};
		let from = 0;
		let to = pts.length - 2;
		while (from < to && inside(from)) from += 2;
		while (to > from && inside(to)) to -= 2;
		street.pts = pts.slice(from, to + 2);
	}
	// How far every spot is from the nearest hand-laid street, less the street's own half-width: on a grid of 16 feet.
	const WAY = 16;
	const ww = Math.ceil(g.wide / WAY) + 2;
	const wh = Math.ceil(g.tall / WAY) + 2;
	const laid = new Uint8Array(ww * wh);
	const wayHalf = new Float32Array(ww * wh);
	for (const street of streets) {
		for (let k = 0; k < street.pts.length; k += 2) {
			const i = Math.floor(street.pts[k] / WAY);
			const j = Math.floor(street.pts[k + 1] / WAY);
			if (i < 0 || j < 0 || i >= ww || j >= wh) continue;
			laid[j * ww + i] = 1;
			wayHalf[j * ww + i] = Math.max(wayHalf[j * ww + i], STREETS[street.kind].half);
		}
	}
	const wayFar = distanceTo(laid, ww, wh);
	const wayAt = (x: number, y: number) => {
		const i = clamp(Math.floor(x / WAY), 0, ww - 1);
		const j = clamp(Math.floor(y / WAY), 0, wh - 1);
		return wayFar[j * ww + i] * WAY;
	};
	/** Feet from a spot to the middle of the nearest stretch of a hand-laid street: exactly, not by the grid. */
	const wayNear = (x: number, y: number, but = -1): number => {
		let best = Infinity;
		for (let n = 0; n < streets.length; n++) {
			if (n === but) continue;
			const p = streets[n].pts;
			const half = STREETS[streets[n].kind].half;
			for (let k = 0; k + 3 < p.length; k += 2) {
				if (Math.abs(p[k] - x) > 260 || Math.abs(p[k + 1] - y) > 260) continue;
				const dx = p[k + 2] - p[k];
				const dy = p[k + 3] - p[k + 1];
				const t = clamp(((x - p[k]) * dx + (y - p[k + 1]) * dy) / (dx * dx + dy * dy || 1e-6));
				const far = Math.hypot(x - p[k] - dx * t, y - p[k + 1] - dy * t) - half;
				if (far < best) best = far;
			}
		}
		return best;
	};
	const onWay = (x: number, y: number, by = 0) => wayAt(x, y) < 60 + by && wayNear(x, y) < by;

	// --------------------------------------------------------------- quarters
	const quarters = plan.quarters.map((quarter) => ({
		...quarter,
		look: STYLES[quarter.style],
		spots: quarter.around.map(([x, y, reach]) => [fx(x), fy(y), reach])
	}));
	const common = quarters.findIndex((quarter) => quarter.style === 'town');
	const best = [0, 0];
	/** The quarter a spot is in and how far inside it: both written into `best`. */
	const quarterOf = (x: number, y: number) => {
		// The edges of the quarters wander: no town is laid out in circles.
		const wx = x + 90 * fbm(x / 520, y / 520, SEED + 301, 3);
		const wy = y + 90 * fbm(x / 520, y / 520, SEED + 302, 3);
		let which = -1;
		let least = 1;
		for (let q = 0; q < quarters.length; q++) {
			for (const [sx, sy, reach] of quarters[q].spots) {
				const ratio = Math.hypot(wx - sx, wy - sy) / reach;
				if (ratio < least) {
					least = ratio;
					which = q;
				}
			}
		}
		let depth = which >= 0 ? 1 - least : 0;
		// Where the world's map has the town and the plan names no quarter, it is the common run of the town.
		const built = (builtAt(g, wx, wy) - 0.42) / 0.45;
		if (built > depth) {
			depth = clamp(built);
			if (which < 0) which = common;
		}
		best[0] = which;
		best[1] = depth;
	};
	// ------------------------------------------------------------------ the wall
	let wall: Wall | undefined;
	const out = new Set(plan.wall?.outside ?? []);
	if (plan.wall) {
		const town = new Uint8Array(ww * wh);
		for (let j = 0; j < wh; j++) {
			for (let i = 0; i < ww; i++) {
				quarterOf((i + 0.5) * WAY, (j + 0.5) * WAY);
				if (best[0] >= 0 && best[1] > 0.04 && !out.has(quarters[best[0]].name) && !out.has(quarters[best[0]].style)) town[j * ww + i] = 1;
			}
		}
		wall = layWall(
			g,
			WAY,
			ww,
			wh,
			town,
			places,
			streets.map((street) => ({ name: street.name, pts: street.pts, half: STREETS[street.kind].half })),
			log
		);
	}
	/** The quarter a spot is in once the wall stands: within it everything is town, and nothing is built against it. */
	const settle = (x: number, y: number) => {
		quarterOf(x, y);
		if (!wall) return;
		const far = wall.deep(x, y);
		if (far <= 0) {
			// Outside it there is nothing of the walled quarters: the wall is where the town stops.
			if (best[0] >= 0 && !out.has(quarters[best[0]].name) && !out.has(quarters[best[0]].style)) {
				best[0] = -1;
				best[1] = 0;
			}
			return;
		}
		if (far < 34) {
			best[0] = -1;
			best[1] = 0;
			return;
		}
		if (best[0] < 0) {
			best[0] = common;
			best[1] = 0;
		}
		best[1] = Math.max(best[1], clamp((far - 34) / 200) * 0.5);
	};
	const quarterAt = (x: number, y: number) => {
		settle(x, y);
		return best[0];
	};
	const depthAt = (x: number, y: number) => {
		settle(x, y);
		return best[1];
	};

	// ------------------------------------------------------------ what is built
	const taken = new Map<number, Rect[]>();
	const HOLD = 96;
	const claim = (r: Rect) => {
		const reach = r.hl + r.hw;
		for (let j = Math.floor((r.y - reach) / HOLD); j <= Math.floor((r.y + reach) / HOLD); j++) {
			for (let i = Math.floor((r.x - reach) / HOLD); i <= Math.floor((r.x + reach) / HOLD); i++) {
				const key = j * 4096 + i;
				if (!taken.has(key)) taken.set(key, []);
				taken.get(key)!.push(r);
			}
		}
	};
	const clear = (r: Rect, gap: number, but?: Rect) => {
		const reach = r.hl + r.hw + gap;
		for (let j = Math.floor((r.y - reach) / HOLD); j <= Math.floor((r.y + reach) / HOLD); j++) {
			for (let i = Math.floor((r.x - reach) / HOLD); i <= Math.floor((r.x + reach) / HOLD); i++) {
				for (const other of taken.get(j * 4096 + i) ?? []) if (other !== but && !apart(r, other, gap)) return false;
			}
		}
		return true;
	};

	const footing: Grid = { w: ww, h: wh, d: new Float32Array(ww * wh) };
	const tread = (x: number, y: number, much: number) => {
		const i = Math.floor(x / WAY);
		const j = Math.floor(y / WAY);
		if (i >= 0 && j >= 0 && i < ww && j < wh) footing.d[j * ww + i] += much / (WAY * WAY);
	};
	const site: Site = { g, plan, places, streets, things, quarterAt, depthAt, onWay, inPlace, clear, claim, smokes: [], soots: [], afters: [], tread, fx, fy, log };
	// How far inside the town each spot is, worked out once: the ground is painted by it.
	const within: Grid = { w: ww, h: wh, d: new Float32Array(ww * wh) };
	for (let j = 0; j < wh; j++) {
		for (let i = 0; i < ww; i++) within.d[j * ww + i] = depthAt((i + 0.5) * WAY, (j + 0.5) * WAY);
	}
	// The ground of a quarter of works is cinders from end to end.
	for (const quarter of quarters) {
		if (quarter.style === 'works') for (const [x, y, reach] of quarter.spots) site.soots.push([x, y, reach * 0.95]);
	}

	if (wall) {
		for (const r of wall.rects) claim(r);
		things.push(...wall.things);
	}

	// A street laid through a place is a mistake in the plan: say so.
	for (const street of streets) {
		const through = new Set<string>();
		for (let k = 0; k < street.pts.length; k += 2) {
			const which = inPlace(street.pts[k], street.pts[k + 1], -8);
			if (which >= 0 && !places[which].spec.open) through.add(places[which].spec.name);
		}
		if (through.size) log(`  mind: ${street.name} runs through ${[...through].join(', ')}`);
	}

	// ------------------------------------------------------------------ spots
	const spots: Spot[] = [];
	const near = new Map<number, number[]>();
	const BUCKET = 220;
	const add = (spot: Spot) => {
		// Two spots in one place would be two blocks with nothing between them.
		if (nearest(spot.x, spot.y) < 6) return;
		const key = Math.floor(spot.y / BUCKET) * 4096 + Math.floor(spot.x / BUCKET);
		if (!near.has(key)) near.set(key, []);
		near.get(key)!.push(spots.length);
		spots.push(spot);
	};
	const nearest = (x: number, y: number) => {
		let least = Infinity;
		for (let j = Math.floor(y / BUCKET) - 1; j <= Math.floor(y / BUCKET) + 1; j++) {
			for (let i = Math.floor(x / BUCKET) - 1; i <= Math.floor(x / BUCKET) + 1; i++) {
				for (const n of near.get(j * 4096 + i) ?? []) least = Math.min(least, Math.hypot(spots[n].x - x, spots[n].y - y));
			}
		}
		return least;
	};
	const onLand = (x: number, y: number, least: number) => x > 20 && y > 20 && x < g.wide - 20 && y < g.tall - 20 && shoreAt(g, x, y) > least;

	// Round each place a ring of spots inside its edge and one outside it, each pair a mirror of the other across the edge.
	const RING = 46;
	places.forEach((p, k) => {
		if (p.spec.open) return;
		for (const [ax, ay, half, other] of [
			[p.c, p.s, p.hl, p.hw],
			[-p.s, p.c, p.hw, p.hl]
		]) {
			const count = half > RING ? Math.max(1, Math.round((2 * (half - RING)) / (2.3 * RING))) : 0;
			for (const sign of [-1, 1]) {
				for (let n = 0; n <= count; n++) {
					const t = count ? -(half - RING) + (2 * (half - RING) * n) / count : 0;
					const nx = -ay * sign;
					const ny = ax * sign;
					for (const inner of [true, false]) {
						const off = other + (inner ? -1 : 1) * Math.min(RING, other);
						const x = p.x + ax * t + nx * off;
						const y = p.y + ay * t + ny * off;
						if (inner || (onLand(x, y, 240) && inPlace(x, y, 8) < 0)) add({ x, y, quarter: quarterAt(x, y), street: -1, side: 0, nth: 0, place: k, inner });
					}
				}
			}
		}
	});

	// Along each hand-laid street, pairs of spots, one each side: where the town is, and not through a place.
	streets.forEach((street, n) => {
		if (street.kind === 'track') return;
		const p = street.pts;
		let far = 0;
		let next = 40;
		let nth = 0;
		for (let k = 0; k + 3 < p.length; k += 2) {
			const dx = p[k + 2] - p[k];
			const dy = p[k + 3] - p[k + 1];
			const len = Math.hypot(dx, dy) || 1e-6;
			while (next <= far + len) {
				const t = (next - far) / len;
				const x = p[k] + dx * t;
				const y = p[k + 1] + dy * t;
				const q = quarterAt(x, y);
				const look = q >= 0 ? quarters[q].look : STYLES.town;
				next += look.along * (look.grown ? 0.55 + 0.95 * hash(n, nth, SEED + 303) : 0.8 + 0.4 * hash(n, nth, SEED + 303));
				nth++;
				if (q < 0) continue;
				for (const side of [-1, 1]) {
					const off = STREETS[street.kind].half + look.across * (look.grown ? 0.34 + 0.4 * hash(n * 2 + side, nth, SEED + 304) : 0.5);
					const along = look.grown ? (hash(n * 2 + side, nth, SEED + 305) - 0.5) * look.along * 0.5 : 0;
					const sx = x + (-dy / len) * off * side + (dx / len) * along;
					const sy = y + (dx / len) * off * side + (dy / len) * along;
					if (!onLand(sx, sy, 200) || quarterAt(sx, sy) < 0 || inPlace(sx, sy, RING * 1.5) >= 0) continue;
					// Not where another street runs, and not on top of a spot that is there already.
					if (wayNear(sx, sy, n) < look.across * 0.3 || nearest(sx, sy) < look.across * 0.55) continue;
					add({ x: sx, y: sy, quarter: quarterAt(sx, sy), street: n, side, nth, place: -1, inner: false });
				}
			}
			far += len;
		}
	});

	// And everywhere else each quarter sets its spots out its own way, in rows, every other row half a step along.
	const fixed = spots.length;
	quarters.forEach((quarter, q) => {
		const look = quarter.look;
		if (look.grown) return;
		const turn = ((quarter.turn ?? 0) * Math.PI) / 180;
		const c = Math.cos(turn);
		const s = Math.sin(turn);
		const reach = Math.hypot(g.wide, g.tall);
		const cols = Math.ceil(reach / look.along);
		const rows = Math.ceil(reach / look.across);
		for (let j = -rows; j <= rows; j++) {
			for (let i = -cols; i <= cols; i++) {
				const a = (i + (look.bond && j & 1 ? 0.5 : 0) + look.jitter * (hash(i, j, SEED + 310 + q) - 0.5)) * look.along;
				const b = (j + look.jitter * (hash(i, j, SEED + 320 + q) - 0.5)) * look.across;
				let x = g.wide / 2 + a * c - b * s;
				let y = g.tall / 2 + a * s + b * c;
				// Bent a little over a longer distance, so no street is ruled.
				x += 34 * look.jitter * fbm(x / 600, y / 600, SEED + 330, 2);
				y += 34 * look.jitter * fbm(x / 600, y / 600, SEED + 331, 2);
				if (!onLand(x, y, 180) || quarterAt(x, y) !== q) continue;
				if (inPlace(x, y, RING * 1.7) >= 0) continue;
				if (wayAt(x, y) < 400 && wayNear(x, y) < look.across * 0.82) continue;
				let crowded = false;
				for (let n = 0; n < fixed && !crowded; n++) {
					crowded = Math.abs(spots[n].x - x) < look.across * 0.7 && Math.abs(spots[n].y - y) < look.across * 0.7 && Math.hypot(spots[n].x - x, spots[n].y - y) < look.across * 0.7;
				}
				if (!crowded) add({ x, y, quarter: q, street: -1, side: 0, nth: 0, place: -1, inner: false });
			}
		}
	});
	// A quarter nobody laid out: its blocks fall where they fall, small and crowded here, bigger and looser there,
	// and drawn out along a grain that turns from one part of the town to the next, as lanes that were paths do.
	const toss = dice(SEED + 333);
	const tries = Math.ceil((g.wide * g.tall) / (30 * 30));
	for (let n = 0; n < tries; n++) {
		const x = toss() * g.wide;
		const y = toss() * g.tall;
		const open = toss();
		const q = quarterAt(x, y);
		if (q < 0 || !quarters[q].look.grown) continue;
		const look = quarters[q].look;
		if (!onLand(x, y, 180) || inPlace(x, y, RING * 1.7) >= 0) continue;
		const size = Math.sqrt(look.along * look.across) * (0.58 + 1.0 * clamp(0.5 + 0.9 * fbm(x / 620, y / 620, SEED + 334, 3)));
		if (wayAt(x, y) < 400 && wayNear(x, y) < size * 0.4) continue;
		const grain = fbm(x / 1100, y / 1100, SEED + 335, 2) * Math.PI * 2.4;
		const gc = Math.cos(grain);
		const gs = Math.sin(grain);
		let crowded = false;
		for (let j = Math.floor(y / BUCKET) - 2; j <= Math.floor(y / BUCKET) + 2 && !crowded; j++) {
			for (let i = Math.floor(x / BUCKET) - 2; i <= Math.floor(x / BUCKET) + 2 && !crowded; i++) {
				for (const m of near.get(j * 4096 + i) ?? []) {
					const dx = spots[m].x - x;
					const dy = spots[m].y - y;
					if (Math.hypot((dx * gc + dy * gs) / 1.5, -dx * gs + dy * gc) < size * 0.86) {
						crowded = true;
						break;
					}
				}
			}
		}
		if (!crowded) add({ x, y, quarter: q, street: -1, side: 0, nth: 0, place: -1, inner: false, open: open < look.grown!.square });
	}
	log(`${spots.length} blocks set out in ${quarters.length} quarters, round ${places.length} places and along ${streets.length} streets`);

	// ----------------------------------------------------------------- blocks
	/** Cuts a block down to what lies on a spot's side of a line: (mx, my) on the line, (dx, dy) pointing away from the spot. */
	const cutBy = (px: number[], py: number[], tag: number[], mx: number, my: number, dx: number, dy: number, mark: number) => {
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
				qt.push(da <= 0 ? mark : tag[k]);
			}
		}
		return [qx, qy, qt] as const;
	};
	/** What kind of way runs between two spots' blocks: none where there is none. */
	const between = (a: number, b: number): StreetKind | 'none' | 'laid' => {
		const sa = spots[a];
		const sb = spots[b];
		// Inside one place there are no streets; round it there is one.
		if (sa.inner || sb.inner) return sa.inner && sb.inner ? 'none' : sa.place === sb.place || sa.inner !== sb.inner ? 'street' : 'street';
		if (sa.street >= 0 && sa.street === sb.street) {
			// The two sides of a hand-laid street: the street itself is drawn from its own line.
			if (sa.side !== sb.side) return 'laid';
			// Two blocks in a row along it: a lane between some of them, and none between the rest.
			return hash(Math.min(a, b), Math.max(a, b), SEED + 340) < 0.5 ? 'none' : 'lane';
		}
		const look = quarters[Math.max(0, sa.quarter)].look;
		const roll = hash(Math.min(a, b), Math.max(a, b), SEED + 341);
		if (roll < look.closed) return 'none';
		if ((roll - look.closed) / (1 - look.closed) < look.streets) return 'street';
		return hash(Math.max(a, b), Math.min(a, b), SEED + 342) < (look.grown?.alleys ?? 0) ? 'alley' : 'lane';
	};
	const halfOf = (kind: StreetKind | 'none' | 'laid', a: number) => (kind === 'none' ? 0 : kind === 'laid' ? STREETS[streets[spots[a].street].kind].half : STREETS[kind].half);

	/** The ways between blocks that houses were built along, so that they are drawn: each once. */
	const ways = new Map<number, { ax: number; ay: number; bx: number; by: number; kind: StreetKind; used: boolean }>();
	// A house is where a family lives. What stands behind it, a barn, a byre, a workshop, is counted apart.
	let houses = 0;
	let barns = 0;
	const tally = new Map<string, number>();
	const sheds = new Map<string, number>();
	/** Every roof raised inside the wall, and every one outside it: no town has more roofs than families. */
	const roofs = { in: 0, out: 0 };
	const count = (x: number, y: number) => (wall && wall.deep(x, y) > 0 ? roofs.in++ : roofs.out++);
	let squares = 0;
	const CORNERS = [
		[1, 1],
		[1, -1],
		[-1, 1],
		[-1, -1]
	];

	for (let self = 0; self < spots.length; self++) {
		const spot = spots[self];
		if (spot.inner) continue;
		const look = quarters[Math.max(0, spot.quarter)].look;
		const REACH = look.grown ? 340 : Math.max(look.along, look.across) * 1.25;
		const around: number[] = [];
		for (let j = Math.floor((spot.y - REACH * 2) / BUCKET); j <= Math.floor((spot.y + REACH * 2) / BUCKET); j++) {
			for (let i = Math.floor((spot.x - REACH * 2) / BUCKET); i <= Math.floor((spot.x + REACH * 2) / BUCKET); i++) {
				for (const n of near.get(j * 4096 + i) ?? []) if (n !== self) around.push(n);
			}
		}
		around.sort((a, b) => Math.hypot(spots[a].x - spot.x, spots[a].y - spot.y) - Math.hypot(spots[b].x - spot.x, spots[b].y - spot.y));
		// First the block as it meets its neighbours, to learn who they are.
		let px = [spot.x - REACH, spot.x + REACH, spot.x + REACH, spot.x - REACH];
		let py = [spot.y - REACH, spot.y - REACH, spot.y + REACH, spot.y + REACH];
		let tag = [-1, -1, -1, -1];
		for (const n of around) {
			const dx = spots[n].x - spot.x;
			const dy = spots[n].y - spot.y;
			[px, py, tag] = cutBy(px, py, tag, spot.x + dx / 2, spot.y + dy / 2, dx, dy, n);
			if (px.length < 3) break;
		}
		if (px.length < 3) continue;
		const sides = px.length;
		const kinds = tag.map((n) => (n < 0 ? 'none' : between(self, n)));
		for (let k = 0; k < sides; k++) {
			const kind = kinds[k];
			if (kind === 'none' || kind === 'laid') continue;
			const key = Math.min(self, tag[k]) * 65536 + Math.max(self, tag[k]);
			if (!ways.has(key)) {
				const k2 = (k + 1) % sides;
				// The street round a place lies outside it, not half in it.
				const other = spots[tag[k]];
				const far = Math.hypot(spot.x - other.x, spot.y - other.y);
				const out = other.inner ? STREETS[kind].half : 0;
				const ox = ((spot.x - other.x) / far) * out;
				const oy = ((spot.y - other.y) / far) * out;
				ways.set(key, { ax: px[k] + ox, ay: py[k] + oy, bx: px[k2] + ox, by: py[k2] + oy, kind, used: other.inner });
			}
		}
		// Then the block again, drawn back from each neighbour by half the way between them.
		let bx = [spot.x - REACH, spot.x + REACH, spot.x + REACH, spot.x - REACH];
		let by = [spot.y - REACH, spot.y - REACH, spot.y + REACH, spot.y + REACH];
		let side = [-1, -1, -1, -1];
		for (let k = 0; k < sides; k++) {
			const n = tag[k];
			if (n < 0) continue;
			const dx = spots[n].x - spot.x;
			const dy = spots[n].y - spot.y;
			const len = Math.hypot(dx, dy);
			const back = halfOf(kinds[k], self) * (spots[n].inner ? 2 : 1) + (kinds[k] === 'none' ? 0 : 0.6);
			[bx, by, side] = cutBy(bx, by, side, spot.x + dx / 2 - (dx / len) * back, spot.y + dy / 2 - (dy / len) * back, dx, dy, k);
			if (bx.length < 3) break;
		}
		if (bx.length < 3) continue;

		// Each side of the block: where it starts, the way it runs, the way into the block, how long, and which neighbour's it is.
		const edges: { ax: number; ay: number; ux: number; uy: number; nx: number; ny: number; len: number; from: number }[] = [];
		for (let k = 0; k < bx.length; k++) {
			const k2 = (k + 1) % bx.length;
			const len = Math.hypot(bx[k2] - bx[k], by[k2] - by[k]);
			if (len < 0.01) continue;
			const ux = (bx[k2] - bx[k]) / len;
			const uy = (by[k2] - by[k]) / len;
			let nx = -uy;
			let ny = ux;
			if ((spot.x - bx[k]) * nx + (spot.y - by[k]) * ny < 0) {
				nx = -nx;
				ny = -ny;
			}
			edges.push({ ax: bx[k], ay: by[k], ux, uy, nx, ny, len, from: side[k] });
		}
		/** How far back from a spot on one side of the block a plot can go before it meets the plots of the other sides. */
		const room = (e: (typeof edges)[number], x: number, y: number) => {
			let least = Infinity;
			for (const o of edges) {
				if (o === e) continue;
				const off = (x - o.ax) * o.nx + (y - o.ay) * o.ny;
				const lean = 1 - (e.nx * o.nx + e.ny * o.ny);
				if (lean > 1e-3) least = Math.min(least, Math.max(0, off) / lean);
			}
			return least;
		};

		const roll = dice(Math.floor(hash(self, 7, SEED + 350) * 4294967296));
		const pick = () => {
			let t = roll();
			for (const one of look.roofs) {
				t -= one.share;
				if (t <= 0) return one;
			}
			return look.roofs[0];
		};
		const blockRoof = pick();
		const turn = ((quarters[Math.max(0, spot.quarter)].turn ?? 0) * Math.PI) / 180;
		const here: Rect[] = [];
		const fits = (r: Rect, least: number, mate?: Rect) => {
			for (const [a, b] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
				const x = r.x + r.c * r.hl * a - r.s * r.hw * b;
				const y = r.y + r.s * r.hl * a + r.c * r.hw * b;
				if (!onLand(x, y, least) || wetAt(g, x, y) || inPlace(x, y, 5) >= 0 || onWay(x, y, 0.2)) return false;
			}
			if (steepAt(g, r.x, r.y) > 0.3 || quarterAt(r.x, r.y) < 0) return false;
			for (const other of here) if (other !== mate && !apart(r, other, 1.2)) return false;
			return clear(r, 1.5);
		};

		// A block left open: a little market, its well or its cross in the middle, and the houses round it looking on.
		let ground = 0;
		for (let k = 0; k < bx.length; k++) {
			const k2 = (k + 1) % bx.length;
			ground += bx[k] * by[k2] - bx[k2] * by[k];
		}
		if (spot.open && look.grown && Math.abs(ground) / 2 < 19000) {
			let free = clear({ x: spot.x, y: spot.y, hl: 8, hw: 8, c: 1, s: 0 }, 2);
			const flat: number[] = [];
			for (let k = 0; k < bx.length && free; k++) {
				flat.push(bx[k], by[k]);
				free = onLand(bx[k], by[k], look.shore) && !wetAt(g, bx[k], by[k]) && inPlace(bx[k], by[k], 4) < 0 && !onWay(bx[k], by[k], 0) && depthAt(bx[k], by[k]) > 0.1;
			}
			if (free) {
				const paved = look === STYLES.old || look === STYLES.hall;
				things.push({ kind: 'patch', z: 5, pts: flat, tone: paved ? [182, 172, 152] : [198, 182, 148], a: paved ? 0.85 : 0.6, look: paved ? 'cobble' : 'plain', seed: self });
				const sort = roll();
				if (sort < 0.45) {
					things.push(round(spot.x, spot.y, 4.2, 3, 'flat', [150, 146, 138], 20), round(spot.x, spot.y, 2.4, 3.2, 'flat', [64, 84, 96], 21));
				} else if (sort < 0.7) {
					things.push(round(spot.x, spot.y, 4.5, 1.5, 'flat', [176, 170, 158], 20), round(spot.x, spot.y, 1.3, 13, 'flat', [196, 190, 176], 21));
				} else {
					const size = 9 + 5 * roll();
					things.push(round(spot.x, spot.y, size, size * 2 + 6, 'tree', [66, 108, 58]));
				}
				claim({ x: spot.x, y: spot.y, hl: 6, hw: 6, c: 1, s: 0 });
				// A stall or two, under whatever cloth was to hand.
				for (let n = 0, made = 0; n < 40 && made < 4 + Math.floor(roll() * 6); n++) {
					const x = spot.x + (roll() - 0.5) * 110;
					const y = spot.y + (roll() - 0.5) * 110;
					if (Math.hypot(x - spot.x, y - spot.y) < 14 || !edges.every((e) => (x - e.ax) * e.nx + (y - e.ay) * e.ny > 8)) continue;
					const turn2 = roll() * Math.PI;
					const stall: Rect = { x, y, hl: 4 + 2 * roll(), hw: 2.8 + roll(), c: Math.cos(turn2), s: Math.sin(turn2) };
					if (!here.every((other) => apart(stall, other, 3))) continue;
					here.push(stall);
					made++;
					const cloths: RGB[] = [[196, 70, 58], [222, 196, 120], [86, 120, 160], [226, 222, 208], [120, 150, 96], [196, 130, 60]];
					things.push(roof(x, y, stall.hl, stall.hw, stall.c, stall.s, 7, cloths[Math.floor(roll() * cloths.length)], { form: 'awning', cloth: 'cloth', rise: 0, z: 29, seed: n }));
				}
				for (let k = 0; k < bx.length; k++) tread((bx[k] + spot.x) / 2, (by[k] + spot.y) / 2, 900);
				// The ways round it are there whether or not a house of its own stands on them.
				for (let k = 0; k < sides; k++) {
					if (kinds[k] !== 'none' && kinds[k] !== 'laid') ways.get(Math.min(self, tag[k]) * 65536 + Math.max(self, tag[k]))!.used = true;
				}
				for (const r of here) claim(r);
				squares++;
				continue;
			}
		}

		// A quarter nobody laid out: every side of the block built up house against house, more crammed in behind them,
		// none of them quite square to the next, and what is left over a court, a garden, a tree.
		if (look.grown) {
			const grown = look.grown;
			const wont = pick().cloth;
			const inBlock = (r: Rect, by2: number) => {
				for (const [a, b] of CORNERS) {
					const x = r.x + r.c * r.hl * a - r.s * r.hw * b;
					const y = r.y + r.s * r.hl * a + r.c * r.hw * b;
					for (const e of edges) if ((x - e.ax) * e.nx + (y - e.ay) * e.ny < by2) return false;
				}
				return true;
			};
			const loose = (r: Rect, mate?: Rect) => {
				for (const [a, b] of [[0, 0], ...CORNERS]) {
					const x = r.x + r.c * r.hl * a - r.s * r.hw * b;
					const y = r.y + r.s * r.hl * a + r.c * r.hw * b;
					if (!onLand(x, y, look.shore) || wetAt(g, x, y) || inPlace(x, y, 4) >= 0 || onWay(x, y, 0.2)) return false;
				}
				// Nothing stands where the town is not: beyond its edge, or under its wall.
				if (steepAt(g, r.x, r.y) > 0.3 || quarterAt(r.x, r.y) < 0) return false;
				for (const other of here) if (other !== mate && !apart(r, other, -grown.lap)) return false;
				return clear(r, 1);
			};
			const nearEdge = (x: number, y: number) => {
				let which = edges[0];
				let least = Infinity;
				for (const e of edges) {
					const off = (x - e.ax) * e.nx + (y - e.ay) * e.ny;
					if (off < least) [least, which] = [off, e];
				}
				return which;
			};
			const inside = (by2: number): [number, number] | undefined => {
				for (let n = 0; n < 8; n++) {
					const x = spot.x + (roll() - 0.5) * 2 * REACH;
					const y = spot.y + (roll() - 0.5) * 2 * REACH;
					if (edges.every((e) => (x - e.ax) * e.nx + (y - e.ay) * e.ny > by2)) return [x, y];
				}
				return undefined;
			};
			/** Raises a house on its footing, and whatever has been built on to it since. */
			const put = (house: Rect, behind: boolean) => {
				here.push(house);
				count(house.x, house.y);
				if (behind || look === STYLES.stores) {
					barns++;
					const name = quarters[Math.max(0, spot.quarter)].name;
					sheds.set(name, (sheds.get(name) ?? 0) + 1);
				}
				else {
					houses++;
					tally.set(quarters[Math.max(0, spot.quarter)].name, (tally.get(quarters[Math.max(0, spot.quarter)].name) ?? 0) + 1);
				}
				tread(house.x, house.y, house.hl * house.hw * 4 * (look === STYLES.stores ? 3 : 1.7));
				// Neighbours build alike more often than not, and no two roofs weather the same.
				let mine = pick();
				if (roll() < 0.5) for (let n = 0; n < 6 && mine.cloth !== wont; n++) mine = pick();
				const light = (roll() - 0.5) * 36;
				const tone: RGB = [mine.tone[0] + light + (roll() - 0.5) * 16, mine.tone[1] + light * 0.92 + (roll() - 0.5) * 12, mine.tone[2] + light * 0.85 + (roll() - 0.5) * 12];
				const tall = behind ? look.tall[0] * 0.7 + (look.tall[1] - look.tall[0]) * 0.4 * roll() : look.tall[0] + (look.tall[1] - look.tall[0]) * roll();
				const f = roll();
				let form: Roof['form'] = 'gable';
				if (mine.cloth === 'lead' || (mine.cloth === 'stone' && f < 0.25)) form = 'flat';
				else if (look === STYLES.works && house.hl > 30 && f < 0.5) form = 'saw';
				else if (f < look.hip) form = 'hip';
				else if (behind && f > 0.78) form = 'lean';
				const rise = form === 'flat' ? 0 : form === 'lean' ? Math.min(house.hw * 0.7, 6) : Math.min(house.hw * (mine.cloth === 'thatch' ? 0.95 : 0.55 + 0.4 * roll()), 14);
				const stacks = look === STYLES.stores || (look === STYLES.works && house.hl > 30) ? 0 : behind ? (roll() < 0.3 ? 1 : 0) : roll() < 0.8 ? (house.hl > 13 && roll() < 0.35 ? 2 : 1) : 0;
				things.push(roof(house.x, house.y, house.hl, house.hw, house.c, house.s, tall, tone, { cloth: mine.cloth, form, rise, stacks, seed: Math.floor(roll() * 65536) }));
				if (roll() < look.wing) {
					// An outshot down one side, under a roof leaning on the house.
					const side = roll() < 0.5 ? -1 : 1;
					const ol = house.hl * (0.35 + 0.5 * roll());
					const ow = 2.4 + 2.6 * roll();
					const at = (roll() - 0.5) * 2 * (house.hl - ol);
					const out: Rect = { x: house.x + house.c * at - house.s * side * (house.hw + ow - 0.8), y: house.y + house.s * at + house.c * side * (house.hw + ow - 0.8), hl: ol, hw: ow, c: house.c * side, s: house.s * side };
					if (inBlock(out, -1.5) && loose(out, house)) {
						here.push(out);
						things.push(roof(out.x, out.y, out.hl, out.hw, out.c, out.s, tall * 0.5, [tone[0] - 10, tone[1] - 9, tone[2] - 8], { cloth: mine.cloth === 'lead' ? 'slate' : mine.cloth, form: 'lean', rise: Math.min(ow * 1.1, 5), z: 29, seed: Math.floor(roll() * 65536) }));
					}
				}
				if (!behind && form !== 'flat' && form !== 'saw' && house.hl > 8 && roll() < look.wing * 0.55) {
					// A wing across one end of it: the house an L, or near enough.
					const end = roll() < 0.5 ? -1 : 1;
					const side = roll() < 0.5 ? -1 : 1;
					const wl = house.hw * (0.95 + 0.8 * roll());
					const wide = Math.min(house.hl * (0.3 + 0.22 * roll()), house.hw * 1.1);
					const wing: Rect = {
						x: house.x + house.c * end * (house.hl - wide) - house.s * side * (wl - house.hw * 0.25),
						y: house.y + house.s * end * (house.hl - wide) + house.c * side * (wl - house.hw * 0.25),
						hl: wl,
						hw: wide,
						c: -house.s,
						s: house.c
					};
					if (inBlock(wing, -1.5) && loose(wing, house)) {
						here.push(wing);
						things.push(roof(wing.x, wing.y, wing.hl, wing.hw, wing.c, wing.s, tall, tone, { cloth: mine.cloth, form: 'gable', rise: Math.min(wide * 0.75, rise), seed: Math.floor(roll() * 65536) }));
					}
				}
				// A stair turret, on the houses of those who could pay for one.
				if (!behind && roll() < (look === STYLES.hall ? 0.1 : look === STYLES.old ? 0.05 : 0.015)) {
					const a = roll() < 0.5 ? -1 : 1;
					const b = roll() < 0.5 ? -1 : 1;
					things.push(round(house.x + house.c * house.hl * a - house.s * house.hw * b, house.y + house.s * house.hl * a + house.c * house.hw * b, 3.6 + 1.6 * roll(), tall + 9 + 6 * roll(), 'cone', roll() < 0.6 ? [104, 106, 118] : [160, 88, 62], 31));
				}
			};

			// Along each side of the block that a way runs along.
			const full = smoothstep(0, 0.16, depthAt(spot.x, spot.y));
			for (const e of edges) {
				const kind = e.from < 0 ? 'none' : kinds[e.from];
				if (kind === 'none') continue;
				const key = kind === 'laid' ? -1 : Math.min(self, tag[e.from]) * 65536 + Math.max(self, tag[e.from]);
				let t = roll() * 3;
				let last: Rect | undefined;
				for (let guard = 0; guard < 140 && t < e.len - 5; guard++) {
					// A way through to the court behind.
					if (roll() < look.gap) {
						t += 3 + roll() * (look.gapMost - 3);
						last = undefined;
						continue;
					}
					const wide = Math.min(look.lot[0] + (look.lot[1] - look.lot[0]) * roll() * roll(), Math.max(8, e.len - t));
					const deep = look.deep[0] + (look.deep[1] - look.deep[0]) * roll();
					const back = look.back[0] + (look.back[1] - look.back[0]) * roll() * roll();
					const mx = e.ax + e.ux * (t + wide / 2);
					const my = e.ay + e.uy * (t + wide / 2);
					t += wide - roll() * grown.lap * 0.8;
					// The town thins out at its edge.
					if (roll() > smoothstep(0, 0.16, depthAt(mx, my)) * 0.97 + 0.03) {
						last = undefined;
						continue;
					}
					const skew = (roll() - 0.5) * 2 * grown.skew;
					// Gable to the street, as often as not: a narrow front was all most could pay for.
					const endOn = deep > wide * 1.15 || roll() < 0.2;
					const [ac, as] = endOn ? [e.nx, e.ny] : [e.ux, e.uy];
					const c = ac * Math.cos(skew) - as * Math.sin(skew);
					const s = ac * Math.sin(skew) + as * Math.cos(skew);
					let house: Rect | undefined;
					for (let less = 0; less < 3 && !house; less++) {
						const d = deep * (1 - 0.27 * less);
						const poke = (Math.abs(Math.sin(skew)) * Math.max(wide, d)) / 2;
						const hx = mx + e.nx * (back + poke + d / 2);
						const hy = my + e.ny * (back + poke + d / 2);
						const r: Rect = endOn ? { x: hx, y: hy, hl: d / 2, hw: wide / 2, c, s } : { x: hx, y: hy, hl: wide / 2, hw: d / 2, c, s };
						if (inBlock(r, -1.5) && loose(r, last)) house = r;
					}
					if (!house) {
						last = undefined;
						continue;
					}
					put(house, false);
					last = house;
					if (key >= 0) ways.get(key)!.used = true;
				}
			}

			// Behind them, whatever there was room for.
			let area = 0;
			for (let k = 0; k < bx.length; k++) {
				const k2 = (k + 1) % bx.length;
				area += bx[k] * by[k2] - bx[k2] * by[k];
			}
			area = Math.abs(area) / 2;
			const want = Math.floor((area * grown.fill * full) / 430 + roll());
			for (let n = 0, made = 0; n < want * 6 && made < want; n++) {
				const at = inside(5);
				if (!at) continue;
				const e = nearEdge(at[0], at[1]);
				// Square to the nearest street, more or less; or to nothing at all.
				let turn2 = Math.atan2(e.uy, e.ux) + (roll() - 0.5) * 4.4 * grown.skew + (roll() < 0.5 ? Math.PI / 2 : 0);
				if (roll() < 0.2) turn2 = roll() * Math.PI;
				const big = look === STYLES.stores ? roll() < 0.7 : look === STYLES.works && roll() < 0.3;
				const r: Rect = { x: at[0], y: at[1], hl: big ? 14 + 16 * roll() : 7 + 10 * roll(), hw: big ? 9 + 7 * roll() : 5 + 4.5 * roll(), c: Math.cos(turn2), s: Math.sin(turn2) };
				if (!inBlock(r, 0.5) || !loose(r)) continue;
				put(r, true);
				made++;
			}

			// And in what is left: a garden behind a wall or a fence, a tree, a well.
			const soft: Rect[] = [];
			const gardens = Math.floor((area * grown.green * full) / 700);
			for (let n = 0; n < gardens * 5 && soft.length < gardens; n++) {
				const at = inside(4);
				if (!at) continue;
				const e = nearEdge(at[0], at[1]);
				const r: Rect = { x: at[0], y: at[1], hl: 8 + 14 * roll(), hw: 6 + 9 * roll(), c: e.ux, s: e.uy };
				if (!inBlock(r, 1) || !here.every((other) => apart(r, other, 0.6)) || !soft.every((other) => apart(r, other, 0.6))) continue;
				if (wetAt(g, r.x, r.y) || !onLand(r.x, r.y, 40) || inPlace(r.x, r.y, r.hl + 3) >= 0 || onWay(r.x, r.y, r.hl) || quarterAt(r.x, r.y) < 0 || !clear(r, 1)) continue;
				soft.push(r);
				const beds = roll() < 0.6;
				const walled = look.fence === 'wall';
				things.push(
					plot(r.x, r.y, r.hl, r.hw, r.c, r.s, beds ? [112 + 20 * roll(), 146 + 14 * roll(), 80] : [122, 158 + 8 * roll(), 86], beds ? 'beds' : 'grass', {
						a: 0.88,
						seed: Math.floor(roll() * 65536),
						rim: walled ? { tone: [150, 146, 136], wide: 0.9, tall: 5 } : { tone: [112, 90, 64], wide: 0.5, tall: 3 }
					})
				);
				for (let k = 0; k < (walled ? 3 : 1); k++) {
					if (roll() > 0.5) continue;
					const a = (roll() - 0.5) * 2 * (r.hl - 4);
					const b = (roll() - 0.5) * 2 * (r.hw - 4);
					const size = walled ? 6 + 6 * roll() : 4.5 + 3.5 * roll();
					const shade = 0.85 + 0.3 * roll();
					things.push(round(r.x + r.c * a - r.s * b, r.y + r.s * a + r.c * b, size, size * 2 + 4, 'tree', [70 * shade, 112 * shade, 60 * shade]));
				}
			}
			for (let n = 0; n < area / 1100; n++) {
				const at = inside(6);
				if (!at) continue;
				const probe: Rect = { x: at[0], y: at[1], hl: 4, hw: 4, c: 1, s: 0 };
				if (!here.every((other) => apart(probe, other, 2.5)) || !soft.every((other) => apart(probe, other, 1)) || wetAt(g, at[0], at[1]) || !onLand(at[0], at[1], 30) || inPlace(at[0], at[1], 6) >= 0 || quarterAt(at[0], at[1]) < 0 || !clear(probe, 1)) continue;
				const farm = look === STYLES.town ? roll() : 1;
				if (farm < 0.3) {
					// The year's hay, and what came out of the byre.
					things.push(round(at[0], at[1], 4 + 2.5 * roll(), 9 + 4 * roll(), 'dome', [204 + 20 * roll(), 176 + 14 * roll(), 98], 24));
					if (roll() < 0.5) things.push(round(at[0] + 9 * (roll() - 0.5), at[1] + 9 * (roll() - 0.5), 2.4 + roll(), 2, 'heap', [96, 78, 54], 22));
				} else if (roll() < 0.25 + grown.green) {
					const size = 4.5 + 4 * roll();
					const shade = 0.85 + 0.3 * roll();
					things.push(round(at[0], at[1], size, size * 2 + 4, 'tree', [70 * shade, 112 * shade, 60 * shade]));
				} else if (roll() < 0.3) {
					things.push(round(at[0], at[1], 2.6, 3, 'flat', [150, 146, 138], 20), round(at[0], at[1], 1.4, 3.2, 'flat', [60, 78, 90], 21));
				}
			}
			for (const r of here) claim(r);
			continue;
		}

		for (const e of edges) {
			const kind = e.from < 0 ? 'none' : kinds[e.from];
			if (kind === 'none') continue;
			// In a quarter built in rows only the long sides of a block have houses.
			if (look.rows && Math.abs(e.ux * Math.cos(turn) + e.uy * Math.sin(turn)) < 0.8) continue;
			const key = kind === 'laid' ? -1 : Math.min(self, tag[e.from]) * 65536 + Math.max(self, tag[e.from]);
			let t = look.rows ? 2 : roll() * 6;
			let last: Rect | undefined;
			for (let guard = 0; guard < 80 && t < e.len - look.lot[0]; guard++) {
				let wide = look.lot[0] + (look.lot[1] - look.lot[0]) * roll() * roll();
				if (t + wide > e.len) wide = e.len - t;
				if (e.len - (t + wide) < look.lot[0] * 0.7) wide = e.len - t;
				const deep = look.deep[0] + (look.deep[1] - look.deep[0]) * roll();
				const back = look.back[0] + (look.back[1] - look.back[0]) * roll() * roll();
				const open = roll() < look.gap ? 2 + roll() * (look.gapMost - 2) : 0;
				const front = Math.max(look.lot[0] * 0.7, wide - open);
				const mx = e.ax + e.ux * (t + front / 2);
				const my = e.ay + e.uy * (t + front / 2);
				const depth = depthAt(mx, my);
				t += wide;
				// The town thins out at its edge: a plot here and a gap there.
				if (roll() > smoothstep(0, 0.16, depth) * 0.97 + 0.03) {
					last = undefined;
					continue;
				}
				const hx = mx + e.nx * (back + deep / 2);
				const hy = my + e.ny * (back + deep / 2);
				// Its ridge runs along the street, unless the house is deeper than it is wide: then its gable faces the street.
				const endOn = deep > front * 1.25;
				const house: Rect = endOn ? { x: hx, y: hy, hl: deep / 2, hw: front / 2, c: e.nx, s: e.ny } : { x: hx, y: hy, hl: front / 2, hw: deep / 2, c: e.ux, s: e.uy };
				if (room(e, mx, my) < back + deep + 1 || !fits(house, look.shore, last)) {
					last = undefined;
					continue;
				}
				here.push(house);
				count(house.x, house.y);
				last = open ? undefined : house;
				houses++;
				tally.set(quarters[Math.max(0, spot.quarter)].name, (tally.get(quarters[Math.max(0, spot.quarter)].name) ?? 0) + 1);
				if (key >= 0) ways.get(key)!.used = true;
				// Round a warehouse the ground is all carts and feet.
				tread(hx, hy, front * deep * (look.rows && !look.alike ? 3.6 : 1.6));

				// The roof.
				const mine = look.alike ? blockRoof : pick();
				const shift = (roll() - 0.5) * (look.alike ? 8 : 22);
				const tone: RGB = [mine.tone[0] + shift, mine.tone[1] + shift * 0.9, mine.tone[2] + shift * 0.8];
				const tall = look.tall[0] + (look.tall[1] - look.tall[0]) * roll();
				const flat = mine.cloth === 'lead' || (mine.cloth === 'stone' && roll() < 0.3);
				things.push(
					roof(house.x, house.y, house.hl, house.hw, house.c, house.s, tall, tone, {
						cloth: mine.cloth,
						form: flat ? 'flat' : look === STYLES.works && front > 70 && roll() < 0.45 ? 'saw' : roll() < look.hip ? 'hip' : 'gable',
						rise: flat ? 0 : Math.min(house.hw * (mine.cloth === 'thatch' ? 0.9 : 0.7), 12),
						stacks: look === STYLES.stores ? 0 : roll() < 0.75 ? (front > 30 && roll() < 0.4 ? 2 : 1) : 0,
						seed: Math.floor(roll() * 65536)
					})
				);
				// A wing built out behind.
				if (roll() < look.wing && !endOn) {
					const wl = (4 + deep * 0.3 * roll() + 5) / 2;
					const wwide = front * (0.28 + 0.2 * roll()) * 0.5;
					const at = (roll() < 0.5 ? -1 : 1) * (front / 2 - wwide);
					const wing: Rect = { x: hx + e.ux * at + e.nx * (deep / 2 + wl - 0.5), y: hy + e.uy * at + e.ny * (deep / 2 + wl - 0.5), hl: wl, hw: wwide, c: e.nx, s: e.ny };
					if (room(e, mx, my) > back + deep + wl * 2 + 2 && fits(wing, look.shore, house)) {
						here.push(wing);
						things.push(roof(wing.x, wing.y, wing.hl, wing.hw, wing.c, wing.s, tall * 0.8, tone, { cloth: mine.cloth, form: roll() < 0.4 ? 'lean' : 'gable', rise: Math.min(wwide * 0.7, 6), seed: Math.floor(roll() * 65536) }));
					}
				}

				// The plot behind: as far back as it can go, and no further than plots go here.
				const lx = e.ax + e.ux * (t - wide);
				const ly = e.ay + e.uy * (t - wide);
				const rx = e.ax + e.ux * t;
				const ry = e.ay + e.uy * t;
				const dl = Math.min(look.cap + back + deep, room(e, lx, ly) - 1);
				const dr = Math.min(look.cap + back + deep, room(e, rx, ry) - 1);
				if (Math.max(dl, dr) < back + deep + 6 || look.yard === 'sand') continue;
				const yard: number[] = [lx, ly, rx, ry, rx + e.nx * Math.max(1, dr), ry + e.ny * Math.max(1, dr), lx + e.nx * Math.max(1, dl), ly + e.ny * Math.max(1, dl)];
				// No yard is laid over a brook, nor through a place or a street.
				let free = true;
				for (let a = 0; a <= 4 && free; a++) {
					for (let b = 1; b <= 4 && free; b++) {
						const x = lx + ((rx - lx) * a) / 4 + (e.nx * (dl + ((dr - dl) * a) / 4) * b) / 4;
						const y = ly + ((ry - ly) * a) / 4 + (e.ny * (dl + ((dr - dl) * a) / 4) * b) / 4;
						free = !wetAt(g, x, y) && inPlace(x, y, 3) < 0 && !onWay(x, y, 1) && onLand(x, y, 150);
					}
				}
				if (!free) continue;
				const sort = roll();
				let tone2: RGB;
				let kind2: 'beds' | 'grass' | 'plain' | 'cobble' | 'cinder' = 'plain';
				if (look.yard === 'garden') {
					if (sort < 0.5) [tone2, kind2] = [[112 + 20 * roll(), 146 + 14 * roll(), 80], 'beds'];
					else if (sort < 0.78) [tone2, kind2] = [[122, 158 + 8 * roll(), 86], 'grass'];
					else tone2 = [178, 160, 124];
				} else if (look.yard === 'court') {
					if (sort < 0.62) [tone2, kind2] = [[168, 162, 150], 'cobble'];
					else if (sort < 0.85) [tone2, kind2] = [[116, 148, 84], 'beds'];
					else tone2 = [172, 156, 126];
				} else if (look.yard === 'cinder') [tone2, kind2] = [[128, 122, 116], 'cinder'];
				else tone2 = [182, 164, 128];
				things.push({ kind: 'patch', z: 5, pts: yard, tone: tone2, a: 0.86, look: kind2, seed: Math.floor(roll() * 65536) });
				// A fence, wall or hedge down the side of it, and across the back.
				if (look.fence !== 'none') {
					const [ft, fh]: [RGB, number] = look.fence === 'wall' ? [[146, 142, 134], 5] : look.fence === 'hedge' ? [[72, 106, 60], 5] : [[112, 90, 64], 4];
					const line = roll() < 0.3 && look.fence === 'wall' && look.yard === 'garden' ? 'hedge' : look.fence;
					things.push(stroke([rx + e.nx * back, ry + e.ny * back, yard[4], yard[5], yard[6], yard[7]], line === 'hedge' ? 1.5 : 0.7, line === 'hedge' ? [72, 106, 60] : ft, line, { z: 16, tall: fh, seed: Math.floor(roll() * 65536) }));
				}
				// And in it: a shed against the back fence, a fruit tree.
				const spare = Math.min(dl, dr) - back - deep;
				if (spare > 16 && roll() < (look.yard === 'garden' ? 0.4 : 0.55)) {
					const shed: Rect = { x: (lx + rx) / 2 + e.nx * (Math.min(dl, dr) - 6) + e.ux * (roll() - 0.5) * (wide - 12), y: (ly + ry) / 2 + e.ny * (Math.min(dl, dr) - 6) + e.uy * (roll() - 0.5) * (wide - 12), hl: 4 + 3 * roll(), hw: 3.2 + 1.5 * roll(), c: e.ux, s: e.uy };
					if (fits(shed, look.shore)) {
						here.push(shed);
						barns++;
						count(shed.x, shed.y);
						things.push(roof(shed.x, shed.y, shed.hl, shed.hw, shed.c, shed.s, 7, [118 + 30 * roll(), 100 + 24 * roll(), 80 + 16 * roll()], { cloth: 'plank', form: roll() < 0.5 ? 'lean' : 'gable', rise: 2.5, z: 29, seed: Math.floor(roll() * 65536) }));
					}
				}
				// Fruit trees, and in a big garden trees for their own sake.
				const grand = look === STYLES.hall;
				for (let n = 0; n < (grand ? 3 : 1); n++) {
					if (spare < 22 || kind2 === 'cobble' || kind2 === 'cinder' || roll() > (grand ? 0.75 : 0.42)) continue;
					const tx = (lx + rx) / 2 + e.nx * (back + deep + 8 + roll() * (spare - 14)) + e.ux * (roll() - 0.5) * (wide - 10);
					const ty = (ly + ry) / 2 + e.ny * (back + deep + 8 + roll() * (spare - 14)) + e.uy * (roll() - 0.5) * (wide - 10);
					const tone3 = 0.85 + 0.3 * roll();
					const size = grand ? 7 + 6 * roll() : 5 + 4 * roll();
					const tree: Rect = { x: tx, y: ty, hl: size * 0.6, hw: size * 0.6, c: 1, s: 0 };
					if (here.every((other) => apart(tree, other, 1))) things.push(round(tx, ty, size, size * 2 + 4, 'tree', [70 * tone3, 112 * tone3, 60 * tone3]));
				}
			}
		}
		for (const r of here) claim(r);
	}
	log(`${houses} houses built (${[...tally].map(([name, count]) => `${name} ${count}`).join(', ')}), ${barns} barns, byres, workshops and stores behind them (${[...sheds].map(([name, count]) => `${name} ${count}`).join(', ')}), and ${squares} little markets left open`);

	/** Where a street crosses running water it does so on a bridge: its parapets, a little wider than the street. */
	const bridge = (pts: number[], half: number) => {
		let span: number[] = [];
		const close = () => {
			if (span.length >= 4) things.push(stroke(span, half + 2.2, [150, 146, 136], 'wall', { z: 11.5, tall: 4, seed: span.length }));
			span = [];
		};
		for (let k = 0; k + 3 < pts.length; k += 2) {
			const len = Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]);
			const steps = Math.max(1, Math.ceil(len / 6));
			for (let n = 0; n <= steps; n++) {
				const x = pts[k] + ((pts[k + 2] - pts[k]) * n) / steps;
				const y = pts[k + 1] + ((pts[k + 3] - pts[k + 1]) * n) / steps;
				if (wetAt(g, x, y) && shoreAt(g, x, y) > 60) span.push(x, y);
				else close();
			}
		}
		close();
	};

	// The ways between the blocks: only those that houses stand along.
	let stretches = 0;
	for (const way of ways.values()) {
		if (!way.used) continue;
		const mx = (way.ax + way.bx) / 2;
		const my = (way.ay + way.by) / 2;
		if (!onLand(mx, my, 150) || !onLand(way.ax, way.ay, 110) || !onLand(way.bx, way.by, 110)) continue;
		// A street ends where the town does: not out in the fields.
		const whole = Math.hypot(way.bx - way.ax, way.by - way.ay);
		const parts = Math.max(1, Math.ceil(whole / 14));
		const out = (n: number) => depthAt(way.ax + ((way.bx - way.ax) * n) / parts, way.ay + ((way.by - way.ay) * n) / parts) <= 0.03;
		let first = 0;
		let last = parts;
		while (first < last && out(first)) first++;
		while (last > first && out(last)) last--;
		if ((last - first) * 14 < 24) continue;
		first = Math.max(0, first - 1);
		last = Math.min(parts, last + 1);
		[way.ax, way.ay, way.bx, way.by] = [
			way.ax + ((way.bx - way.ax) * first) / parts,
			way.ay + ((way.by - way.ay) * first) / parts,
			way.ax + ((way.bx - way.ax) * last) / parts,
			way.ay + ((way.by - way.ay) * last) / parts
		];
		const { half, tone, look } = STREETS[way.kind];
		// A street laid over sand is sand trodden hard.
		const sandy = sandAt(g, mx, my);
		const shade: RGB = [tone[0] + 10 * sandy, tone[1] + 8 * sandy, tone[2] + 2 * sandy];
		things.push(stroke([way.ax, way.ay, way.bx, way.by], half + 0.6, shade, look, { z: 12, seed: stretches }));
		bridge([way.ax, way.ay, way.bx, way.by], half);
		const len = Math.hypot(way.bx - way.ax, way.by - way.ay);
		for (let t = 0; t <= len; t += WAY) tread(way.ax + ((way.bx - way.ax) * t) / len, way.ay + ((way.by - way.ay) * t) / len, half * 2 * WAY * 1.5);
		stretches++;
	}
	// The hand-laid streets, each along its own line: a verge first where it runs through open country.
	for (const street of streets) {
		const { half, tone, look } = STREETS[street.kind];
		const pts = street.pts;
		if (street.kind === 'road') things.push(stroke(pts, half + 4, [120, 108, 80], 'earth', { z: 10, a: 0.55, seed: 1 }));
		things.push(stroke(pts, half + 0.6, tone, look, { z: street.kind === 'track' ? 11 : 13, seed: 2 }));
		if (street.kind !== 'track') bridge(pts, half);
		for (let k = 0; k < pts.length; k += 2) if (quarterAt(pts[k], pts[k + 1]) >= 0) tread(pts[k], pts[k + 1], half * 2 * 20 * 1.5);
	}
	log(`${stretches} stretches of street between them`);

	// ----------------------------------------------------------------- the rest
	const before = things.length;
	raisePlaces(site);
	for (const p of places) {
		if (p.spec.open) continue;
		for (let a = -p.hl; a <= p.hl; a += WAY) {
			for (let b = -p.hw; b <= p.hw; b += WAY) tread(p.x + p.c * a - p.s * b, p.y + p.s * a + p.c * b, WAY * WAY * 0.8);
		}
	}
	scatterLife(site);
	const town = { ...roofs };
	for (let k = before; k < things.length; k++) {
		const t = things[k];
		if (t.kind === 'roof' && t.form !== 'awning' && t.form !== 'deck' && t.z >= 29 && t.z <= 31 && t.hl * t.hw * 4 >= 60) count(t.x, t.y);
	}
	log(`${roofs.in + roofs.out} roofs in all: ${roofs.in} inside the wall (${roofs.in - town.in} of them the named places') and ${roofs.out} outside it (${roofs.out - town.out} of them farms, cottages, sheds and the places out there)`);

	// How trodden the ground is, and how sooty.
	const trodden = blur(footing, 2.6);
	for (let i = 0; i < trodden.d.length; i++) trodden.d[i] = clamp(trodden.d[i] * 3.4);
	const sooty: Grid = { w: ww, h: wh, d: new Float32Array(ww * wh) };
	for (const [sx, sy, reach] of site.soots) {
		for (let j = Math.max(0, Math.floor((sy - reach) / WAY)); j <= Math.min(wh - 1, Math.ceil((sy + reach) / WAY)); j++) {
			for (let i = Math.max(0, Math.floor((sx - reach) / WAY)); i <= Math.min(ww - 1, Math.ceil((sx + reach) / WAY)); i++) {
				const far = Math.hypot((i + 0.5) * WAY - sx, (j + 0.5) * WAY - sy) / reach;
				if (far < 1) sooty.d[j * ww + i] = Math.max(sooty.d[j * ww + i], (1 - far * far) * 0.8);
			}
		}
	}
	const soot = blur(sooty, 2);
	const read = (grid: Grid, x: number, y: number) => {
		const fi = clamp(x / WAY - 0.5, 0, ww - 1.001);
		const fj = clamp(y / WAY - 0.5, 0, wh - 1.001);
		const i = Math.floor(fi);
		const j = Math.floor(fj);
		const tx = fi - i;
		const ty = fj - j;
		const at = j * ww + i;
		return (grid.d[at] * (1 - tx) + grid.d[at + 1] * tx) * (1 - ty) + (grid.d[at + ww] * (1 - tx) + grid.d[at + ww + 1] * tx) * ty;
	};
	return {
		things,
		look: { trod: (x, y) => read(trodden, x, y), soot: (x, y) => read(soot, x, y), town: (x, y) => read(within, x, y) },
		after: (sh) => {
			for (const each of site.afters) each(sh);
		}
	};
}

/** Draws everything the town is made of over the painted ground. */
export function drawTown(_g: Ground, town: Town, sh: Sheet) {
	drawThings(sh, town.things);
}
