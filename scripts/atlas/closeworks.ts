// The places of a close-up that are more than houses: each kind of place a
// plan can name, built to fit the box the plan gives it. A church has its
// nave, its tower and its yard; a works its frame, its stacks and its heaps
// of coal; a burying ground its wall, its rows of stones and its yews. And
// the harbour: quays, moles, jetties, and the ships at them.
//
// A place is measured its own way: `a` along its length from its middle,
// `b` across it. With no turn, `a` runs east and `b` south.

import { dice } from './closedraw.ts';
import { beachAt, shoreAt } from './closeground.ts';
import { SEED } from './closeland.ts';
import { boat, cart, tree, type BoatKind } from './closelife.ts';
import { plot, roof, round, stroke, type Patch, type RGB, type Roof, type Round, type Stroke, type Thing } from './closethings.ts';
import type { Place, Site } from './closetown.ts';

const STONE: RGB = [176, 170, 158];
const PALE: RGB = [206, 200, 186];
const SLATE: RGB = [106, 110, 122];
const BLUE: RGB = [96, 108, 132];
const LEAD: RGB = [146, 152, 156];
const TILE: RGB = [172, 94, 64];
const DARKTILE: RGB = [146, 84, 60];
const PLANK: RGB = [128, 106, 82];
const TAR: RGB = [76, 68, 62];
const THATCH: RGB = [152, 116, 70];
const IRON: RGB = [92, 94, 102];
const BRICK: RGB = [128, 84, 70];
const COBBLE: RGB = [172, 166, 154];
const FLAGS: RGB = [188, 184, 172];
const GRAVEL: RGB = [204, 192, 164];
const EARTH: RGB = [184, 166, 130];
const CINDER: RGB = [124, 118, 114];
const LAWN: RGB = [122, 160, 86];
const WALL: RGB = [150, 146, 136];
const WOOD: RGB = [112, 90, 64];
const SPAR: RGB = [98, 78, 58];
const POND: RGB = [88, 138, 158];
const CASK: RGB = [124, 96, 66];
const YEW: RGB = [44, 78, 52];
const AWNINGS: RGB[] = [
	[176, 70, 60],
	[70, 104, 150],
	[210, 170, 90],
	[226, 216, 190],
	[92, 132, 96],
	[150, 90, 130]
];

/** What a builder has to build with: the place, and ways to put things in it by its own measure. */
interface Kit {
	site: Site;
	p: Place;
	/** Half its length and half its depth. */
	L: number;
	W: number;
	roll: () => number;
	at: (a: number, b: number) => [number, number];
	/** The way a quarter-turn points: 0 along the place, 1 across it, 2 and 3 the same turned about. */
	way: (dir: number) => [number, number];
	push: (...things: Thing[]) => void;
	/** A roof. Its ridge runs along the place, or across it if `dir` is 1 or 3. A lean-to is highest on its north side for 0, east for 1, south for 2, west for 3. */
	house: (a: number, b: number, hl: number, hw: number, tall: number, tone: RGB, rest?: Partial<Roof>, dir?: number) => Roof;
	ground: (a: number, b: number, hl: number, hw: number, tone: RGB, look?: Patch['look'], rest?: Partial<Patch>) => void;
	line: (ab: number[], half: number, tone: RGB, look?: Stroke['look'], rest?: Partial<Stroke>) => void;
	dot: (a: number, b: number, r: number, tall: number, form: Round['form'], tone: RGB, z?: number) => void;
	oval: (a: number, b: number, ra: number, rb: number, tone: RGB, look?: Patch['look'], rest?: Partial<Patch>) => void;
	green: (a: number, b: number, r: number, tone?: RGB) => void;
	/** A wall round a box, with gateways: each the side it is in (0 north, 1 east, 2 south, 3 west), where along that side, and how wide. */
	ring: (a: number, b: number, hl: number, hw: number, half: number, tone: RGB, look: Stroke['look'], tall: number, gates?: [number, number, number][]) => void;
	/** Casks, crates and bales, set down together. */
	goods: (a: number, b: number, reach: number, count: number) => void;
}

function kit(site: Site, p: Place): Kit {
	const roll = dice(Math.floor(p.x * 7 + p.y * 13) + SEED);
	const seed = () => Math.floor(roll() * 65536);
	const at = (a: number, b: number): [number, number] => [p.x + p.c * a - p.s * b, p.y + p.s * a + p.c * b];
	const way = (dir: number): [number, number] => (dir === 0 ? [p.c, p.s] : dir === 1 ? [-p.s, p.c] : dir === 2 ? [-p.c, -p.s] : [p.s, -p.c]);
	const push = (...things: Thing[]) => {
		site.things.push(...things);
	};
	const line: Kit['line'] = (ab, half, tone, look = 'plain', rest = {}) => {
		const pts: number[] = [];
		for (let k = 0; k < ab.length; k += 2) pts.push(...at(ab[k], ab[k + 1]));
		push(stroke(pts, half, tone, look, { seed: seed(), ...rest }));
	};
	const dot: Kit['dot'] = (a, b, r, tall, form, tone, z) => push(round(...at(a, b), r, tall, form, tone, z));
	return {
		site,
		p,
		L: p.hl,
		W: p.hw,
		roll,
		at,
		way,
		push,
		line,
		dot,
		house: (a, b, hl, hw, tall, tone, rest = {}, dir = 0) => {
			const [c, s] = way(dir);
			const made = roof(...at(a, b), hl, hw, c, s, tall, tone, { seed: seed(), ...rest });
			site.things.push(made);
			site.claim(made);
			return made;
		},
		ground: (a, b, hl, hw, tone, look = 'plain', rest = {}) => push(plot(...at(a, b), hl, hw, p.c, p.s, tone, look, { seed: seed(), ...rest })),
		oval: (a, b, ra, rb, tone, look = 'plain', rest = {}) => {
			const pts: number[] = [];
			for (let n = 0; n < 16; n++) pts.push(...at(a + Math.cos((n * Math.PI) / 8) * ra, b + Math.sin((n * Math.PI) / 8) * rb));
			push({ kind: 'patch', z: 6, pts, tone, a: 1, look, seed: seed(), ...rest });
		},
		green: (a, b, r, tone) => push(tree(...at(a, b), r, seed(), tone)),
		ring: (a, b, hl, hw, half, tone, look, tall, gates = []) => {
			for (let side = 0; side < 4; side++) {
				const along = side % 2 === 0 ? hl : hw;
				// What is left of the side once its gateways are cut out of it.
				let runs: [number, number][] = [[-along, along]];
				for (const [where, mid, wide] of gates) {
					if (where !== side) continue;
					runs = runs.flatMap(([from, to]) => {
						const out: [number, number][] = [];
						if (mid - wide / 2 > from) out.push([from, Math.min(to, mid - wide / 2)]);
						if (mid + wide / 2 < to) out.push([Math.max(from, mid + wide / 2), to]);
						return out;
					});
				}
				for (const [from, to] of runs) {
					if (side === 0) line([a + from, b - hw, a + to, b - hw], half, tone, look, { z: 17, tall });
					else if (side === 1) line([a + hl, b + from, a + hl, b + to], half, tone, look, { z: 17, tall });
					else if (side === 2) line([a + from, b + hw, a + to, b + hw], half, tone, look, { z: 17, tall });
					else line([a - hl, b + from, a - hl, b + to], half, tone, look, { z: 17, tall });
				}
			}
		},
		goods: (a, b, reach, count) => {
			for (let n = 0; n < count; n++) {
				const ga = a + (roll() - 0.5) * 2 * reach;
				const gb = b + (roll() - 0.5) * 2 * reach;
				const sort = roll();
				if (sort < 0.5) dot(ga, gb, 1.3 + 0.4 * roll(), 3.4, 'flat', [CASK[0] + 30 * roll(), CASK[1] + 24 * roll(), CASK[2] + 14 * roll()], 23);
				else if (sort < 0.85) push(roof(...at(ga, gb), 2 + 1.6 * roll(), 1.6 + roll(), ...way(roll() < 0.5 ? 0 : 1), 3 + 3 * roll(), [150 + 30 * roll(), 124 + 24 * roll(), 90 + 16 * roll()], { form: 'deck', cloth: 'plank', rise: 0, z: 23, seed: seed() }));
				else dot(ga, gb, 2 + roll(), 3, 'dome', [206, 196, 168], 23);
			}
		}
	};
}

// ----------------------------------------------------------------- in the town

