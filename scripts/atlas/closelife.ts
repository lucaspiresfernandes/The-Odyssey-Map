// What fills a close-up in between what was built: boats, on the water
// and drawn up out of it, trees along the hedges and the brooks, farms in
// the fields with their stacks and ponds, carts on the roads, sheep. None
// of it is named by a marker. It is what the place would have.

import { clamp, fbm, sampleLinear, smoothstep } from './fields.ts';
import { dice, hash, type Sheet } from './closedraw.ts';
import { beachAt, fieldAt, sandAt, shoreAt, steepAt, wetAt, type Field } from './closeground.ts';
import { SEED } from './closeland.ts';
import { plot, roof, round, smoke, stroke, type RGB, type Thing } from './closethings.ts';
import type { Rect, Site } from './closetown.ts';

export type BoatKind = 'skiff' | 'lugger' | 'cog' | 'cutter' | 'hulk' | 'barge';

/** What boats are painted: tar, bare wood, and the colours a fisherman has a pot of. */
const PAINT: RGB[] = [
	[52, 48, 46],
	[52, 48, 46],
	[126, 104, 80],
	[98, 80, 62],
	[58, 98, 140],
	[70, 118, 96],
	[150, 62, 52],
	[214, 208, 196],
	[196, 160, 70]
];
const SAILS: RGB[] = [
	[162, 104, 66],
	[140, 70, 56],
	[206, 190, 156],
	[176, 130, 84]
];
const SPAR: RGB = [98, 78, 58];

// A hull from above, bow to the right: its starboard side, in parts of its half length and half beam.
const SIDE: [number, number][] = [
	[1, 0],
	[0.78, 0.5],
	[0.5, 0.82],
	[0.15, 0.98],
	[-0.3, 1],
	[-0.7, 0.88],
	[-1, 0.5]
];
const HULL: [number, number][] = [...SIDE, ...SIDE.slice(1).reverse().map(([a, b]) => [a, -b] as [number, number])];
const LIGHTER: [number, number][] = [
	[1, 0.7],
	[0.9, 1],
	[-0.9, 1],
	[-1, 0.7],
	[-1, -0.7],
	[-0.9, -1],
	[0.9, -1],
	[1, -0.7]
];

/** How long each kind of boat is for its beam. */
const BEAM: Record<BoatKind, number> = { skiff: 0.36, lugger: 0.31, cog: 0.28, cutter: 0.235, hulk: 0.3, barge: 0.34 };

/**
 * A boat seen from above: (x, y) its middle, `long` its length in feet,
 * (c, s) the way its bow points. `over` turns a small boat keel up, as one
 * is left on a beach.
 */