/** A square: where a road ends and a town begins. A watch house, the stone the road is measured from, a table, a well, and a hall at its far end. */
function square(k: Kit) {
	const { L, W, roll } = k;
	k.ground(0, 0, L, W, FLAGS, 'flags', { z: 6, a: 0.97 });
	k.ground(0, 0, L - 9, W - 9, COBBLE, 'cobble', { z: 6, a: 0.97 });
	// Flagged ways across it, corner to corner and down the middle, where the carts go.
	k.line([-L + 6, 0, L - 70, 0], 5, FLAGS, 'setts', { z: 6 });
	k.line([-L * 0.3, -W + 6, -L * 0.3, W - 6], 4, FLAGS, 'setts', { z: 6 });
	k.line([L * 0.28, -W + 6, L * 0.28, W - 6], 4, FLAGS, 'setts', { z: 6 });
	// A cross where the ways meet, on its steps.
	k.dot(L * 0.28, 0, 8, 1.2, 'flat', STONE, 7);
	k.dot(L * 0.28, 0, 5, 2.4, 'flat', PALE, 8);
	k.dot(L * 0.28, 0, 1.3, 17, 'flat', [214, 208, 194], 31);
	// The hall: its length across the end of the square, a porch on the square and a bell on the ridge.
	const ha = L - 44;
	const hb = -W * 0.3;
	k.house(ha, hb, W * 0.5, 24, 30, BLUE, { cloth: 'slate', form: 'hip', rise: 12, stacks: 2 }, 1);
	k.house(ha - 30, hb, 14, 6, 12, LEAD, { cloth: 'lead', form: 'lean', rise: 3, z: 29 }, 1);
	k.house(ha, hb, 4, 4, 42, LEAD, { cloth: 'lead', form: 'spire', rise: 12, z: 33 });
	k.goods(ha - 44, hb + 34, 7, 5);
	// The watch house, by where the road comes in.
	k.house(-L + 30, -W + 26, 15, 10, 20, SLATE, { cloth: 'slate', stacks: 1 });
	k.house(-L + 51, -W + 28, 8, 5.5, 10, PLANK, { cloth: 'plank', form: 'lean', rise: 2.5 }, 3);
	// The last stone of the road, on its step.
	const sa = -L * 0.705;
	const sb = W * 0.16;
	k.dot(sa, sb, 7.5, 0.8, 'flat', FLAGS, 7);
	k.dot(sa, sb, 2.3, 6, 'flat', [224, 220, 208], 31);
	// The table where a company is mustered, and its benches.
	k.house(sa + 30, sb + 20, 8, 2.4, 3.2, [150, 122, 88], { form: 'deck', cloth: 'plank', rise: 0, z: 24 });
	for (const side of [-1, 1]) k.line([sa + 23, sb + 20 + side * 5, sa + 37, sb + 20 + side * 5], 0.7, WOOD, 'plain', { z: 23, tall: 1.6 });
	// A well, and a trough for the horses.
	k.dot(-L * 0.1, W * 0.02, 5, 3.2, 'flat', STONE, 24);
	k.dot(-L * 0.1, W * 0.02, 3, 3.3, 'flat', [60, 84, 96], 25);
	k.house(-L * 0.1 + 14, W * 0.02 + 6, 5, 1.5, 2.4, [84, 108, 118], { form: 'flat', cloth: 'stone', rise: 0, z: 24 });
	// Stalls along the south side, and carts waiting.
	for (let n = 0; n < 8; n++) {
		if (roll() < 0.25) continue;
		k.house(-L * 0.5 + n * 21 + 3 * roll(), W - 15 - 3 * roll(), 6.5, 4.2, 8, AWNINGS[Math.floor(roll() * AWNINGS.length)], { form: 'awning', cloth: 'cloth', rise: 0, z: 27 });
	}
	for (let n = 0; n < 5; n++) k.push(...cart(...k.at(-L * 0.5 + n * 44 + 10 * roll(), -W * 0.5 + 34 * roll()), ...k.way(roll() < 0.5 ? 0 : 2), n + 5));
	k.goods(-L * 0.55, W * 0.45, 9, 10);
	k.goods(L * 0.1, -W * 0.5, 8, 8);
	// Limes along the north side, and a few on the south.
	for (let n = 0; n < 5; n++) k.green(-L * 0.5 + n * 50, -W + 16, 11 + 4 * roll());
	for (let n = 0; n < 2; n++) k.green(L * 0.36 + n * 44, W - 17, 10 + 4 * roll());
}

/** A works: a frame of iron many floors high with its roof of north lights, stacks behind it, lower shops round it, and its yard of coal, ore and slag. */
function works(k: Kit) {
	const { L, W, roll, p, site } = k;
	const tall = Number(p.spec.tall ?? 88);
	const gate = Number(p.spec.gate ?? 2);
	k.ground(0, 0, L, W, CINDER, 'cinder', { z: 6, a: 0.95 });
	k.ring(0, 0, L, W, 1.3, [118, 110, 104], 'wall', 9, [[gate, (roll() - 0.5) * L * 0.4, 16]]);
	const ml = L * 0.6;
	const mw = W * 0.4;
	const ma = -L * 0.16;
	const mb = -W * 0.14;
	k.house(ma, mb, ml, mw, tall, [100, 102, 110], { cloth: 'iron', form: 'flat', rise: 0 });
	// The frame shows on the roof: girders, in bays.
	const girder: RGB = [58, 60, 68];
	for (let t = -ml + 11; t < ml; t += 22) k.line([ma + t, mb - mw + 2, ma + t, mb + mw - 2], 0.8, girder, 'plain', { z: 31, tall: tall + 3 });
	for (const t of [-0.5, 0, 0.5]) k.line([ma - ml + 2, mb + t * mw, ma + ml - 2, mb + t * mw], 0.8, girder, 'plain', { z: 31, tall: tall + 3 });
	// North lights over the casting floor, and the hoist house standing above everything.
	k.house(ma - ml * 0.32, mb, ml * 0.52, mw * 0.62, Math.min(tall + 4, 118), [88, 90, 98], { cloth: 'iron', form: 'saw', rise: 7, z: 32 });
	k.house(ma + ml * 0.66, mb - mw * 0.25, 11, 11, Math.min(tall + 24, 126), [80, 82, 92], { cloth: 'iron', form: 'flat', rise: 0, z: 34 });
	if (p.spec.tower) {
		// The lord's own: a tower of offices over the gate end, in stone.
		k.house(ma + ml * 0.2, mb + mw * 0.4, 14, 14, 126, [168, 162, 150], { cloth: 'stone', form: 'flat', rise: 0, z: 35 });
		k.dot(ma + ml * 0.2, mb + mw * 0.4, 0.9, 127, 'flat', SPAR, 46);
	}
	// Lower shops against it.
	k.house(ma + ml + L * 0.13, mb, W * 0.36, L * 0.12, tall * 0.6, [104, 104, 112], { cloth: 'slate', form: 'hip', rise: 8 }, 1);
	k.house(ma, mb + mw + 8.5, ml * 0.9, 8, 22, [90, 92, 100], { cloth: 'iron', form: 'lean', rise: 6 }, 0);
	// The stacks, in a row behind.
	const stacks = Number(p.spec.stacks ?? 3);
	for (let n = 0; n < stacks; n++) {
		const a = ma - ml + 18 + (n * (2 * ml - 36)) / Math.max(1, stacks - 1);
		const b = mb - mw - 11;
		k.house(a, b, 8, 8, 22, BRICK, { cloth: 'stone', form: 'flat', rise: 0 });
		k.dot(a, b, 5.2, 125, 'stack', BRICK, 36);
		site.smokes.push([...k.at(a, b), 15, 460 + 200 * roll()]);
	}
	site.soots.push([p.x, p.y, Math.max(L, W) * 2.1]);
	// The yard: coal, ore, slag and lime in heaps, a tank, a cart on its way in.
	const heaps: RGB[] = [
		[46, 44, 46],
		[46, 44, 46],
		[140, 84, 60],
		[120, 114, 110],
		[212, 206, 194]
	];
	const south = mb + mw + 20;
	for (let n = 0; n < 7; n++) {
		const r = 5 + 4 * roll();
		const a = n < 5 ? -L + 16 + roll() * (2 * L - 32) : ma + ml + L * 0.26 + 8 + roll() * (L - (ma + ml + L * 0.26) - 20);
		const b = n < 5 ? south + r + roll() * Math.max(1, W - south - 2 * r - 6) : -W + 14 + roll() * (2 * W - 28);
		if (Math.abs(a) > L - r - 3 || Math.abs(b) > W - r - 3) continue;
		k.dot(a, b, r, 4 + r * 0.7, 'heap', heaps[Math.floor(roll() * heaps.length)], 24);
	}
	k.dot(ma + ml + L * 0.13, mb - mw + 2, 7, 15, 'flat', [84, 94, 104], 30);
	k.push(...cart(...k.at(-L * 0.5, W - 9), ...k.way(0), 3));
}

/** A yard: a workshop and its sheds inside a wall. A smith's has its forge and its scrap. */
function yard(k: Kit) {
	const { L, W, roll, p, site } = k;
	const forge = !!p.spec.forge;
	const gate = Number(p.spec.gate ?? 2);
	k.ground(0, 0, L, W, forge ? [150, 140, 128] : EARTH, forge ? 'cinder' : 'plain', { z: 6, a: 0.92 });
	k.ring(0, 0, L, W, 1, WALL, 'wall', 7, [[gate, L * 0.3, 11]]);
	k.house(-L * 0.12, -W + 12.5, L * 0.72, 10.5, 18, forge ? DARKTILE : TILE, { stacks: 1 });
	k.house(-L + 8.5, W * 0.25, W * 0.48, 6.5, 10, PLANK, { cloth: 'plank', form: 'lean', rise: 3 }, 3);
	if (forge) {
		k.house(L - 14, W * 0.15, 11, 9, 13, IRON, { cloth: 'iron', form: 'hip', rise: 4 });
		k.dot(L - 14, W * 0.15 - 4, 2.1, 30, 'stack', BRICK, 36);
		site.smokes.push([...k.at(L - 14, W * 0.15 - 4), 5, 150]);
		site.soots.push([p.x, p.y, Math.max(L, W) * 1.3]);
		// Scrap, bar iron, and what was made and not sold.
		k.dot(L * 0.05, W * 0.45, 5.5, 5, 'heap', [132, 88, 64], 24);
		k.dot(-L * 0.25, W * 0.6, 4, 4, 'heap', [84, 84, 92], 24);
		for (let n = 0; n < 5; n++) k.line([L * 0.2, W * 0.55 + n * 1.8, L * 0.2 + 14, W * 0.55 + n * 1.8 + 1], 0.45, [70, 72, 80], 'plain', { z: 23, tall: 1.5 });
	} else {
		// A patch of physic herbs, a bench in the sun, a tree.
		k.ground(L * 0.35, W * 0.4, L * 0.4, W * 0.3, [110, 146, 82], 'beds', { z: 7 });
		k.green(-L * 0.25, W * 0.5, 7 + 2 * roll());
		k.line([L * 0.1, -W + 26, L * 0.4, -W + 26], 0.7, WOOD, 'plain', { z: 23, tall: 1.6 });
	}
}

/** A green: common grass with a pond in it, where the washing is done and laid out to bleach. */
function green(k: Kit) {
	const { L, W, roll } = k;
	const pts: number[] = [];
	for (let n = 0; n < 12; n++) {
		const far = 0.97 - 0.07 * roll();
		pts.push(...k.at(Math.cos((n * Math.PI) / 6) * L * far, Math.sin((n * Math.PI) / 6) * W * far));
	}
	k.push({ kind: 'patch', z: 5, pts, tone: [126, 166, 88], a: 0.94, look: 'grass', seed: 3 });
	// The paths people take across it.
	k.line([-L * 0.88, -W * 0.42, -L * 0.05, W * 0.02, L * 0.85, W * 0.36], 2.4, [178, 162, 122], 'earth', { z: 6, a: 0.8 });
	k.line([-L * 0.15, -W * 0.9, -L * 0.05, W * 0.02, L * 0.12, W * 0.9], 2, [178, 162, 122], 'earth', { z: 6, a: 0.75 });
	// The pond, and the stones the washing is beaten on.
	k.oval(-L * 0.42, W * 0.32, L * 0.3, W * 0.36, POND, 'water', { z: 7, rim: { tone: [132, 146, 100], wide: 2.4, tall: 0 } });
	k.ground(-L * 0.1, W * 0.34, 4.5, 15, FLAGS, 'flags', { z: 8, tall: 1 });
	for (let n = 0; n < 4; n++) k.dot(-L * 0.44 + n * 9, W * 0.32 - W * 0.36 - 3, 2, 1.5, 'flat', STONE, 9);
	// Linen laid out on the grass, in rows.
	for (let r = 0; r < 4; r++) {
		for (let n = 0; n < 8; n++) {
			if (roll() < 0.25) continue;
			const tone: RGB = roll() < 0.72 ? [244, 242, 234] : roll() < 0.5 ? [228, 220, 196] : [202, 216, 228];
			const [c, s] = k.way(0);
			const skew = (roll() - 0.5) * 0.2;
			k.push(plot(...k.at(L * 0.06 + n * 12 + roll(), -W * 0.62 + r * 10.5 + roll()), 4.4, 2.9, c * Math.cos(skew) - s * Math.sin(skew), s * Math.cos(skew) + c * Math.sin(skew), tone, 'plain', { z: 8, a: 0.96 }));
		}
	}
	// And hung on lines, between posts.
	for (let r = 0; r < 3; r++) {
		const b = W * 0.3 + r * 13;
		k.line([L * 0.16, b, L * 0.7, b + 3], 0.35, [90, 76, 60], 'plain', { z: 20, tall: 6 });
		for (let a = L * 0.18; a < L * 0.66; a += 9 + 5 * roll()) {
			if (roll() < 0.3) continue;
			const at = b + ((a - L * 0.16) / (L * 0.54)) * 3;
			k.line([a, at, a + 6, at + 0.35], 0.9, roll() < 0.8 ? [246, 244, 238] : [196, 120, 100], 'plain', { z: 21, tall: 5.5 });
		}
	}
	// Trees round its edge, where nobody walks.
	for (let n = 0; n < 13; n++) {
		const turn = (n / 13) * Math.PI * 2 + 0.2;
		if (roll() < 0.2) continue;
		const a = Math.cos(turn) * L * 0.9;
		const b = Math.sin(turn) * W * 0.9;
		if (a > 0 && Math.abs(b) < W * 0.75 && a < L * 0.75) continue;
		k.green(a, b, 9 + 6 * roll());
	}
}

/** An inn for carters: four ranges round a cobbled yard, the way in under one of them, wagons standing inside. */
function inn(k: Kit) {
	const { L, W, roll, p } = k;
	const gate = Number(p.spec.gate ?? 2);
	const h = Math.min(L, W) * 0.155;
	k.ground(0, 0, L - 2 * h, W - 2 * h, COBBLE, 'cobble', { z: 6 });
	const tones: RGB[] = [TILE, DARKTILE, [184, 106, 72], [160, 88, 60]];
	for (let side = 0; side < 4; side++) {
		const flat = side % 2 === 0;
		const half = flat ? L : W - 2 * h;
		const a = flat ? 0 : side === 1 ? L - h : -L + h;
		const b = flat ? (side === 0 ? -W + h : W - h) : 0;
		// The range across from the way in is the inn itself, a floor higher.
		const tall = (side + 2) % 4 === gate ? 27 : 18;
		const tone = tones[side];
		const lay = (from: number, to: number) => k.house(flat ? a + (from + to) / 2 : a, flat ? b : b + (from + to) / 2, (to - from) / 2, h, tall, tone, { rise: h * 0.7, stacks: to - from > 40 ? 2 : 1 }, flat ? 0 : 1);
		if (side === gate) {
			// The way in: an arch, with a room over it.
			const mid = half * 0.25;
			lay(-half, mid - 6.5);
			lay(mid + 6.5, half);
			k.house(flat ? a + mid : a, flat ? b : b + mid, 6.5, h * 0.92, tall - 5, LEAD, { cloth: 'lead', form: 'flat', rise: 0 }, flat ? 0 : 1);
		} else lay(-half, half);
	}
	// Wagons in the yard, a well, the dung of the stables in a heap.
	for (let n = 0; n < 3; n++) k.push(...cart(...k.at((n - 1) * (L - 2 * h) * 0.55, (roll() - 0.5) * (W - 2 * h) * 0.9), ...k.way(roll() < 0.5 ? 0 : 2), n * 2));
	k.dot((L - 2 * h) * 0.7, -(W - 2 * h) * 0.6, 3.4, 3, 'flat', STONE, 24);
	k.dot(-(L - 2 * h) * 0.75, (W - 2 * h) * 0.6, 4, 3, 'heap', [112, 96, 66], 24);
}

/** A great house in its own walled garden: the house across the top with a wing each side, gravel before it, beds and a walk below. */
function mansion(k: Kit) {
	const { L, W, roll, p } = k;
	const gate = Number(p.spec.gate ?? 2);
	k.ground(0, 0, L, W, LAWN, 'grass', { z: 6, a: 0.94 });
	k.ring(0, 0, L, W, 1.1, WALL, 'wall', 8, [[gate, 0, 12]]);
	const hb = -W * 0.5;
	k.house(0, hb, L * 0.54, 14, 30, PALE, { cloth: 'stone', form: 'hip', rise: 11, stacks: 2 });
	for (const side of [-1, 1]) k.house(side * (L * 0.54 - 11), hb + 14 + 13, 13, 11, 26, PALE, { cloth: 'stone', form: 'hip', rise: 9, stacks: 1 }, 1);
	k.ground(0, hb + 28, L * 0.54 - 23, 13, GRAVEL, 'plain', { z: 7 });
	k.line([0, hb + 28, 0, W - 1], 3.2, GRAVEL, 'plain', { z: 7 });
	for (const sa of [-1, 1]) {
		for (const sb of [0, 1]) k.ground(sa * L * 0.44, W * 0.1 + sb * W * 0.44, L * 0.3, W * 0.16, [108, 146, 80], 'beds', { z: 7, rim: { tone: [82, 112, 64], wide: 1.3, tall: 2 } });
	}
	k.dot(0, W * 0.32, 4.2, 2, 'flat', PALE, 24);
	k.dot(0, W * 0.32, 2.4, 2.2, 'flat', POND, 25);
	k.house(L - 10, W * 0.62, W * 0.2, 7.5, 12, DARKTILE, { form: 'lean', rise: 4 }, 1);
	for (let n = 0; n < 8; n++) k.green((n % 2 ? 1 : -1) * (L - 9 - 4 * roll()), -W * 0.2 + (Math.floor(n / 2) * W) / 3.6, 7 + 4 * roll());
}