export function boat(x: number, y: number, long: number, c: number, s: number, kind: BoatKind, seed: number, over = false): Thing[] {
	const roll = dice(seed * 7919 + 13);
	const L = long / 2;
	const B = (long * BEAM[kind]) / 2;
	const at = (a: number, b: number): [number, number] => [x + c * a - s * b, y + s * a + c * b];
	/** Part of the hull's own shape: what lies between two stations of its length, drawn in by `scale`. */
	const part = (from: number, to: number, scale = 1) => {
		const pts: number[] = [];
		const cut = (a: number): number => {
			// The half beam at a station, read off the hull's side.
			for (let k = 0; k + 1 < SIDE.length; k++) {
				const [a0, b0] = SIDE[k];
				const [a1, b1] = SIDE[k + 1];
				if (a <= a0 && a >= a1) return b0 + ((b1 - b0) * (a0 - a)) / (a0 - a1 || 1);
			}
			return 0.5;
		};
		const side: [number, number][] = [[to, cut(to)], ...SIDE.filter(([a]) => a < to && a > from), [from, cut(from)]];
		for (const [a, b] of side) pts.push(...at(a * L * scale, b * B * scale));
		// The stem is one corner, not two.
		for (const [a, b] of side.reverse()) if (b > 1e-6) pts.push(...at(a * L * scale, -b * B * scale));
		return pts;
	};
	const whole = (shape: [number, number][], scale = 1) => shape.flatMap(([a, b]) => at(a * L * scale, b * B * scale));
	const paint = PAINT[Math.floor(roll() * PAINT.length)];
	const z = 20;
	const out: Thing[] = [];
	const patch = (pts: number[], tone: RGB, rest: Partial<Extract<Thing, { kind: 'patch' }>> = {}) => out.push({ kind: 'patch', z, pts, tone, a: 1, look: 'plain', seed, ...rest });
	const mast = (a: number, tall: number, r: number) => out.push(round(...at(a * L, 0), r, Math.min(tall, 126), 'flat', SPAR, 46));

	switch (kind) {
		case 'skiff': {
			if (over) {
				// Keel up: the bottom of it, tarred, and the keel down the middle.
				patch(whole(HULL), [paint[0] * 0.8, paint[1] * 0.8, paint[2] * 0.8], { tall: 2.5 });
				out.push(stroke([...at(-L * 0.9, 0), ...at(L * 0.9, 0)], 0.45, [40, 36, 34], 'plain', { z: z + 1, tall: 3 }));
				break;
			}
			patch(whole(HULL), [150 + 20 * roll(), 124 + 16 * roll(), 92 + 10 * roll()], { rim: { tone: paint, wide: 0.9, tall: 2.2 }, tall: 0.8 });
			for (const t of [-0.5, 0.05, 0.5]) {
				const w = B * 0.82 * (t > 0.1 ? 1 - (t - 0.1) * 0.8 : 1);
				out.push(stroke([...at(t * L, -w), ...at(t * L, w)], 0.5, [104, 82, 58], 'plain', { z: z + 1, tall: 1.6 }));
			}
			break;
		}
		case 'lugger': {
			patch(whole(HULL), [84, 70, 56], { rim: { tone: paint, wide: 1.2, tall: 4 }, tall: 1.5 });
			patch(part(0.42, 1, 0.9), [150, 124, 92], { z: z + 1, tall: 3.4, look: 'planks' });
			patch(part(-1, -0.5, 0.9), [144, 118, 88], { z: z + 1, tall: 3.4, look: 'planks' });
			mast(0.3, long * 0.95, 0.7);
			if (long > 30) mast(-0.6, long * 0.6, 0.55);
			const sail = SAILS[Math.floor(roll() * SAILS.length)];
			const off = B * (roll() < 0.5 ? 0.3 : -0.3);
			out.push(stroke([...at(-0.45 * L, off), ...at(0.62 * L, off)], 1, sail, 'plain', { z: z + 3, tall: 5.5 }));
			if (roll() < 0.7) out.push(round(...at(-0.72 * L, 0), B * 0.42, 4.5, 'heap', [84, 98, 96], z + 2));
			break;
		}
		case 'barge': {
			patch(whole(LIGHTER), [70, 60, 50], { rim: { tone: [104, 86, 66], wide: 1.4, tall: 3.5 }, tall: 1 });
			const load: RGB = [
				[46, 44, 46],
				[226, 222, 212],
				[214, 196, 150],
				[140, 84, 60]
			][Math.floor(roll() * 4)] as RGB;
			for (const t of [-0.5, 0, 0.5]) if (roll() < 0.8) out.push(round(...at(t * L, 0), B * 0.72, 5, 'heap', load, z + 1));
			break;
		}
		case 'hulk': {
			patch(whole(HULL), [132, 114, 92], { rim: { tone: [78, 66, 56], wide: 1.8, tall: 7 }, tall: 5, look: 'planks' });
			out.push(roof(x, y, L * 0.62, B * 0.78, c, s, 11, [122, 104, 86], { cloth: 'plank', rise: 4, z: z + 2, seed }));
			break;
		}
		case 'cog': {
			const band: RGB = [
				[72, 56, 44],
				[48, 44, 44],
				[104, 72, 48],
				[60, 70, 62]
			][Math.floor(roll() * 4)] as RGB;
			patch(whole(HULL), [172, 146, 108], { rim: { tone: band, wide: 1.9, tall: 8 }, tall: 6, look: 'planks' });
			patch(part(0.56, 1, 0.9), [188, 162, 122], { z: z + 1, tall: 10.5, rim: { tone: [96, 76, 56], wide: 1, tall: 13 } });
			patch(part(-1, -0.48, 0.9), [188, 162, 122], { z: z + 1, tall: 11.5, rim: { tone: [96, 76, 56], wide: 1, tall: 14 } });
			for (const t of [0.22, -0.2]) out.push(plot(...at(t * L, 0), L * 0.1, B * 0.36, c, s, [56, 48, 42], 'plain', { z: z + 1, rim: { tone: [120, 98, 72], wide: 0.8, tall: 7.5 } }));
			const tall = Math.min(124, long * 1.15);
			const rig = (a: number, high: number, r: number) => {
				mast(a, high, r);
				// The yard, with its sail furled along it.
				out.push(stroke([...at(a * L, -B * 1.45), ...at(a * L, B * 1.45)], 1.15, [208, 198, 172], 'plain', { z: 47, tall: Math.min(high * 0.62, 60) }));
			};
			rig(0.04, tall, 1.5);
			if (long > 78) rig(0.52, tall * 0.8, 1.25);
			if (long > 96) rig(-0.64, tall * 0.62, 1.05);
			out.push(stroke([...at(L * 0.94, 0), ...at(L * 1.24, 0)], 0.7, SPAR, 'plain', { z: z + 2, tall: 10 }));
			// Something on deck: casks, a boat.
			for (let n = 0; n < 5; n++) if (roll() < 0.6) out.push(round(...at((roll() - 0.5) * L * 0.6, (roll() - 0.5) * B * 1.1), 1.4, 9, 'flat', [124, 96, 66], z + 2));
			break;
		}
		case 'cutter': {
			// The king's: black, a white strake, her deck scrubbed pale, one tall mast and a long bowsprit.
			patch(whole(HULL), [36, 36, 40], { tall: 6 });
			patch(whole(HULL, 0.9), [216, 202, 170], { z: z + 1, tall: 6.5, look: 'planks', rim: { tone: [238, 234, 224], wide: 1.1, tall: 8 } });
			out.push(plot(...at(-0.1 * L, 0), L * 0.09, B * 0.34, c, s, [70, 58, 48], 'plain', { z: z + 2, rim: { tone: [150, 120, 84], wide: 0.7, tall: 8.5 } }));
			out.push(plot(...at(-0.52 * L, 0), L * 0.1, B * 0.4, c, s, [150, 120, 84], 'planks', { z: z + 2, tall: 10 }));
			for (const t of [0.42, 0.18, -0.3]) {
				for (const side of [-1, 1]) out.push(round(...at(t * L, side * B * 0.62), 0.9, 8, 'flat', [44, 44, 48], z + 3));
			}
			mast(0.2, 122, 1.4);
			out.push(stroke([...at(0.16 * L, 0), ...at(-0.86 * L, B * 0.12)], 1.2, [222, 214, 192], 'plain', { z: 47, tall: 16 }));
			out.push(stroke([...at(L * 0.92, 0), ...at(L * 1.5, 0)], 0.65, SPAR, 'plain', { z: z + 2, tall: 9 }));
			out.push(stroke([...at(0.2 * L, -B * 1.2), ...at(0.2 * L, B * 1.2)], 0.8, [222, 214, 192], 'plain', { z: 47, tall: 70 }));
			// Her colours at the stern.
			out.push(plot(...at(-L * 1.02, 0), 3.2, 1.9, c, s, [176, 38, 44], 'plain', { z: 48, tall: 16 }));
			break;
		}
	}
	return out;
}