/** A counter where goods are pledged: a stout house under a green roof, an awning over its door. */
function shop(k: Kit) {
	const { L, W } = k;
	k.ground(0, 0, L, W, COBBLE, 'cobble', { z: 6 });
	k.house(0, -W * 0.14, L * 0.84, W * 0.6, 24, [112, 134, 122], { cloth: 'lead', form: 'hip', rise: 9, stacks: 1 });
	k.house(0, W * 0.46 + 3.4, L * 0.5, 3.2, 9, [70, 104, 150], { form: 'awning', cloth: 'cloth', rise: 0, z: 28 });
	k.goods(L * 0.6, W * 0.75, 4, 4);
}

/** A stall: an awning, and a desk under it. */
function stall(k: Kit) {
	const { L, W } = k;
	k.house(0, 0, L, W, 8, [226, 216, 190], { form: 'awning', cloth: 'cloth', rise: 0, z: 27 });
	k.house(0, W + 2.4, 2.8, 1.2, 3, [150, 122, 88], { form: 'deck', cloth: 'plank', rise: 0, z: 24 });
}

/** A burying ground: walled, a domed house for washing the dead inside its gate, the graves in rows, yews. */
function graveyard(k: Kit) {
	const { L, W, roll, p } = k;
	const gate = Number(p.spec.gateAt ?? -W * 0.2);
	k.ground(0, 0, L, W, [110, 150, 84], 'grass', { z: 6, a: 0.95, rim: { tone: WALL, wide: 2.2, tall: 6 } });
	// In at the gate, to the middle, and a walk crossing it.
	k.line([L + 8, gate, L * 0.25, gate, 0, 0, -L * 0.82, 0], 3, GRAVEL, 'earth', { z: 8 });
	k.line([0, -W * 0.88, 0, W * 0.88], 2.6, GRAVEL, 'earth', { z: 8 });
	const wa = L - 36;
	const wb = gate - 32;
	k.house(wa, wb, 14, 14, 13, PALE, { cloth: 'stone', form: 'flat', rise: 0 });
	k.dot(wa, wb, 10.5, 15, 'dome', [216, 210, 192], 32);
	k.house(wa, wb + 17.5, 5, 3.5, 9, PALE, { cloth: 'stone', form: 'flat', rise: 0 });
	// Rows of stones, some long filled and some not yet.
	for (let b = -W + 10; b <= W - 8; b += 12.5) {
		if (Math.abs(b) < 7) continue;
		for (const [from, to] of [
			[-L + 9, -6],
			[6, L - 9]
		]) {
			let a = from + 6 * roll();
			while (a < to - 8) {
				const end = Math.min(to, a + 18 + 80 * roll());
				const mid = (a + end) / 2;
				const taken = (mid > wa - 30 && Math.abs(b - wb) < 30) || (mid > L * 0.2 && Math.abs(b - gate) < 7);
				if (!taken) k.line([a, b, end, b], 1.25, [190 + 16 * roll(), 190 + 14 * roll(), 184 + 12 * roll()], 'dash', { z: 22, tall: 3 });
				a = end + (roll() < 0.35 ? 12 + 34 * roll() : 5);
			}
		}
	}
	// A few tombs for those who could pay for one.
	for (let n = 0; n < 9; n++) {
		const a = (roll() - 0.5) * 1.7 * L;
		const b = (roll() - 0.5) * 1.8 * W + 6;
		if (Math.abs(a) < 8 || (a > wa - 26 && Math.abs(b - wb) < 28)) continue;
		k.house(a, b, 3.4, 1.8, 3.6, PALE, { cloth: 'stone', form: 'flat', rise: 0, z: 23 });
	}
	for (let n = 0; n < 10; n++) {
		const a = (n % 2 ? 1 : -1) * (L - 13 - 10 * roll());
		const b = -W + 18 + (Math.floor(n / 2) * (2 * W - 36)) / 4 + 10 * roll();
		if (a > wa - 28 && Math.abs(b - wb) < 30) continue;
		k.green(a, b, 8 + 4 * roll(), YEW);
	}
}

/** A warehouse. The largest has two roofs side by side, and a door painted blue. */
function warehouse(k: Kit) {
	const { L, W, p } = k;
	if (p.spec.blue) {
		for (const side of [-1, 1]) k.house(0, side * W * 0.5, L, W * 0.5, 36, [98, 112, 136], { cloth: 'slate', rise: 11 });
		k.house(-L * 0.2, W + 2.6, 8, 2.8, 13, [36, 92, 182], { form: 'flat', cloth: 'lead', rise: 0, z: 28 });
		for (const side of [-1, 1]) k.line([side * L, W * 0.5, side * (L + 7), W * 0.5], 0.7, SPAR, 'plain', { z: 36, tall: 36 });
	} else {
		k.house(0, 0, L, W, 30, [142, 90, 66], { cloth: 'tile', rise: 11 });
	}
}

/** A church: tower to the west, nave and aisles, transepts, the chancel and its apse to the east, in a walled yard. */
function church(k: Kit) {
	const { L, W, roll } = k;
	k.ground(0, 0, L, W, [118, 156, 86], 'grass', { z: 6, a: 0.95, rim: { tone: WALL, wide: 2, tall: 5 } });
	const na = -L * 0.08;
	const nl = L * 0.4;
	k.house(na, 0, nl, 17, 44, LEAD, { cloth: 'lead', rise: 13 });
	k.house(na, 25, nl, 8, 24, LEAD, { cloth: 'lead', form: 'lean', rise: 6 }, 0);
	k.house(na, -25, nl, 8, 24, LEAD, { cloth: 'lead', form: 'lean', rise: 6 }, 2);
	const ta = na + nl + 15;
	k.house(ta, 0, 38, 15, 44, LEAD, { cloth: 'lead', rise: 13 }, 1);
	k.house(ta + 15 + 20, 0, 20, 14, 40, LEAD, { cloth: 'lead', rise: 11 });
	k.dot(ta + 15 + 40, 0, 14, 34, 'cone', LEAD, 30);
	// The tower, and the spire on it.
	const wa = na - nl - 15;
	k.house(wa, 0, 15, 15, 84, [184, 178, 164], { cloth: 'stone', form: 'flat', rise: 0, z: 33 });
	k.house(wa, 0, 8.5, 8.5, 86, LEAD, { cloth: 'lead', form: 'spire', rise: 36, z: 34 });
	k.house(na - nl * 0.45, 33 + 6, 7, 6, 14, LEAD, { cloth: 'lead', rise: 4 }, 1);
	// The way to the west door, and to the porch.
	k.line([-L - 6, 0, wa - 15, 0], 3, GRAVEL, 'earth', { z: 8 });
	k.line([na - nl * 0.45, W + 6, na - nl * 0.45, 46], 2.4, GRAVEL, 'earth', { z: 8 });
	// Its own dead, north and south of it.
	for (const side of [-1, 1]) {
		for (let b = 52; b < W - 8; b += 12) {
			let a = -L + 12 + 10 * roll();
			while (a < L - 14) {
				const end = Math.min(L - 10, a + 16 + 60 * roll());
				if (!(side > 0 && Math.abs((a + end) / 2 - (na - nl * 0.45)) < (end - a) / 2 + 5)) k.line([a, side * b, end, side * b], 1.25, [196, 194, 186], 'dash', { z: 22, tall: 3 });
				a = end + 8 + 30 * roll();
			}
		}
	}
	for (let n = 0; n < 6; n++) k.green((roll() - 0.5) * 1.7 * L, (n % 2 ? 1 : -1) * (W - 14 - 8 * roll()), 8 + 4 * roll(), n % 3 ? YEW : undefined);
}

/** The seat of a lord: a curtain wall with a tower at each corner and a gatehouse, a great hall, an older keep, and a garden walled off from the court. */
function manor(k: Kit) {
	const { L, W, roll } = k;
	k.ground(0, 0, L, W, [178, 166, 138], 'plain', { z: 6, a: 0.92 });
	k.ring(0, 0, L, W, 3.2, [160, 154, 142], 'wall', 18, [[3, 0, 14]]);
	for (const sa of [-1, 1]) for (const sb of [-1, 1]) k.dot(sa * L, sb * W, 11.5, 22, 'cone', SLATE, 34);
	k.house(-L, 0, 19, 12, 30, [156, 150, 138], { cloth: 'stone', form: 'flat', rise: 0, z: 33 }, 1);
	for (const side of [-1, 1]) k.dot(-L - 5, side * 23, 8, 30, 'cone', SLATE, 34);
	k.ground(-L * 0.38, W * 0.05, L * 0.5, W * 0.55, COBBLE, 'cobble', { z: 7 });
	// The great hall across the north of the court, its porch, the solar at its high end and the kitchen at its low.
	const hb = -W * 0.55;
	const ha = -L * 0.2;
	const hl = L * 0.42;
	k.house(ha, hb, hl, 21, 40, BLUE, { cloth: 'slate', rise: 14, stacks: 2 });
	k.house(ha - hl * 0.6, hb + 21 + 7, 8, 7, 18, BLUE, { cloth: 'slate', rise: 5 }, 1);
	k.house(ha + hl + 16, hb + 16, 37, 16, 36, BLUE, { cloth: 'slate', form: 'hip', rise: 11, stacks: 1 }, 1);
	k.house(ha - hl - 15, hb + 4, 20, 14, 24, DARKTILE, { form: 'hip', rise: 8, stacks: 1 }, 1);
	// The keep: older than the hall and higher, a stair turret at its corner, the lord's colours over it.
	const ka = L * 0.52;
	const kb = -W * 0.62;
	k.house(ka, kb, 23, 23, 74, [172, 166, 152], { cloth: 'stone', form: 'flat', rise: 0, z: 33 });
	k.dot(ka + 23, kb - 23, 8, 86, 'cone', SLATE, 35);
	k.dot(ka, kb, 0.9, 112, 'flat', SPAR, 46);
	k.push(plot(...k.at(ka + 5.5, kb), 5, 2.6, ...k.way(0), [150, 40, 46], 'plain', { z: 47, tall: 104 }));
	// Stables along the south wall, stores along the west, a chapel standing free.
	k.house(-L * 0.4, W - 13, L * 0.42, 9, 14, DARKTILE, { form: 'lean', rise: 5 }, 2);
	k.house(-L + 14, W * 0.5, W * 0.25, 9, 13, PLANK, { cloth: 'plank', form: 'lean', rise: 4 }, 3);
	k.house(-L * 0.02, W * 0.36, 24, 10, 26, LEAD, { cloth: 'lead', rise: 8 });
	k.dot(-L * 0.02 + 26, W * 0.36, 9, 22, 'cone', LEAD, 31);
	k.dot(-L * 0.5, W * 0.1, 4.5, 3, 'flat', STONE, 24);
	k.dot(-L * 0.5, W * 0.1, 2.6, 3.1, 'flat', [60, 84, 96], 25);
	k.push(...cart(...k.at(-L * 0.6, W * 0.62), ...k.way(0), 9));
	k.goods(-L * 0.78, W * 0.3, 6, 5);
	// The garden: beds in a knot, a fishpond, an orchard, a dovecote.
	const ga = L * 0.56;
	const gb = W * 0.3;
	const gl = L * 0.38;
	const gw = W * 0.54;
	k.ground(ga, gb, gl, gw, LAWN, 'grass', { z: 7, a: 0.96 });
	k.ring(ga, gb, gl, gw, 0.9, WALL, 'wall', 6, [[3, -gw * 0.3, 8]]);
	for (let i = 0; i < 2; i++) {
		for (let j = 0; j < 2; j++) k.ground(ga - gl * 0.46 + i * gl * 0.92, gb - gw * 0.72 + j * gw * 0.36, gl * 0.36, gw * 0.13, [108, 146, 80], 'beds', { z: 8, rim: { tone: [82, 112, 64], wide: 1.3, tall: 2 } });
	}
	k.oval(ga - gl * 0.1, gb + gw * 0.02, gl * 0.42, gw * 0.1, POND, 'water', { z: 8, rim: { tone: PALE, wide: 1.6, tall: 1 } });
	for (let i = 0; i < 5; i++) {
		for (let j = 0; j < 3; j++) if (roll() > 0.1) k.green(ga - gl * 0.8 + i * gl * 0.4 + 2 * roll(), gb + gw * 0.36 + j * gw * 0.24 + 2 * roll(), 6 + 2 * roll(), [84, 128, 62]);
	}
	k.dot(ga + gl * 0.66, gb - gw * 0.2, 8.5, 20, 'cone', [150, 146, 136], 31);
	for (let n = 0; n < 5; n++) k.green(-L * 0.85 + n * L * 0.2, hb - 34 - 6 * roll(), 8 + 5 * roll());
}

// ----------------------------------------------------------------- by the water

/** The office of whoever keeps a harbour: a stone house, its flagstaff, and what waits to be weighed. */
function office(k: Kit) {
	const { L, W } = k;
	k.ground(0, 0, L, W, FLAGS, 'flags', { z: 6 });
	k.house(-L * 0.15, -W * 0.2, L * 0.7, W * 0.6, 26, BLUE, { cloth: 'slate', form: 'hip', rise: 9, stacks: 2 });
	k.house(-L * 0.15, W * 0.4 + 5, 7, 5, 12, LEAD, { cloth: 'lead', form: 'flat', rise: 0 });
	k.dot(L * 0.78, W * 0.5, 0.9, 54, 'flat', SPAR, 46);
	k.push(plot(...k.at(L * 0.78 + 5, W * 0.5), 4.6, 2.5, ...k.way(0), [176, 38, 44], 'plain', { z: 47, tall: 50 }));
	// The beam everything landed is weighed at.
	k.line([L * 0.6, -W * 0.5, L * 0.6 + 12, -W * 0.5], 0.7, SPAR, 'plain', { z: 30, tall: 12 });
	k.goods(L * 0.66, -W * 0.3, 6, 9);
}

/** The biggest boat shed, with a loft over it where there is ale: the ways run from its doors down to the water. */
function boatshed(k: Kit) {
	const { L, W, roll, site } = k;
	k.house(0, 0, L, W, 22, TAR, { cloth: 'plank', rise: 11 });
	k.house(-L * 0.45, 0, W + 3, 9, 25, [178, 102, 68], { cloth: 'tile', rise: 8, stacks: 1, z: 31 }, 1);
	k.line([-L * 0.45 - 13, W + 2.2, -L * 0.45 + 5, W + 2.2], 1.7, [144, 120, 90], 'planks', { z: 28, tall: 10 });
	// The ways: timbers laid down the beach, greased, as far as the water at low tide.
	let reach = 0;
	while (reach < 900 && shoreAt(site.g, ...k.at(L + reach, 0)) > -14) reach += 8;
	k.line([L, 0, L + reach, 0], 5.5, [150, 128, 98], 'planks', { z: 9, tall: 0.8 });
	k.dot(L + 16, W + 9, 3.2, 4, 'flat', [104, 84, 62], 24);
	const [c, s] = k.way(2);
	k.push(...boat(...k.at(L + 46, 0), 30, c, s, 'lugger', 71));
	k.push(...boat(...k.at(L + 30, -W - 16), 26, c, s, 'lugger', 72));
	k.push(...boat(...k.at(L * 0.3, -W - 13), 16, ...k.way(0), 'skiff', 73, true));
	// Nets hung to dry along its side.
	for (let n = 0; n < 3; n++) {
		const a = -L * 0.2 + n * 30;
		k.ground(a, W + 15, 11, 6, [128, 122, 108], 'plain', { z: 17, a: 0.34 });
		for (const off of [-6, 0, 6]) k.line([a - 11, W + 15 + off, a + 11, W + 15 + off], 0.45, [92, 76, 58], 'dash', { z: 18, tall: 5 });
	}
	site.tread(k.p.x, k.p.y, L * W * 6 * (0.6 + 0.4 * roll()));
}