/** A cart, or a wagon with its tilt up, and what draws it. */
export function cart(x: number, y: number, c: number, s: number, seed: number): Thing[] {
	const tilt = hash(seed, 3, 77) < 0.4;
	const long = tilt ? 7 : 5;
	const out: Thing[] = [
		roof(x, y, long, 2.7, c, s, tilt ? 7 : 4, tilt ? [226, 216, 190] : [132, 106, 76], { form: tilt ? 'awning' : 'deck', cloth: tilt ? 'cloth' : 'plank', rise: 0, z: 24, seed })
	];
	// A horse, or an ox, in the shafts.
	const beast: RGB = hash(seed, 4, 77) < 0.5 ? [96, 70, 50] : hash(seed, 5, 77) < 0.5 ? [58, 50, 46] : [176, 160, 136];
	out.push(roof(x + c * (long + 5), y + s * (long + 5), 3.6, 1.3, c, s, 5, beast, { form: 'deck', cloth: 'cloth', rise: 0, z: 24, seed }));
	return out;
}

const LEAVES: RGB[] = [
	[66, 108, 58],
	[58, 98, 54],
	[76, 116, 60],
	[88, 126, 64],
	[62, 104, 66]
];

/** A tree: its crown, any of a few greens. */
export function tree(x: number, y: number, r: number, seed: number, tone?: RGB): Thing {
	const base = tone ?? LEAVES[Math.floor(hash(seed, 1, 91) * LEAVES.length)];
	const by = 0.88 + 0.24 * hash(seed, 2, 91);
	return round(x, y, r, r * 2.1 + 6, 'tree', [base[0] * by, base[1] * by, base[2] * by]);
}

/** A farm: its house, barn and byre round a yard, its stacks, and a pond or an orchard beside it. */
function farm(site: Site, x: number, y: number, turn: number, seed: number) {
	const { things } = site;
	const roll = dice(seed);
	const c = Math.cos(turn);
	const s = Math.sin(turn);
	const at = (a: number, b: number): [number, number] => [x + c * a - s * b, y + s * a + c * b];
	const thatch: RGB = [150 + 16 * roll(), 114 + 12 * roll(), 68];
	const tile: RGB = [170, 92, 62];
	const mine = roll() < 0.6 ? thatch : tile;
	const cloth = mine === thatch ? 'thatch' : 'tile';
	things.push(plot(x, y, 46, 34, c, s, [190, 172, 134], 'plain', { a: 0.88, z: 4, seed }));
	things.push(roof(...at(-24, -22), 15 + 4 * roll(), 8.5, c, s, 14, mine, { cloth, stacks: 1, seed: seed + 1 }));
	things.push(roof(...at(26, -8), 21 + 5 * roll(), 10.5, -s, c, 18, thatch, { cloth: 'thatch', rise: 9, seed: seed + 2 }));
	things.push(roof(...at(-6, 24), 17, 6.5, c, s, 9, [128, 108, 84], { cloth: 'plank', form: 'lean', rise: 4, seed: seed + 3 }));
	if (roll() < 0.7) things.push(roof(...at(-38, 6), 9, 6, -s, c, 9, [118, 100, 80], { cloth: 'plank', rise: 3.5, seed: seed + 4 }));
	// A fence round the yard, open to the track.
	things.push(stroke([...at(-46, 12), ...at(-46, -34), ...at(46, -34), ...at(46, 34), ...at(-46, 34), ...at(-46, 26)], 0.7, [112, 90, 64], 'fence', { z: 16, tall: 4 }));
	// Stacks: of hay, of corn, thatched against the rain.
	const stacks = 2 + Math.floor(roll() * 3);
	for (let n = 0; n < stacks; n++) things.push(round(...at(58 + (n % 2) * 17, -22 + Math.floor(n / 2) * 18 + 4 * roll()), 6.5 + 1.8 * roll(), 9, 'cone', [208, 178, 100 + 16 * roll()]));
	// A kitchen garden behind the house.
	things.push(plot(...at(-24, -48), 17, 10, c, s, [112, 148, 82], 'beds', { a: 0.9, seed: seed + 5 }));
	if (roll() < 0.55) {
		// A pond for the ducks and the cattle.
		const [px, py] = at(-66, 12);
		const pond: number[] = [];
		for (let n = 0; n < 12; n++) pond.push(px + Math.cos((n * Math.PI) / 6) * (15 + 3 * roll()), py + Math.sin((n * Math.PI) / 6) * (10 + 2 * roll()));
		things.push({ kind: 'patch', z: 6, pts: pond, tone: [92, 138, 156], a: 0.95, look: 'water', rim: { tone: [128, 140, 96], wide: 2.2, tall: 0 }, seed });
	}
	if (roll() < 0.7) {
		// An orchard, in rows.
		for (let j = 0; j < 3; j++) {
			for (let i = 0; i < 4; i++) {
				if (roll() < 0.12) continue;
				things.push(tree(...at(-30 + i * 17 + 2 * roll(), 52 + j * 17 + 2 * roll()), 5.5 + 1.5 * roll(), seed + i * 7 + j, [84, 128, 62]));
			}
		}
	}
	for (let n = 0; n < 3; n++) things.push(tree(...at(-58 + 20 * roll(), -40 - 14 * roll() + n * 4), 8 + 4 * roll(), seed + 40 + n));
	site.claim({ x, y, hl: 86, hw: 76, c, s });
	for (let a = -40; a <= 40; a += 16) for (let b = -28; b <= 28; b += 14) site.tread(...at(a, b), 16 * 14 * 0.22);
}