/** A chandler's: the shop, an open store, and a yard of spars, casks and cordage, a boat on the stocks. */
function chandlery(k: Kit) {
	const { L, W, roll, p, site } = k;
	const gate = Number(p.spec.gate ?? 2);
	k.ground(0, 0, L, W, EARTH, 'plain', { z: 6, a: 0.9 });
	k.ring(0, 0, L, W, 0.7, WOOD, 'fence', 5, [[gate, 0, 12]]);
	k.house(-L * 0.42, -W * 0.22, L * 0.5, W * 0.62, 20, TILE, { stacks: 1 });
	k.house(L * 0.48, -W + 8.5, L * 0.42, 6.5, 11, PLANK, { cloth: 'plank', form: 'lean', rise: 3.5 });
	for (let n = 0; n < 7; n++) k.line([L * 0.12 + 3 * roll(), W * 0.5 + n * 2.3, L * 0.92, W * 0.5 + n * 2.3 + roll()], 0.6, [188, 166, 126], 'plain', { z: 22, tall: 2 });
	k.push(...boat(...k.at(L * 0.52, -W * 0.02), 22, ...k.way(0), 'skiff', 81));
	k.goods(-L * 0.4, W * 0.72, 7, 10);
	for (let n = 0; n < 3; n++) k.dot(L * 0.14 + n * 5, W * 0.2 + 3 * roll(), 2.1, 1.5, 'flat', [200, 180, 132], 23);
	site.tread(p.x, p.y, L * W * 4);
}

/** Salt sheds, long and low, and beside them the ground where the catch is sold: stalls in rows, a cross. */
function market(k: Kit) {
	const { L, W, roll, site, p } = k;
	k.ground(-L * 0.08, -W + 34, L * 0.9, 36, [228, 224, 214], 'plain', { z: 5, a: 0.4 });
	for (let n = 0; n < 3; n++) k.house(-L * 0.08, -W + 11 + n * 23, L * 0.86, 9.5, 13, [180 - 8 * n, 172 - 8 * n, 154 - 8 * n], { cloth: 'plank', rise: 5 });
	const mb = W * 0.52;
	k.ground(0, mb, L, W * 0.46, FLAGS, 'flags', { z: 6, a: 0.95 });
	for (const row of [0, 1]) {
		for (let n = 0; n < 9; n++) {
			if (roll() < 0.15) continue;
			k.house(-L * 0.84 + n * L * 0.19 + 2 * roll(), mb - 13 + row * 25, 7, 4.4, 8, AWNINGS[Math.floor(roll() * AWNINGS.length)], { form: 'awning', cloth: 'cloth', rise: 0, z: 27 });
			// The catch, laid out in front of it.
			if (roll() < 0.7) k.ground(-L * 0.84 + n * L * 0.19, mb - 13 + row * 25 + (row ? -7.5 : 7.5), 5.5, 1.7, [196, 204, 208], 'beds', { z: 8, a: 0.9 });
		}
	}
	k.dot(L * 0.88, mb, 6, 1.5, 'flat', STONE, 24);
	k.dot(L * 0.88, mb, 1.5, 15, 'flat', PALE, 31);
	k.goods(-L * 0.9, -W + 62, 8, 12);
	k.goods(L * 0.8, -W + 30, 6, 9);
	k.push(...cart(...k.at(L * 0.5, mb), ...k.way(2), 21));
	site.tread(p.x, p.y, L * W * 5);
}

/** Salt pans: shallow beds the sea is let into and left to dry, whiter the longer they have stood. */
function saltpans(k: Kit) {
	const { L, W, roll, site } = k;
	const cols = Math.max(3, Math.round(L / 26));
	for (const row of [-1, 1]) {
		for (let n = 0; n < cols; n++) {
			const dry = roll();
			const tone: RGB = [150 + 80 * dry, 172 + 50 * dry, 180 + 34 * dry];
			k.ground(-L + ((n + 0.5) * 2 * L) / cols, row * W * 0.5, L / cols - 1.2, W * 0.5 - 1.2, tone, 'salt', { z: 6, a: 0.96, rim: { tone: [156, 134, 104], wide: 1.6, tall: 1.2 }, seed: Math.floor(dry * 40) });
		}
	}
	// The cut that lets the sea in, along their seaward side and out to the water, and the sluice on it.
	let reach = 0;
	while (reach < 700 && shoreAt(site.g, ...k.at(0, -W - 5 - reach)) > -6) reach += 8;
	k.line([-L - 2, -W - 5, L + 2, -W - 5], 2.4, [116, 160, 172], 'plain', { z: 6, a: 0.88 });
	k.line([0, -W - 5, 0, -W - 5 - reach], 3, [116, 160, 172], 'plain', { z: 6, a: 0.88 });
	k.line([-5, -W - 12, 5, -W - 12], 0.9, SPAR, 'plain', { z: 20, tall: 4 });
	for (let n = 0; n < 7; n++) k.dot(-L + roll() * 2 * L, W + 9 + 7 * roll(), 3.5 + 3 * roll(), 5, 'heap', [242, 240, 232], 24);
	k.house(L + 22, 4, 12, 9, 12, TAR, { cloth: 'plank', rise: 5 });
	k.dot(L + 22, -9, 2, 26, 'stack', BRICK, 36);
	site.smokes.push([...k.at(L + 22, -9), 5, 170]);
	site.tread(...k.at(L + 10, W), 2400);
}

/** A lookout: an old round tower with the fire basket on its head, the keepers' house in its lee, a mast to signal from, a daymark, and the pilots' boats drawn up below. */
function lookout(k: Kit) {
	const { site, roll } = k;
	// The tower, on its plinth: the walk within its parapet, and the basket.
	k.dot(0, 0, 16, 2, 'flat', [186, 180, 164], 20);
	k.dot(0, 0, 12.5, 44, 'flat', [148, 144, 134], 40);
	k.dot(0, 0, 9.8, 46, 'flat', [188, 184, 172], 41);
	k.dot(0, 0, 3, 50, 'flat', [58, 56, 56], 42);
	k.dot(0, 0, 1.8, 51, 'flat', [232, 134, 56], 43);
	// The keepers' house, the hut where the pilots wait, and a wall round the lot against the blown sand.
	k.house(-36, 9, 15, 8.5, 13, [150, 140, 124], { cloth: 'slate', rise: 6, stacks: 1 });
	k.house(-30, -22, 9, 6, 9, TAR, { cloth: 'plank', rise: 4 });
	k.ground(-18, -2, 38, 32, [206, 192, 156], 'plain', { z: 2, a: 0.7 });
	k.line([-58, -7, -58, -36, 24, -36, 24, 32, -58, 32, -58, 7], 1.3, [162, 156, 142], 'wall', { z: 21, tall: 5 });
	for (let n = 0; n < 5; n++) k.dot(-50 + 9 * roll(), 20 + 8 * roll(), 1.6 + roll(), 3, 'heap', [96, 80, 60], 22);
	// The mast, with the day's signal on its yard.
	k.dot(40, 0, 0.9, 56, 'flat', SPAR, 46);
	k.line([33, 0, 47, 0], 0.5, SPAR, 'plain', { z: 47, tall: 46 });
	k.push(plot(...k.at(44.5, 0), 2.8, 1.7, ...k.way(0), [176, 38, 44], 'plain', { z: 48, tall: 42 }));
	k.push(plot(...k.at(36, 0), 2.4, 1.7, ...k.way(0), [232, 196, 70], 'plain', { z: 48, tall: 42 }));
	// The gigs, bows to the tower, on the side the water is nearest; the path down to them, and the daymark above them.
	const [x, y] = k.at(0, 0);
	const g = site.g;
	const dx = beachAt(g, x + 20, y) - beachAt(g, x - 20, y);
	const dy = beachAt(g, x, y + 20) - beachAt(g, x, y - 20);
	const len = Math.hypot(dx, dy) || 1;
	const [ix, iy] = [dx / len, dy / len];
	const down = Math.max(30, beachAt(g, x, y) - 60);
	const path: number[] = [];
	for (let n = 0; n <= 12; n++) {
		const t = n / 12;
		const sway = Math.sin(t * Math.PI * 2) * down * 0.05;
		path.push(x - ix * (30 + (down - 30) * t) - iy * sway, y - iy * (30 + (down - 30) * t) + ix * sway);
	}
	k.push(stroke(path, 2.6, [214, 196, 156], 'earth', { z: 3, a: 0.8 }));
	k.push(round(x - ix * down * 0.45 + iy * 46, y - iy * down * 0.45 - ix * 46, 5.5, 20, 'cone', [238, 234, 224], 30));
	for (let n = -1; n <= 1; n++) {
		const bx = x - ix * down - iy * n * 15;
		const by = y - iy * down + ix * n * 15;
		k.push(...boat(bx + 4 * roll(), by + 4 * roll(), n === 0 ? 28 : 18, ix, iy, 'skiff', 90 + n));
	}
	for (let a = -52; a <= 20; a += 16) for (let b = -30; b <= 28; b += 14) site.tread(...k.at(a, b), 110);
}

/** A windmill on its hill, and the miller's house under it. */
function windmill(k: Kit) {
	k.dot(0, 0, 11, 24, 'cone', [198, 188, 166], 31);
	k.dot(0, 0, 5.6, 40, 'dome', [96, 84, 70], 32);
	// Its sails stand on edge to whoever looks down on them: a line, and a long shadow.
	k.line([7, -20, 7, 20], 1.2, [228, 222, 206], 'plain', { z: 47, tall: 44 });
	k.line([-14, 0, -6, 0], 0.7, SPAR, 'plain', { z: 33, tall: 30 });
	k.house(36, 20, 12, 8, 13, THATCH, { cloth: 'thatch', stacks: 1 });
	k.house(40, -14, 9, 6, 9, PLANK, { cloth: 'plank', rise: 3.5 }, 1);
	k.push(...cart(...k.at(16, 16), ...k.way(0), 31));
	for (let a = -12; a <= 44; a += 14) for (let b = -22; b <= 26; b += 14) k.site.tread(...k.at(a, b), 40);
}

/** Sheds along the back of a quay, where what is landed lies until it is carried up: side by side, a hoist on each, carts before them. */
function sheds(k: Kit) {
	const { L, W, roll, site, p } = k;
	const count = Math.max(2, Math.round((2 * L) / 118));
	const each = (2 * L) / count;
	const tones: RGB[] = [DARKTILE, [104, 108, 118], [142, 90, 66], PLANK, [150, 96, 68]];
	for (let n = 0; n < count; n++) {
		const a = -L + (n + 0.5) * each;
		const long = each / 2 - 5 - 6 * roll();
		k.house(a, 2 * roll(), long, W - 2 * roll(), 22 + 8 * roll(), tones[Math.floor(roll() * tones.length)], { cloth: roll() < 0.3 ? 'slate' : 'tile', rise: 9 });
		k.line([a, -W, a, -W - 6], 0.7, SPAR, 'plain', { z: 36, tall: 24 });
		k.goods(a + (roll() - 0.5) * long, -W - 9, 7, 5 + Math.floor(roll() * 6));
		if (roll() < 0.6) k.push(...cart(...k.at(a + (roll() - 0.5) * long, W + 9), ...k.way(roll() < 0.5 ? 0 : 2), n + 40));
	}
	site.tread(p.x, p.y, L * W * 8);
}

/** A rope walk: one long low shed, as long as the longest cable, and the ground beside it where the yarn is laid out. */
function ropewalk(k: Kit) {
	const { L, W, roll, site, p } = k;
	k.house(0, 0, L, W, 10, [150, 132, 106], { cloth: 'plank', rise: 4 });
	k.house(-L - 14, 0, 12, W + 5, 14, TAR, { cloth: 'plank', rise: 6 }, 1);
	for (let n = 0; n < 4; n++) k.line([-L * 0.9, W + 7 + n * 3, L * 0.95, W + 7 + n * 3 + roll()], 0.4, [206, 188, 140], 'plain', { z: 22, tall: 2.5 });
	for (let a = -L * 0.9; a < L; a += 34) k.line([a, W + 5, a, W + 19], 0.5, SPAR, 'plain', { z: 23, tall: 3 });
	for (let n = 0; n < 5; n++) k.dot(L + 8 + 5 * roll(), -4 + n * 4, 2.2, 2, 'flat', [200, 180, 132], 23);
	for (let a = -L; a <= L; a += 16) site.tread(...k.at(a, W + 10), 16 * 16 * 0.4);
	void p;
}

/** A quarry: a bite out of the hill, its face pale, its floor trodden, the spoil tipped below it, and a kiln where the stone is burnt for lime. */
function quarry(k: Kit) {
	const { L, W, roll, site, p } = k;
	// The pit is no neat bowl: bay after bay, each cut back from the last. The face first, in its own shade, then the floor within it.
	const bays: [number, number, number][] = [];
	for (let n = 0; n < 12; n++) {
		const t = n / 11;
		bays.push([(-0.8 + 1.6 * t) * L + 16 * (roll() - 0.5), (0.3 * Math.sin(t * 5.2) + 0.36 * (roll() - 0.5)) * W, (0.3 + 0.32 * roll()) * W]);
	}
	for (const [a, b, r] of bays) k.oval(a - 4, b - 3, r + 7, r * 0.86 + 7, [140, 132, 114], 'plain', { z: 4, a: 0.96 });
	for (const [a, b, r] of bays) k.oval(a, b, r, r * 0.86, [220, 214, 196], 'cinder', { z: 4.1, a: 0.96 });
	for (const [a, b, r] of bays) if (roll() < 0.7) k.oval(a + 3, b + 2, r * 0.5, r * 0.4, [200, 192, 172], 'plain', { z: 4.2, a: 0.55 });
	for (let n = 0; n < 9; n++) {
		const [a, b, r] = bays[Math.floor(roll() * bays.length)];
		k.dot(a + r * 0.6 * (roll() - 0.5), b + r * 0.6 * (roll() - 0.5), 3 + 4 * roll(), 3, 'heap', [214, 208, 192], 22);
	}
	// Spoil, tipped out of its mouth, and stone stacked for the carts.
	for (let n = 0; n < 6; n++) k.dot(L * (0.9 + 0.5 * roll()), W * (-0.6 + 1.2 * roll()), 8 + 7 * roll(), 6, 'heap', [196, 190, 172], 22);
	k.goods(L * 0.4, W * 0.2, 12, 9);
	k.push(...cart(...k.at(L * 0.55, -W * 0.1), ...k.way(0), 61));
	// The kiln, and the hut of whoever tends it.
	k.dot(L * 1.25, -W * 0.9, 9, 14, 'cone', [150, 144, 132], 31);
	k.dot(L * 1.25, -W * 0.9, 3, 16, 'stack', [90, 84, 80], 36);
	site.smokes.push([...k.at(L * 1.25, -W * 0.9), 7, 240]);
	k.house(L * 1.5, -W * 0.5, 9, 6, 9, THATCH, { cloth: 'thatch', rise: 4 });
	for (let a = -L; a <= L * 1.4; a += 20) for (let b = -W; b <= W; b += 20) if (roll() < 0.6) site.tread(...k.at(a, b), 320);
	void p;
}

const BUILDERS: Record<string, (k: Kit) => void> = {
	ropewalk,
	quarry,
	sheds,
	square,
	works,
	yard,
	green,
	inn,
	mansion,
	shop,
	stall,
	graveyard,
	warehouse,
	church,
	manor,
	office,
	boatshed,
	chandlery,
	market,
	saltpans,
	lookout,
	windmill
};

// ------------------------------------------------------------------ the harbour

/** A line moved sideways: to the right of the way it runs, by so many feet. */
function beside(pts: number[], by: number): number[] {
	const out: number[] = [];
	const n = pts.length / 2;
	const normal = (k: number): [number, number] => {
		const dx = pts[k * 2 + 2] - pts[k * 2];
		const dy = pts[k * 2 + 3] - pts[k * 2 + 1];
		const len = Math.hypot(dx, dy) || 1;
		return [-dy / len, dx / len];
	};
	for (let k = 0; k < n; k++) {
		const [ax, ay] = normal(Math.max(0, k - 1));
		const [bx, by2] = normal(Math.min(n - 2, k));
		let mx = ax + bx;
		let my = ay + by2;
		const len = Math.hypot(mx, my) || 1;
		mx /= len;
		my /= len;
		// At a corner, far enough out that both of its sides are moved by the same.
		const sharp = Math.max(0.5, mx * ax + my * ay);
		out.push(pts[k * 2] + (mx * by) / sharp, pts[k * 2 + 1] + (my * by) / sharp);
	}
	return out;
}

/** Walks a line, calling back every `step` feet with the spot, and the way the line runs there. */
function walk(pts: number[], step: number, from: number, each: (x: number, y: number, ux: number, uy: number, far: number) => void) {
	let far = 0;
	let next = from;
	for (let k = 0; k + 3 < pts.length; k += 2) {
		const dx = pts[k + 2] - pts[k];
		const dy = pts[k + 3] - pts[k + 1];
		const len = Math.hypot(dx, dy) || 1e-6;
		while (next <= far + len) {
			const t = (next - far) / len;
			each(pts[k] + dx * t, pts[k + 1] + dy * t, dx / len, dy / len, next);
			next += step;
		}
		far += len;
	}
}

/** A line with its corners rounded off. */
function rounded(pts: number[], times = 2): number[] {
	let line = pts;
	for (let n = 0; n < times; n++) {
		const out = [line[0], line[1]];
		for (let k = 0; k + 3 < line.length; k += 2) {
			out.push(line[k] * 0.75 + line[k + 2] * 0.25, line[k + 1] * 0.75 + line[k + 3] * 0.25);
			out.push(line[k] * 0.25 + line[k + 2] * 0.75, line[k + 1] * 0.25 + line[k + 3] * 0.75);
		}
		out.push(line[line.length - 2], line[line.length - 1]);
		line = out;
	}
	return line;
}