export function scatterLife(site: Site) {
	const { g, things, plan, fx, fy, log } = site;
	const roll = dice(SEED * 31 + 7);
	const harbour = plan.harbour ?? {};
	const lower = plan.quarters.findIndex((quarter) => quarter.style === 'lower');
	/** Whether a round thing has room: on dry land, clear of what is built, of the places and of the streets. */
	const room = (x: number, y: number, r: number, shore = 40) => {
		if (x < 4 || y < 4 || x > g.wide - 4 || y > g.tall - 4) return false;
		if (shoreAt(g, x, y) < shore || wetAt(g, x, y)) return false;
		if (site.inPlace(x, y, r + 3) >= 0 || site.onWay(x, y, r + 1)) return false;
		return site.clear({ x, y, hl: r, hw: r, c: 1, s: 0 }, 0.5);
	};
	/** The way up the beach at a spot: away from the water. */
	const inland = (x: number, y: number): [number, number] => {
		const dx = beachAt(g, x + 20, y) - beachAt(g, x - 20, y);
		const dy = beachAt(g, x, y + 20) - beachAt(g, x, y - 20);
		const len = Math.hypot(dx, dy) || 1;
		return [dx / len, dy / len];
	};
	// Boats at anchor all lie to the wind, which is off the sea.
	const WIND: [number, number] = [-0.78, 0.62];

	// ------------------------------------------------------------------ farms
	let farms = 0;
	const STEP = 860;
	for (let j = 0; j * STEP < g.tall; j++) {
		for (let i = 0; i * STEP < g.wide; i++) {
			if (hash(i, j, SEED + 401) < 0.18) continue;
			const x = (i + 0.2 + 0.6 * hash(i, j, SEED + 402)) * STEP;
			const y = (j + 0.2 + 0.6 * hash(i, j, SEED + 403)) * STEP;
			if (x < 120 || y < 120 || x > g.wide - 120 || y > g.tall - 120) continue;
			if (shoreAt(g, x, y) < 520 || sandAt(g, x, y) > 0.25 || steepAt(g, x, y) > 0.1) continue;
			// Out in the fields: not in the town, nor at its edge.
			let far = site.quarterAt(x, y) < 0;
			for (let n = 0; n < 8 && far; n++) far = site.quarterAt(x + 420 * Math.cos((n * Math.PI) / 4), y + 420 * Math.sin((n * Math.PI) / 4)) < 0;
			if (!far) continue;
			let dry = true;
			for (let n = 0; n < 12 && dry; n++) dry = !wetAt(g, x + 80 * Math.cos((n * Math.PI) / 6), y + 80 * Math.sin((n * Math.PI) / 6));
			if (!dry || site.inPlace(x, y, 140) >= 0 || site.onWay(x, y, 90)) continue;
			farm(site, x, y, hash(i, j, SEED + 404) * Math.PI * 2, SEED + 410 + j * 64 + i);
			farms++;
			// A track from its gate to the nearest road.
			let best = Infinity;
			let tx = 0;
			let ty = 0;
			for (const street of site.streets) {
				for (let k = 0; k < street.pts.length; k += 2) {
					const d = Math.hypot(street.pts[k] - x, street.pts[k + 1] - y);
					if (d < best) [best, tx, ty] = [d, street.pts[k], street.pts[k + 1]];
				}
			}
			if (best < 2400 && best > 110) {
				// It winds, as a lane does that was a cow path first.
				const pts: number[] = [];
				const steps = Math.ceil(best / 30);
				for (let n = 0; n <= steps; n++) {
					const t = n / steps;
					const sway = Math.sin(Math.PI * t) * (70 * fbm(t * best / 420 + i, j * 3.1, SEED + 405, 2) + 16 * fbm(t * best / 90, i + j, SEED + 406, 2));
					pts.push(x + (tx - x) * t - ((ty - y) / best) * sway, y + (ty - y) * t + ((tx - x) / best) * sway);
				}
				things.push(stroke(pts, 4.2, [200, 182, 140], 'earth', { z: 3, a: 0.85, seed: i * 31 + j }));
				// A tree or two beside it.
				for (let n = 2; n < steps - 1; n += 2) {
					if (hash(n, i * 64 + j, SEED + 407) > 0.3) continue;
					const side = hash(n, i * 64 + j, SEED + 408) < 0.5 ? -11 : 11;
					const px = pts[n * 2] - ((ty - y) / best) * side;
					const py = pts[n * 2 + 1] + ((tx - x) / best) * side;
					if (room(px, py, 5)) things.push(tree(px, py, 7 + 4 * hash(n, i, SEED + 409), n * 31 + i));
				}
			}
		}
	}

	// ------------------------------------------------ the shore of the boat crews
	// Between the cottages on the sand: boats keel up, nets on their racks, fish drying, pots in heaps.
	let gear = 0;
	/** One thing a boat's crew leaves on the sand: a boat keel up, nets on their rack, fish drying, pots in a heap, or the hut the gear is kept in. */
	const lay = (x: number, y: number, hut = 0) => {
		const turn = roll() * Math.PI;
		const c = Math.cos(turn);
		const s = Math.sin(turn);
		const what = roll();
		const box: Rect = { x, y, hl: what < 0.45 ? 9 : 11, hw: what < 0.45 ? 3.5 : 6, c, s };
		if (!room(x, y, 3, 110) || !site.clear(box, 2)) return;
		site.claim(box);
		gear++;
		if (roll() < hut) {
			// Tarred against the weather.
			things.push(roof(x, y, 7 + 3 * roll(), 4.6, c, s, 8, [92, 82, 70], { cloth: 'plank', seed: gear }));
			site.tread(x, y, 240);
		} else if (what < 0.3) things.push(...boat(x, y, 13 + 5 * roll(), c, s, 'skiff', gear, true));
		else if (what < 0.45) things.push(...boat(x, y, 13 + 5 * roll(), c, s, 'skiff', gear));
		else if (what < 0.8) {
			// A net rack: poles, and the net hung between them to dry.
			const rows = 2 + Math.floor(roll() * 2);
			things.push(plot(x, y, 10, rows * 2.6, c, s, [128, 122, 108], 'plain', { a: 0.34, z: 17, seed: gear }));
			for (let r = 0; r <= rows; r++) {
				const off = (r - rows / 2) * 5.2;
				things.push(stroke([x - c * 10 - s * off, y - s * 10 + c * off, x + c * 10 - s * off, y + s * 10 + c * off], 0.45, [92, 76, 58], 'dash', { z: 18, tall: 5, seed: gear }));
			}
		} else if (what < 0.93) {
			// Fish split and laid out on a frame.
			things.push(plot(x, y, 8, 3.4, c, s, [196, 184, 160], 'beds', { a: 0.9, z: 17, tall: 3, seed: gear, rim: { tone: [104, 84, 62], wide: 0.6, tall: 3 } }));
		} else {
			for (let k = 0; k < 4; k++) things.push(round(x + 5 * (roll() - 0.5), y + 5 * (roll() - 0.5), 1.4 + roll(), 2.5, 'heap', [74, 66, 58], 18));
		}
	};
	/** A spot moved up the beach or down it, to so many feet above the water. */
	const settle = (x: number, y: number, want: number): [number, number] => {
		for (let k = 0; k < 30; k++) {
			const [ix, iy] = inland(x, y);
			const off = want - beachAt(g, x, y);
			x += ix * off * 0.8;
			y += iy * off * 0.8;
		}
		return [x, y];
	};
	// Between the cottages on the sand.
	if (lower >= 0) {
		for (const [qx, qy, reach] of plan.quarters[lower].around) {
			for (let n = 0; n < 70; n++) {
				const a = roll() * Math.PI * 2;
				const far = Math.sqrt(roll()) * reach * 1.15;
				const x = fx(qx) + Math.cos(a) * far;
				const y = fy(qy) + Math.sin(a) * far;
				if (site.quarterAt(x, y) === lower || (sandAt(g, x, y) > 0.6 && beachAt(g, x, y) > 130 && beachAt(g, x, y) < 420)) lay(x, y);
			}
		}
	}
	// And at the head of every beach boats are kept on, above where they lie.
	for (const beach of harbour.beaches ?? []) {
		const pts = beach.points.map(([x, y]) => [fx(x), fy(y)]);
		for (let n = 0; n < beach.boats * 2.5; n++) {
			const leg = Math.floor(roll() * (pts.length - 1));
			const t = roll();
			const want = 170 + 170 * roll();
			const [x, y] = settle(pts[leg][0] + (pts[leg + 1][0] - pts[leg][0]) * t, pts[leg][1] + (pts[leg + 1][1] - pts[leg][1]) * t, want);
			if (Math.abs(beachAt(g, x, y) - want) < 30 && sandAt(g, x, y) > 0.5) lay(x, y, 0.18);
		}
	}

	// --------------------------------------------------------- boats on the beach
	let boats = 0;
	for (const beach of harbour.beaches ?? []) {
		let here = 0;
		const pts = beach.points.map(([x, y]) => [fx(x), fy(y)]);
		for (let n = 0; n < beach.boats * 3 && n < 400; n++) {
			const leg = Math.floor(roll() * (pts.length - 1));
			const t = roll();
			let x = pts[leg][0] + (pts[leg + 1][0] - pts[leg][0]) * t;
			let y = pts[leg][1] + (pts[leg + 1][1] - pts[leg][1]) * t;
			// Up the beach or down it, to where boats are left: above the tide.
			const want = 44 + 110 * roll() * roll();
			for (let k = 0; k < 30; k++) {
				const [ix, iy] = inland(x, y);
				const off = want - beachAt(g, x, y);
				x += ix * off * 0.8;
				y += iy * off * 0.8;
			}
			if (Math.abs(beachAt(g, x, y) - want) > 20 || shoreAt(g, x, y) < 12) continue;
			const [ix, iy] = inland(x, y);
			const skew = (roll() - 0.5) * 0.5;
			const c = ix * Math.cos(skew) - iy * Math.sin(skew);
			const s = ix * Math.sin(skew) + iy * Math.cos(skew);
			const big = roll() < 0.3;
			const long = big ? 24 + 10 * roll() : 13 + 6 * roll();
			const box: Rect = { x, y, hl: long / 2, hw: long * 0.18, c, s };
			if (wetAt(g, x, y) || site.inPlace(x, y, 4) >= 0 || site.onWay(x, y, 6) || !site.clear(box, 2.5)) continue;
			site.claim(box);
			things.push(...boat(x, y, long, c, s, big ? 'lugger' : 'skiff', 1000 + n, !big && roll() < 0.2));
			// The furrow its keel left, down to the water.
			if (big || roll() < 0.4) things.push(stroke([x - c * long * 0.5, y - s * long * 0.5, x - c * (long * 0.5 + want * 0.8), y - s * (long * 0.5 + want * 0.8)], big ? 1.2 : 0.8, [176, 158, 122], 'plain', { z: 3, a: 0.5 }));
			boats++;
			if (++here >= beach.boats) break;
		}
	}

	// ------------------------------------------------------------ boats at anchor
	let afloat = 0;
	for (const mooring of harbour.moorings ?? []) {
		let made = 0;
		for (let n = 0; n < mooring.boats * 6 && made < mooring.boats; n++) {
			const a = roll() * Math.PI * 2;
			const far = Math.sqrt(roll()) * mooring.reach;
			const x = fx(mooring.at[0]) + Math.cos(a) * far;
			const y = fy(mooring.at[1]) + Math.sin(a) * far;
			const sort = roll();
			const long = sort < 0.5 ? 13 + 6 * roll() : sort < 0.92 ? 24 + 12 * roll() : 34 + 10 * roll();
			const skew = (roll() - 0.5) * 0.3;
			const c = -WIND[0] * Math.cos(skew) + WIND[1] * Math.sin(skew);
			const s = -WIND[0] * Math.sin(skew) - WIND[1] * Math.cos(skew);
			const box: Rect = { x, y, hl: long / 2 + 3, hw: long * 0.2 + 2, c, s };
			if (shoreAt(g, x, y) > -26 || !site.clear(box, 7)) continue;
			site.claim(box);
			things.push(...boat(x, y, long, c, s, sort < 0.5 ? 'skiff' : sort < 0.92 ? 'lugger' : 'barge', 3000 + afloat));
			afloat++;
			made++;
		}
	}

	// ----------------------------------------------------------------- fish weirs
	for (const weir of harbour.weirs ?? []) {
		// Two fences of stakes in the shallows, closing on a pen: the ebb leaves the fish in it.
		let x = fx(weir[0]);
		let y = fy(weir[1]);
		for (let n = 0; n < 16; n++) {
			const [ix, iy] = inland(x, y);
			const off = -190 - beachAt(g, x, y);
			x += ix * off * 0.7;
			y += iy * off * 0.7;
		}
		const [ix, iy] = inland(x, y);
		const turn = Math.atan2(-iy, -ix);
		for (const side of [-1, 1]) {
			const a = turn + Math.PI + side * 0.5;
			things.push(stroke([x, y, x + Math.cos(a) * 70, y + Math.sin(a) * 70, x + Math.cos(a + side * 0.25) * 150, y + Math.sin(a + side * 0.25) * 150], 0.9, [70, 60, 50], 'dash', { z: 18, tall: 2, a: 0.9 }));
		}
		things.push(round(x + Math.cos(turn) * 5, y + Math.sin(turn) * 5, 6, 2, 'flat', [78, 96, 104], 18));
	}

	// ------------------------------------------------- along the road into the town
	let cottages = 0;
	site.streets.forEach((street, n) => {
		if (street.kind !== 'road') return;
		const pts = street.pts;
		let far = 0;
		let next = 60;
		let house = 200;
		for (let k = 0; k + 3 < pts.length; k += 2) {
			const dx = pts[k + 2] - pts[k];
			const dy = pts[k + 3] - pts[k + 1];
			const len = Math.hypot(dx, dy) || 1;
			far += len;
			if (site.depthAt(pts[k], pts[k + 1]) > 0) continue;
			const ux = dx / len;
			const uy = dy / len;
			if (far >= next) {
				// Trees down both sides of it, planted for shade and long grown.
				next = far + 48 + 50 * hash(k, n, SEED + 460);
				for (const side of [-1, 1]) {
					if (hash(k, n + side, SEED + 461) < 0.3) continue;
					const x = pts[k] - uy * side * 26;
					const y = pts[k + 1] + ux * side * 26;
					if (room(x, y, 6)) things.push(tree(x, y, 8 + 4 * hash(k, side, SEED + 462), k * 7 + n + side));
				}
			}
			if (far >= house) {
				// And a cottage here and there, more of them the nearer the town.
				house = far + 110 + 500 * hash(k, n, SEED + 463);
				let town = Infinity;
				for (let m = k; m < pts.length && m < k + 400; m += 8) {
					if (site.depthAt(pts[m], pts[m + 1]) > 0) {
						town = (m - k) * 10;
						break;
					}
				}
				if (town > 2600 && hash(k, n, SEED + 464) < 0.75) continue;
				const side = hash(k, n, SEED + 465) < 0.5 ? -1 : 1;
				const x = pts[k] - uy * side * 44;
				const y = pts[k + 1] + ux * side * 44;
				const box: Rect = { x, y, hl: 13, hw: 8, c: ux, s: uy };
				if (!room(x, y, 12, 200) || !site.clear(box, 6) || sandAt(g, x, y) > 0.4) continue;
				site.claim({ ...box, hl: 26, hw: 30 });
				const thatch = hash(k, n, SEED + 466) < 0.6;
				things.push(roof(x, y, 11 + 4 * hash(k, n, SEED + 467), 7.5, ux, uy, 12, thatch ? [152, 116, 70] : [170, 92, 62], { cloth: thatch ? 'thatch' : 'tile', stacks: 1, seed: k }));
				things.push(plot(x - uy * side * 26, y + ux * side * 26, 15, 14, ux, uy, [112, 148, 82], 'beds', { a: 0.9, seed: k, rim: { tone: [78, 108, 62], wide: 1.4, tall: 3 } }));
				site.tread(x, y, 900);
				cottages++;
			}
		}
	});

	// ---------------------------------------------------------- carts on the roads
	let carts = 0;
	site.streets.forEach((street, n) => {
		if (street.kind === 'alley' || street.kind === 'lane' || street.kind === 'haul') return;
		const pts = street.pts;
		for (let k = 6; k + 3 < pts.length; k += 2) {
			if (hash(k, n, SEED + 420) > (street.kind === 'track' ? 0.012 : 0.05)) continue;
			const dx = pts[k + 2] - pts[k];
			const dy = pts[k + 3] - pts[k + 1];
			const len = Math.hypot(dx, dy) || 1;
			const way = hash(k, n, SEED + 421) < 0.5 ? 1 : -1;
			const off = street.kind === 'track' ? 0 : 3.6 * way;
			const x = pts[k] - (dy / len) * off;
			const y = pts[k + 1] + (dx / len) * off;
			if (site.inPlace(x, y, 4) >= 0 || wetAt(g, x, y)) continue;
			things.push(...cart(x, y, (dx / len) * way, (dy / len) * way, k * 13 + n));
			carts++;
		}
	});

	// ------------------------------------------------------------------- trees
	const plot2 = new Float32Array(2);
	const field: Field = { sown: 0, crop: 0, own: 0, across: 0, hedge: 0 };
	const { land, ft } = g;
	let trees = 0;
	let beasts = 0;
	const GRID = 23;
	for (let j = 0; j * GRID < g.tall; j++) {
		for (let i = 0; i * GRID < g.wide; i++) {
			const x = (i + hash(i, j, SEED + 430)) * GRID;
			const y = (j + hash(i, j, SEED + 431)) * GRID;
			const s = shoreAt(g, x, y);
			if (s < 150) continue;
			const chance = hash(i, j, SEED + 432);
			const sand = sandAt(g, x, y);
			if (sand > 0.5) {
				// On the dunes: a thorn bush here and there, bent by the wind.
				if (chance < 0.012 && beachAt(g, x, y) > 380 && site.quarterAt(x, y) < 0 && room(x, y, 3)) things.push(round(x, y, 2.6 + 2.4 * hash(i, j, SEED + 433), 5, 'bush', [98, 118, 76]));
				continue;
			}
			fieldAt(g, x, y, field, plot2);
			const forest = clamp(sampleLinear(land.forest, land.x0 + x / ft - land.gx, land.y0 + y / ft - land.gy));
			let grows = 0;
			let small = false;
			if (forest > 0.3) grows = forest * 0.9;
			else if (field.sown) {
				// Trees stand in the hedges, not in the corn.
				if (field.hedge < 5) grows = 0.8;
				else if (field.crop === 7 && chance > 0.985 - 0.02 * smoothstep(0, 0.4, fbm(x / 200, y / 200, SEED + 434, 2))) {
					// Sheep on the pasture, and a few cattle.
					const cow = hash(i, j, SEED + 435) < 0.25;
					if (site.quarterAt(x, y) < 0 && room(x, y, 2)) {
						things.push(round(x, y, cow ? 2.3 : 1.5, cow ? 4 : 2.5, 'dome', cow ? (hash(i, j, SEED + 436) < 0.5 ? [112, 78, 56] : [52, 46, 44]) : [238, 234, 222], 22));
						beasts++;
					}
					continue;
				} else if (g.tilled && field.crop === 5 && (field.own * 37) % 1 >= 0.55 && chance > 0.988) {
					// With no pasture, the beasts are turned out on the stubble.
					const cow = hash(i, j, SEED + 435) < 0.4;
					if (site.quarterAt(x, y) < 0 && room(x, y, 2)) {
						things.push(round(x, y, cow ? 2.3 : 1.5, cow ? 4 : 2.5, 'dome', cow ? (hash(i, j, SEED + 436) < 0.5 ? [112, 78, 56] : [52, 46, 44]) : [238, 234, 222], 22));
						beasts++;
					}
					continue;
				} else if ((field.crop === 4 || field.crop === 5) && (field.own * 37) % 1 < 0.4 && chance < 0.22) {
					// Corn cut and stood up in stooks.
					if (site.quarterAt(x, y) < 0 && room(x, y, 2)) things.push(round(x, y, 2.2, 3.5, 'cone', [216, 188, 112], 22));
					continue;
				}
			} else {
				// Rough ground: copses, thorn and gorse, sheep.
				const wood = fbm(x / 520, y / 520, SEED + 437, 3);
				const rough = fbm(x / 420, y / 420, SEED + 242, 3);
				if (wood > 0.2) grows = (wood - 0.2) * 2.6;
				else if (rough > 0.2 && chance < 0.1) {
					grows = 1;
					small = true;
				} else if (chance > 0.992) {
					if (site.quarterAt(x, y) < 0 && room(x, y, 2)) {
						things.push(round(x, y, 1.5, 2.5, 'dome', [238, 234, 222], 22));
						beasts++;
					}
					continue;
				}
			}
			if (chance > grows && !small) continue;
			// Not in the town: what grows there grows in its gardens.
			if (site.quarterAt(x, y) >= 0) continue;
			const size = hash(i, j, SEED + 438);
			if (small) {
				if (room(x, y, 3)) things.push(round(x, y, 2.5 + 2.5 * size, 5, 'bush', hash(i, j, SEED + 439) < 0.3 ? [150, 150, 70] : [80, 112, 62]));
				continue;
			}
			const r = 6 + 7 * size * size + (forest > 0.3 ? 2 : 0);
			if (!room(x, y, r * 0.6)) continue;
			things.push(tree(x, y, r, i * 977 + j));
			trees++;
		}
	}
	// Willows and alders along the brooks, where they run through the fields.
	for (const brook of g.brooks) {
		const pts = brook.points;
		let far = 0;
		let next = 30;
		for (let k = 0; k + 3 < pts.length; k += 2) {
			const dx = pts[k + 2] - pts[k];
			const dy = pts[k + 3] - pts[k + 1];
			const len = Math.hypot(dx, dy) || 1;
			far += len;
			if (far < next) continue;
			next = far + 22 + 60 * hash(k, pts.length, SEED + 440);
			const side = hash(k, pts.length, SEED + 441) < 0.5 ? -1 : 1;
			const off = brook.half[k / 2] + 9 + 8 * hash(k, pts.length, SEED + 442);
			const x = pts[k] - (dy / len) * off * side;
			const y = pts[k + 1] + (dx / len) * off * side;
			if (sandAt(g, x, y) > 0.35 || site.depthAt(x, y) > 0.3) continue;
			const r = 6.5 + 5 * hash(k, pts.length, SEED + 443);
			if (!room(x, y, r * 0.6, 200)) continue;
			things.push(tree(x, y, r, k * 31 + pts.length, [104, 138, 76]));
			trees++;
		}
	}
	log(`${farms} farms, ${cottages} cottages by the road, ${trees} trees, ${beasts} beasts, ${boats} boats on the beach and ${afloat} at anchor, ${gear} racks and boats among the cottages, ${carts} carts`);

	// --------------------------------------------------------------------- smoke
	site.afters.push((sh: Sheet) => {
		// It drifts inland on the wind off the sea. Too small a picture has no room for it.
		if (sh.k < 0.12) return;
		// First the pall that lies over a quarter of works: what its people call the lid.
		plan.quarters.forEach((quarter, q) => {
			if (quarter.style !== 'works') return;
			quarter.around.forEach(([qx, qy, reach], n) => {
				for (let k = 0; k < 5; k++) {
					const x = fx(qx) + (hash(n, k, SEED + 450 + q) - 0.5) * reach * 1.2 + WIND[0] * reach * 0.35;
					const y = fy(qy) + (hash(n, k, SEED + 451 + q) - 0.5) * reach * 1.2 + WIND[1] * reach * 0.35;
					smoke(sh, x, y, reach * 0.42, reach * 0.9, WIND[0], WIND[1], [132, 126, 122], 0.2, n * 9 + k + 50);
				}
			});
		});
		site.smokes.forEach(([x, y, wide, long], n) => smoke(sh, x, y, wide, long, WIND[0], WIND[1], n % 3 === 0 ? [74, 72, 76] : [214, 212, 208], wide > 10 ? 0.95 : 0.7, n + 1));
	});
}