function raiseHarbour(site: Site) {
	const { plan, things, fx, fy, g } = site;
	const harbour = plan.harbour;
	if (!harbour) return;
	const roll = dice(SEED + 77);
	const feet = (pts: [number, number][]) => pts.flatMap(([x, y]) => [fx(x), fy(y)]);
	/** The way up the beach at a spot, and the spot moved up or down it to so many feet from the water. */
	const inland = (x: number, y: number): [number, number] => {
		const dx = beachAt(g, x + 20, y) - beachAt(g, x - 20, y);
		const dy = beachAt(g, x, y + 20) - beachAt(g, x, y - 20);
		const len = Math.hypot(dx, dy) || 1;
		return [dx / len, dy / len];
	};
	const toShore = (x: number, y: number, want: number): [number, number] => {
		for (let n = 0; n < 16; n++) {
			const [ix, iy] = inland(x, y);
			const off = want - beachAt(g, x, y);
			x += ix * off * 0.7;
			y += iy * off * 0.7;
		}
		return [x, y];
	};
	const bollard = (x: number, y: number) => things.push(round(x, y, 0.95, 7.5, 'flat', [58, 56, 60], 24));

	for (const mole of harbour.moles ?? []) {
		const pts = rounded(feet(mole.points));
		// Its skirt of tumbled rock, then the wall, and the walk along the top of it.
		things.push(stroke(pts, mole.wide / 2 + 10, [128, 122, 114], 'rubble', { z: 7, tall: 3 }));
		things.push(stroke(pts, mole.wide / 2, [180, 176, 166], 'setts', { z: 8, tall: 9 }));
		// A parapet on the side the sea is, and bollards on the other.
		const sea = mole.seaLeft ? -1 : 1;
		things.push(stroke(beside(pts, sea * (mole.wide / 2 - 1.6)), 1.5, [156, 150, 140], 'wall', { z: 9, tall: 13 }));
		walk(beside(pts, -sea * (mole.wide / 2 - 2.6)), 34, 20, bollard);
		if (mole.light) {
			// The light at its head.
			const x = pts[pts.length - 2];
			const y = pts[pts.length - 1];
			things.push(round(x, y, mole.wide / 2 + 5, 10, 'flat', [172, 168, 158], 9));
			things.push(round(x, y, 5, 34, 'dome', [226, 222, 212], 31));
			things.push(round(x, y, 2.1, 44, 'flat', [244, 204, 96], 32));
		}
	}

	for (const quay of harbour.quays ?? []) {
		let edge = feet(quay.points);
		if (quay.shore) {
			// Along the shore as it lies: each point is brought to the water's edge.
			for (let k = 0; k < edge.length; k += 2) [edge[k], edge[k + 1]] = toShore(edge[k], edge[k + 1], 0);
			edge = rounded(edge, 1);
		}
		const half = quay.wide / 2;
		if (quay.timber) {
			// A wharf: planks on piles, out over the water's edge.
			things.push(stroke(beside(edge, half - 12), half, [156, 132, 100], 'planks', { z: 8, tall: 5 }));
			things.push(stroke(beside(edge, -11), 0.9, [78, 64, 52], 'dash', { z: 9, tall: 6 }));
		} else things.push(stroke(beside(edge, half - 4), half, [190, 186, 174], 'setts', { z: 8, tall: 5 }));
		if (quay.timber) edge = beside(edge, -9);
		walk(beside(edge, 2.4), 29, 12, bollard);
		// What is landed on it and what waits to go: in heaps, with a crane now and then.
		let n = 0;
		walk(beside(edge, half * 0.9), 52, 30, (x, y, ux, uy) => {
			n++;
			if (roll() < 0.35) return;
			const count = 3 + Math.floor(roll() * 7);
			for (let k = 0; k < count; k++) {
				const gx = x + (roll() - 0.5) * 16 + -uy * (roll() - 0.5) * 12;
				const gy = y + (roll() - 0.5) * 16 + ux * (roll() - 0.5) * 12;
				const sort = roll();
				if (sort < 0.5) things.push(round(gx, gy, 1.3 + 0.4 * roll(), 8.4, 'flat', [CASK[0] + 30 * roll(), CASK[1] + 24 * roll(), CASK[2] + 14 * roll()], 23));
				else if (sort < 0.85) things.push(roof(gx, gy, 2 + 2 * roll(), 1.6 + roll(), ux, uy, 8 + 3 * roll(), [150 + 30 * roll(), 124 + 24 * roll(), 90 + 16 * roll()], { form: 'deck', cloth: 'plank', rise: 0, z: 23 }));
				else things.push(round(gx, gy, 2 + roll(), 8, 'dome', [206, 196, 168], 23));
			}
			if (n % 4 === 2) {
				// A crane: its house, the wheel inside it, and its jib out over the water.
				const cx = x + uy * (half * 0.9 - 9);
				const cy = y - ux * (half * 0.9 - 9);
				things.push(round(cx, cy, 6.2, 19, 'cone', [124, 104, 84], 31));
				things.push(stroke([cx, cy, cx + uy * 17, cy - ux * 17], 0.75, SPAR, 'plain', { z: 33, tall: 30 }));
			}
		});
		walk(edge, 16, 8, (x, y, ux, uy) => site.tread(x - uy * half, y + ux * half, 16 * quay.wide * 2));
	}

	const berths: [number, number, number, number, number][] = [];
	(harbour.ships ?? []).forEach((ship, n) => {
		const turn = (ship.turn * Math.PI) / 180;
		const kind = ship.kind as BoatKind;
		const long = ship.long ?? (kind === 'cutter' ? 72 : kind === 'cog' ? 84 : kind === 'hulk' ? 80 : kind === 'barge' ? 40 : 30);
		const x = fx(ship.at[0]);
		const y = fy(ship.at[1]);
		things.push(...boat(x, y, long, Math.cos(turn), Math.sin(turn), kind, 500 + n));
		site.claim({ x, y, hl: long / 2 + 4, hw: long * 0.17 + 3, c: Math.cos(turn), s: Math.sin(turn) });
		berths.push([x, y, long, Math.cos(turn), Math.sin(turn)]);
	});

	let moored = 0;
	for (const jetty of harbour.jetties ?? []) {
		let pts: number[];
		if (jetty.points) pts = feet(jetty.points);
		else {
			// From the top of the beach straight out, as far as it is long.
			const [x, y] = toShore(fx(jetty.at![0]), fy(jetty.at![1]), 0);
			const [ix, iy] = inland(x, y);
			const long = jetty.long ?? 200;
			pts = [x + ix * 46, y + iy * 46, x - ix * long, y - iy * long];
		}
		things.push(stroke(pts, jetty.wide / 2, [152, 128, 98], 'planks', { z: 9, tall: 5 }));
		// Boats made fast along it, wherever there is water under them.
		for (const side of [-1, 1]) {
			let next = 0;
			walk(pts, 7, 14, (x, y, ux, uy, far) => {
				if (far < next || shoreAt(g, x, y) > -16) return;
				const big = roll() < 0.4;
				const long = big ? 25 + 12 * roll() : 13 + 6 * roll();
				next = far + long + 5 + (roll() < 0.4 ? 20 + 40 * roll() : 0);
				if (roll() < 0.25) return;
				const off = jetty.wide / 2 + long * (big ? 0.155 : 0.18) + 1.6;
				const bx = x + ux * long * 0.5 - uy * off * side;
				const by = y + uy * long * 0.5 + ux * off * side;
				const way = roll() < 0.5 ? 1 : -1;
				const box = { x: bx, y: by, hl: long / 2, hw: long * 0.18, c: ux * way, s: uy * way };
				if (shoreAt(g, bx, by) > -10 || !site.clear(box, 1.5)) return;
				site.claim(box);
				things.push(...boat(bx, by, long, ux * way, uy * way, big ? 'lugger' : 'skiff', 700 + moored++));
			});
		}
		// Posts at its head, for a bigger boat to lie against.
		const end = pts.length - 2;
		for (const side of [-1, 1]) {
			const ux = pts[end] - pts[end - 2];
			const uy = pts[end + 1] - pts[end - 1];
			const len = Math.hypot(ux, uy) || 1;
			things.push(round(pts[end] + (ux / len) * 3 - (uy / len) * (jetty.wide / 2 + 1.5) * side, pts[end + 1] + (uy / len) * 3 + (ux / len) * (jetty.wide / 2 + 1.5) * side, 1.1, 8, 'flat', [70, 58, 48], 24));
		}
	}
	site.log(`the harbour: ${(harbour.quays ?? []).length} quays, ${(harbour.moles ?? []).length} moles, ${(harbour.jetties ?? []).length} jetties, ${berths.length} ships at their berths and ${moored} boats at the jetties`);
}

/** Builds every place the plan names, and the harbour. */
export function raisePlaces(site: Site) {
	raiseHarbour(site);
	for (const p of site.places) {
		const build = BUILDERS[p.spec.kind];
		if (!build) {
			site.log(`  mind: nothing knows how to build a ${p.spec.kind} (${p.spec.name})`);
			continue;
		}
		build(kit(site, p));
	}
	site.log(`${site.places.length} places built`);
}
