// What the peoples below have built, laid out from a few simple shapes as
// the towns above are (see notable.ts): Zhar'vessa, a city of walled houses
// each round its spire; the Castle of Thorns, wall within wall behind its
// stakes; the market of Oru-Tal; the fort under Kasnen, and the road the
// surface built to its gate.

import { clamp, fbm } from './fields.ts';
import type { Block, Light, RGB, Seat, Way, Yard } from './deep.ts';

type XY = [number, number];

export interface Works {
	blocks: Block[];
	yards: Yard[];
	ways: Way[];
	lights: Light[];
	seats: Seat[];
	roll: () => number;
}

/** A passage leading out of a place: x, y a point, from the middle outward. */
export type Spoke = number[];

interface Site {
	x: number;
	y: number;
	radius: number;
	spokes: Spoke[];
	/** How far a spot is from the nearest wall of rock, and whether it is under water. */
	open: (x: number, y: number) => number;
	wet: (x: number, y: number) => boolean;
}

const shade = ([r, g, b]: RGB, by: number): RGB => [r * by, g * by, b * by];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Shapes placed in a frame of their own: lx along it, ly across it. */
function frame(works: Works, x: number, y: number, turn: number) {
	const c = Math.cos(turn);
	const s = Math.sin(turn);
	const at = (lx: number, ly: number): XY => [x + lx * c - ly * s, y + lx * s + ly * c];
	const box = (lx: number, ly: number, hl: number, hw: number, tall: number, [r, g, b]: RGB, flat = false, across = false) => {
		const [bx, by] = at(lx, ly);
		works.blocks.push({ x: bx, y: by, hl, hw, c: across ? -s : c, s: across ? c : s, tall, r, g, b, round: false, flat });
	};
	const drum = (lx: number, ly: number, radius: number, tall: number, [r, g, b]: RGB, flat = false) => {
		const [bx, by] = at(lx, ly);
		works.blocks.push({ x: bx, y: by, hl: radius, hw: radius, c: 1, s: 0, tall, r, g, b, round: true, flat });
	};
	const yard = (lx: number, ly: number, hl: number, hw: number, [r, g, b]: RGB, wall = false) => {
		const [px, py] = at(lx, ly);
		works.yards.push({ x: px, y: py, hl, hw, c, s, r, g, b, wall });
	};
	const light = (lx: number, ly: number, reach: number, [r, g, b]: RGB, power: number) => {
		const [px, py] = at(lx, ly);
		works.lights.push({ x: px, y: py, reach, r, g, b, power });
	};
	return { at, box, drum, yard, light };
}

/** Streets, kept as stretches too, so that nothing is built on them. */
function streets(works: Works, tone: RGB) {
	const stretches: number[][] = [];
	const street = (pts: number[], half: number, solid = 0.78) => {
		if (pts.length < 4) return;
		works.ways.push({ points: new Float32Array(pts), half, r: tone[0], g: tone[1], b: tone[2], solid });
		for (let k = 0; k + 3 < pts.length; k += 2) stretches.push([pts[k], pts[k + 1], pts[k + 2], pts[k + 3]]);
	};
	const off = (x: number, y: number): number => {
		let best = 1e9;
		for (const [ax, ay, bx, by] of stretches) {
			const dx = bx - ax;
			const dy = by - ay;
			const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-6));
			const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
			if (d < best) best = d;
		}
		return best;
	};
	/** The way the nearest street runs, for a house to face it. */
	const along = (x: number, y: number): number => {
		let best = 1e9;
		let turn = 0;
		for (const [ax, ay, bx, by] of stretches) {
			const dx = bx - ax;
			const dy = by - ay;
			const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-6));
			const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
			if (d < best) {
				best = d;
				turn = Math.atan2(dy, dx);
			}
		}
		return turn;
	};
	return { street, off, along, stretches };
}

function hashTurn(a: number, b: number): number {
	let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return (((h ^ (h >>> 16)) >>> 0) / 4294967296) * Math.PI;
}

// ------------------------------------------------------------- Zhar'vessa

/** The lights of the houses: no two neighbours burn the same. */
const HOUSE: RGB[] = [
	[196, 128, 255],
	[255, 104, 206],
	[112, 214, 255],
	[150, 255, 196],
	[214, 222, 255],
	[255, 96, 120],
	[255, 176, 96]
];
const OBSIDIAN: RGB = [60, 54, 78];
const SLATE: RGB[] = [
	[98, 88, 124],
	[82, 76, 106],
	[114, 98, 136],
	[72, 68, 94],
	[126, 112, 146],
	[90, 96, 128]
];

/** A drow house: a walled compound round its spire, lit in the house's own colour. */
function compound(works: Works, x: number, y: number, size: number, turn: number, glow: RGB) {
	const { box, drum, yard, light } = frame(works, x, y, turn);
	const roll = works.roll;
	const stone = mix(OBSIDIAN, glow, 0.12);
	const roof = mix(OBSIDIAN, glow, 0.3);
	yard(0, 0, size * 0.95, size * 0.8, shade(OBSIDIAN, 1.12), true);
	const spire = Math.min(1.7, 0.3 * size);
	drum(0, -0.12 * size, spire * 1.25, 1.2, stone, true);
	drum(0, -0.12 * size, spire, 2 + 0.3 * size, shade(roof, 1.25));
	drum(0, -0.12 * size, spire * 0.42, 2.6 + 0.34 * size, mix(roof, glow, 0.55));
	for (const side of [-1, 1]) {
		box(side * 0.52 * size, 0.36 * size, 0.3 * size, 0.17 * size, 0.7, pick(roll, SLATE), false, roll() < 0.4);
		if (size > 3.2) box(side * 0.55 * size, -0.42 * size, 0.24 * size, 0.15 * size, 0.6, pick(roll, SLATE));
	}
	if (size > 3.6) {
		for (const [lx, ly] of [
			[-0.95, -0.8],
			[0.95, -0.8],
			[-0.95, 0.8],
			[0.95, 0.8]
		]) {
			drum(lx * size, ly * size, 0.13 * size, 1.5, stone, true);
		}
		box(0, 0.8 * size, 0.2 * size, 0.1 * size, 1.1, stone, true);
	}
	light(0, -0.12 * size, 2.7 * size, glow, 0.5 + 0.06 * size);
}

function pick<T>(roll: () => number, from: T[]): T {
	return from[Math.floor(roll() * from.length)];
}

/**
 * The city of the Akthu'nari: several dozen houses, each a walled compound,
 * ranked by size, the greatest nearest the council's hall in the middle,
 * and the commons crowded into whatever ground lies between them.
 */
export function cityOfHouses(works: Works, site: Site) {
	const { x, y, radius: R, open, wet } = site;
	const roll = works.roll;
	const { street, off, along } = streets(works, [152, 142, 172]);

	// The avenues come in along the passages; more are laid where those leave a wide gap.
	const turns: number[] = [];
	for (const spoke of site.spokes) {
		street(spoke, 0.36);
		turns.push(Math.atan2(spoke[spoke.length - 1] - y, spoke[spoke.length - 2] - x));
	}
	const between = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
	for (let tries = 0; turns.length < 9 && tries < 300; tries++) {
		let turn = roll() * Math.PI * 2;
		if (!turns.every((other) => between(other, turn) > 0.5)) continue;
		turns.push(turn);
		const pts: number[] = [];
		for (let out = 3; out < R; out += 4) {
			pts.push(x + Math.cos(turn) * out, y + Math.sin(turn) * out);
			turn += (roll() - 0.5) * 0.1;
		}
		street(pts, 0.3);
	}
	for (const [share, half] of [
		[0.36, 0.3],
		[0.7, 0.26]
	]) {
		const pts: number[] = [];
		for (let k = 0; k <= 56; k++) {
			const a = (k / 56) * Math.PI * 2;
			const out = R * share * (1 + 0.07 * fbm(Math.cos(a) * 1.6 + 9, Math.sin(a) * 1.6 + share * 20, 77, 2));
			pts.push(x + Math.cos(a) * out, y + Math.sin(a) * out);
		}
		street(pts, half);
	}

	// The council's hall on its square.
	const mid = frame(works, x, y, roll() * Math.PI);
	mid.drum(0, 0, 4.2, 0, [128, 120, 146], true);
	mid.drum(0, 0, 1.9, 1.4, shade(OBSIDIAN, 1.15), true);
	mid.drum(0, 0, 1.5, 2.6, [112, 98, 150]);
	mid.drum(0, 0, 0.6, 3.4, [190, 170, 240]);
	for (let k = 0; k < 8; k++) mid.drum(Math.cos((k / 8) * Math.PI * 2) * 3.1, Math.sin((k / 8) * Math.PI * 2) * 3.1, 0.34, 1.7, shade(OBSIDIAN, 1.3));
	mid.light(0, 0, 12, [226, 214, 255], 0.85);

	// The houses, greatest first.
	const houses: { x: number; y: number; size: number }[] = [];
	const sizes = [6.2, 5.2, 5, 4.8, 4.6, 4.4];
	while (sizes.length < 48) sizes.push(2.5 + 1.7 * roll());
	sizes.forEach((size, rank) => {
		for (let tries = 0; tries < 400; tries++) {
			const turn = roll() * Math.PI * 2;
			const out = rank === 0 ? 10 + 3 * roll() : rank < 6 ? R * (0.22 + 0.34 * roll()) : Math.max(8, R * Math.sqrt(roll()) * 0.96);
			const hx = x + Math.cos(turn) * out;
			const hy = y + Math.sin(turn) * out;
			if (out < 5.4 + size) continue;
			if (off(hx, hy) < size * 0.98 + 0.4) continue;
			if (houses.some((o) => Math.hypot(o.x - hx, o.y - hy) < (o.size + size) * 1.12 + 0.8)) continue;
			if (open(hx, hy) < size + 1.5 || wet(hx, hy)) continue;
			houses.push({ x: hx, y: hy, size });
			// A house faces the street it stands on.
			compound(works, hx, hy, size, along(hx, hy) + (roll() < 0.5 ? 0 : Math.PI), HOUSE[rank % HOUSE.length]);
			break;
		}
	});

	// The commons: everyone who belongs to a house without living in one.
	const STEP = 1.5;
	const span = Math.ceil(R / STEP);
	for (let gy = -span; gy <= span; gy++) {
		for (let gx = -span; gx <= span; gx++) {
			const hx = x + (gx + 0.15 + 0.7 * roll()) * STEP;
			const hy = y + (gy + 0.15 + 0.7 * roll()) * STEP;
			const out = Math.hypot(hx - x, hy - y);
			const edge = R * (0.94 + 0.1 * fbm(hx / 14, hy / 14, 78, 2));
			if (out < 5.2 || out > edge) continue;
			if (roll() > 0.92 - 0.34 * (out / R) ** 3) continue;
			const near = off(hx, hy);
			if (near < 0.72) continue;
			if (houses.some((o) => Math.hypot(o.x - hx, o.y - hy) < o.size * 1.06 + 0.5)) continue;
			if (open(hx, hy) < 1.3 || wet(hx, hy)) continue;
			const tone = 0.86 + 0.28 * roll();
			const [r, g, b] = shade(pick(roll, SLATE), tone);
			if (roll() < 0.2) {
				const radius = 0.3 + 0.16 * roll();
				works.blocks.push({ x: hx, y: hy, hl: radius, hw: radius, c: 1, s: 0, tall: 0.5 + 0.6 * roll(), r, g, b, round: true, flat: false });
				continue;
			}
			const turn = near < 2.3 ? along(hx, hy) : hashTurn(Math.floor(hx / 6), Math.floor(hy / 6));
			works.blocks.push({ x: hx, y: hy, hl: 0.4 + 0.34 * roll(), hw: 0.27 + 0.13 * roll(), c: Math.cos(turn), s: Math.sin(turn), tall: 0.3 + 0.3 * roll(), r, g, b, round: false, flat: roll() < 0.25 });
		}
	}

	// Lamps along the avenues.
	for (let k = 0; k < 150; k++) {
		const turn = roll() * Math.PI * 2;
		const out = 6 + (R - 6) * Math.sqrt(roll());
		const lx = x + Math.cos(turn) * out;
		const ly = y + Math.sin(turn) * out;
		if (off(lx, ly) > 0.6 || open(lx, ly) < 1) continue;
		works.lights.push({ x: lx, y: ly, reach: 2.4, r: 204, g: 184, b: 255, power: 0.3 });
	}
	works.seats.push({ x, y, radius: R, fields: R * 0.5, r: 104, g: 98, b: 124 });
}

// ------------------------------------------------------ the Castle of Thorns

const IRON: RGB = [72, 70, 78];
const WORKS: RGB[] = [
	[104, 98, 96],
	[88, 84, 86],
	[120, 104, 90],
	[76, 74, 80],
	[132, 94, 70],
	[96, 92, 100]
];
const FORGE: RGB = [255, 148, 56];

/** Where along a-b the stretch c-d crosses it, 0..1, or -1 if it does not. */
function crossing(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
	const rx = bx - ax;
	const ry = by - ay;
	const sx = dx - cx;
	const sy = dy - cy;
	const den = rx * sy - ry * sx;
	if (Math.abs(den) < 1e-9) return -1;
	const t = ((cx - ax) * sy - (cy - ay) * sx) / den;
	const u = ((cx - ax) * ry - (cy - ay) * rx) / den;
	return t > 0.04 && t < 0.96 && u >= 0 && u <= 1 ? t : -1;
}

/** A wall from corner to corner, a tower on each, and a gate wherever a passage's road comes through. */
function wall(works: Works, corners: XY[], spokes: Spoke[], thick: number, tall: number, tower: number, stone: RGB) {
	for (let k = 0; k < corners.length; k++) {
		const [ax, ay] = corners[k];
		const [bx, by] = corners[(k + 1) % corners.length];
		const len = Math.hypot(bx - ax, by - ay);
		const c = (bx - ax) / len;
		const s = (by - ay) / len;
		const gates: number[] = [];
		for (const spoke of spokes) {
			for (let j = 0; j + 3 < spoke.length; j += 2) {
				const t = crossing(ax, ay, bx, by, spoke[j], spoke[j + 1], spoke[j + 2], spoke[j + 3]);
				if (t >= 0) gates.push(t * len);
			}
		}
		gates.sort((p, q) => p - q);
		let from = 0;
		const piece = (to: number) => {
			if (to - from < 0.4) return;
			const m = (from + to) / 2;
			works.blocks.push({ x: ax + c * m, y: ay + s * m, hl: (to - from) / 2, hw: thick, c, s, tall, r: stone[0], g: stone[1], b: stone[2], round: false, flat: true });
		};
		for (const gate of gates) {
			piece(gate - 0.9);
			for (const side of [-1.25, 1.25]) {
				works.blocks.push({ x: ax + c * (gate + side), y: ay + s * (gate + side), hl: tower * 0.7, hw: tower * 0.8, c, s, tall: tall + 0.5, r: stone[0] * 0.86, g: stone[1] * 0.86, b: stone[2] * 0.86, round: false, flat: true });
			}
			from = gate + 0.9;
		}
		piece(len);
		works.blocks.push({ x: ax, y: ay, hl: tower, hw: tower, c, s, tall: tall + 0.7, r: stone[0] * 0.82, g: stone[1] * 0.82, b: stone[2] * 0.82, round: false, flat: true });
		works.lights.push({ x: ax, y: ay, reach: 3.2, r: FORGE[0], g: FORGE[1], b: FORGE[2], power: 0.3 });
	}
}

/**
 * The fortress of the Ironthew. Every approach is sown with iron stakes,
 * with lanes left through them that are watched from within; then a wall,
 * and the workshops and sleeping halls in ranks behind it, each a barricade
 * in its turn; then a second wall round the forges and the Forge-Warden's keep.
 */
export function fortress(works: Works, site: Site & { cavern: number }) {
	const { x, y, radius: R, cavern, open, wet, spokes } = site;
	const roll = works.roll;
	const turn = roll() * Math.PI;
	const { at, box, drum, light } = frame(works, x, y, turn);
	const { street, off } = streets(works, [128, 122, 120]);
	for (const spoke of spokes) street(spoke, 0.34, 0.7);

	const outer: XY[] = [];
	for (let k = 0; k < 8; k++) outer.push(at(Math.cos(((k + 0.5) / 8) * Math.PI * 2) * R, Math.sin(((k + 0.5) / 8) * Math.PI * 2) * R));
	wall(works, outer, spokes, 0.5, 1.3, 1.05, IRON);
	const inner: XY[] = [];
	const half = R * 0.46;
	for (const [lx, ly] of [
		[-1, -1],
		[1, -1],
		[1, 1],
		[-1, 1]
	]) {
		inner.push(at(lx * half, ly * half));
	}
	wall(works, inner, spokes, 0.42, 1.6, 0.85, shade(IRON, 0.92));

	// The keep.
	const stone = shade(IRON, 0.85);
	const k = R * 0.15;
	box(0, 0, k, k, 2.2, stone, true);
	box(0, 0, k * 0.78, k * 0.78, 2.5, shade(stone, 1.15), true);
	box(0, -k * 0.2, k * 0.42, k * 0.42, 3.4, shade(stone, 0.95), true);
	box(0, -k * 0.2, k * 0.26, k * 0.26, 3.8, [150, 96, 66]);
	for (const [lx, ly] of [
		[-1, -1],
		[1, -1],
		[1, 1],
		[-1, 1]
	]) {
		box(lx * k, ly * k, k * 0.3, k * 0.3, 2.9, shade(stone, 0.9), true);
	}
	light(0, 0, 7, FORGE, 0.45);

	// The forges, inside the second wall.
	for (let j = 0; j < 8; j++) {
		const a = (j / 8) * Math.PI * 2 + 0.4;
		const out = half * 0.72;
		const lx = Math.cos(a) * out;
		const ly = Math.sin(a) * out;
		if (Math.max(Math.abs(lx), Math.abs(ly)) > half - 1.5) continue;
		box(lx, ly, 1.15, 0.72, 0.8, [62, 56, 58], true, j % 2 === 0);
		drum(lx + 0.5, ly + 0.2, 0.26, 2.1, [48, 44, 46], true);
		light(lx, ly, 5.5, FORGE, 0.75);
	}

	// The ranks between the walls: workshops that are barricades, sleeping halls that are stores.
	const inside = R * Math.cos(Math.PI / 8) - 1.6;
	for (let ly = -R; ly <= R; ly += 1.36) {
		for (let lx = -R; lx <= R; lx += 2.05) {
			if (Math.hypot(lx, ly) > inside) continue;
			if (Math.max(Math.abs(lx), Math.abs(ly)) < half + 1.5) continue;
			const [bx, by] = at(lx, ly);
			if (off(bx, by) < 1 || open(bx, by) < 1 || wet(bx, by)) continue;
			if (roll() < 0.06) continue;
			const tone = 0.88 + 0.24 * roll();
			box(lx, ly, 0.82, 0.46, 0.45 + 0.4 * roll(), shade(pick(roll, WORKS), tone), roll() < 0.6);
		}
	}

	// The thorns: a belt of iron stakes round the wall, and more across every approach,
	// rank behind rank, with a narrow lane left through them.
	const STEP = 1.05;
	const span = Math.ceil(cavern / STEP);
	for (let gy = -span; gy <= span; gy++) {
		for (let gx = -span; gx <= span; gx++) {
			// Ranks, each a half step along from the last, so that nothing walks straight through.
			const sx = x + (gx + (gy & 1 ? 0.5 : 0) + 0.16 * (roll() - 0.5)) * STEP;
			const sy = y + (gy + 0.16 * (roll() - 0.5)) * STEP;
			const out = Math.hypot(sx - x, sy - y);
			if (out < R + 1.6 || out > cavern) continue;
			const lane = off(sx, sy);
			const belt = out < R + 6.5 || (out > cavern * 0.8 && lane < 14);
			if (!belt && lane > 7.5) continue;
			if (lane < 1.15 || open(sx, sy) < 0.7 || wet(sx, sy) || roll() < 0.06) continue;
			works.blocks.push({ x: sx, y: sy, hl: 0.15, hw: 0.15, c: 1, s: 0, tall: 0.7, r: 40, g: 38, b: 46, round: true, flat: true });
		}
	}
	// No fields: what the Castle eats it has to go out and take.
	works.seats.push({ x, y, radius: R * 1.02, fields: 0, r: 90, g: 88, b: 92 });
}

// ------------------------------------------------------------------ Oru-Tal

const SURFACE: RGB[] = [
	[178, 94, 62],
	[164, 84, 58],
	[190, 110, 72],
	[150, 120, 86]
];
const AWNINGS: RGB[] = [
	[196, 62, 52],
	[228, 196, 92],
	[72, 112, 172],
	[236, 232, 220],
	[96, 150, 92],
	[214, 132, 60],
	[150, 96, 190]
];

/**
 * The market on the border: nobody's city, so it has no wall and no plan.
 * Three kinds of builders have each put up their own sort of roof, in
 * quarters that run into each other, round the one square where they trade.
 */
export function market(works: Works, site: Site) {
	const { x, y, radius: R, open, wet, spokes } = site;
	const roll = works.roll;
	const { street, off, along } = streets(works, [150, 138, 122]);
	for (const spoke of spokes) street(spoke, 0.3, 0.75);
	const mid = frame(works, x, y, roll() * Math.PI);
	mid.drum(0, 0, 3.3, 0, [140, 130, 118], true);
	for (const ring of [1.2, 2.2]) {
		for (let k = 0, n = Math.round(ring * 7); k < n; k++) {
			if (roll() < 0.15) continue;
			const a = (k / n) * Math.PI * 2 + ring;
			const frameOf = frame(works, x + Math.cos(a) * ring, y + Math.sin(a) * ring, a + Math.PI / 2);
			frameOf.box(0, 0, 0.3, 0.2, 0.14, pick(roll, AWNINGS), true);
		}
	}
	mid.drum(0, 0, 0.36, 0.12, [120, 116, 112], true);
	mid.light(0, 0, 9, [255, 196, 120], 0.8);

	// The exiles who sell the peace keep a house of the old kind, on the square.
	const guard = roll() * Math.PI * 2;
	const gx0 = x + Math.cos(guard) * 6.4;
	const gy0 = y + Math.sin(guard) * 6.4;
	compound(works, gx0, gy0, 2.6, guard + Math.PI / 2, HOUSE[0]);

	const quarter = roll() * Math.PI * 2;
	const STEP = 1.45;
	const span = Math.ceil(R / STEP);
	for (let gy = -span; gy <= span; gy++) {
		for (let gx = -span; gx <= span; gx++) {
			const hx = x + (gx + 0.15 + 0.7 * roll()) * STEP;
			const hy = y + (gy + 0.15 + 0.7 * roll()) * STEP;
			const out = Math.hypot(hx - x, hy - y);
			if (out < 4.1 || out > R * (0.92 + 0.14 * fbm(hx / 9, hy / 9, 79, 2))) continue;
			if (roll() > 0.9 - 0.3 * (out / R) ** 2) continue;
			const near = off(hx, hy);
			if (near < 0.66 || Math.hypot(hx - gx0, hy - gy0) < 3.4) continue;
			if (open(hx, hy) < 1.2 || wet(hx, hy)) continue;
			// Whose quarter: but a third of every quarter is somebody else's.
			let whose = Math.floor((((Math.atan2(hy - y, hx - x) - quarter) / (Math.PI * 2) + 2) % 1) * 3);
			if (roll() < 0.32) whose = Math.floor(roll() * 3);
			const tone = 0.86 + 0.28 * roll();
			const [r, g, b] = shade(pick(roll, whose === 0 ? SLATE : whose === 1 ? WORKS : SURFACE), tone);
			const turn = near < 2.2 ? along(hx, hy) : hashTurn(Math.floor(hx / 5), Math.floor(hy / 5));
			const round = whose === 0 && roll() < 0.3;
			const hl = round ? 0.32 + 0.14 * roll() : 0.42 + 0.34 * roll();
			works.blocks.push({ x: hx, y: hy, hl, hw: round ? hl : 0.28 + 0.13 * roll(), c: Math.cos(turn), s: Math.sin(turn), tall: 0.3 + 0.35 * roll(), r, g, b, round, flat: whose === 1 && roll() < 0.6 });
			if (roll() < 0.05) works.lights.push({ x: hx, y: hy, reach: 2.6, r: 255, g: 190 - 60 * (whose === 0 ? 1 : 0), b: 110 + 140 * (whose === 0 ? 1 : 0), power: 0.36 });
		}
	}
	works.seats.push({ x, y, radius: R, fields: R * 0.5, r: 122, g: 112, b: 98 });
}

// ----------------------------------------------------- the fort under Kasnen

/** House Dra'keth's fort in the lower galleries: a wall across the way the surface comes down, and the house behind it. */
export function hold(works: Works, site: { x: number; y: number; toward: XY; open: Site['open']; wet: Site['wet'] }) {
	const { x, y, open, wet } = site;
	const roll = works.roll;
	const facing = Math.atan2(site.toward[1] - y, site.toward[0] - x);
	const { at, box, drum, light } = frame(works, x, y, facing);
	const stone = shade(OBSIDIAN, 0.95);
	// The wall, bowed out toward the enemy, with a gate in the middle of it.
	for (let k = -4; k <= 4; k++) {
		if (k === 0) continue;
		const a = k * 0.2;
		const [wx, wy] = at(Math.cos(a) * 10.5, Math.sin(a) * 10.5);
		if (open(wx, wy) < 0.2) continue;
		works.blocks.push({ x: wx, y: wy, hl: 1.12, hw: 0.4, c: Math.cos(facing + a + Math.PI / 2), s: Math.sin(facing + a + Math.PI / 2), tall: 1.3, r: stone[0], g: stone[1], b: stone[2], round: false, flat: true });
	}
	for (const a of [-0.9, -0.1, 0.1, 0.9]) drum(Math.cos(a) * 10.5, Math.sin(a) * 10.5, 0.62, 2, shade(stone, 1.2));
	compound(works, ...at(-1.5, 0), 4.2, facing, HOUSE[5]);
	compound(works, ...at(2.5, -6), 2.3, facing + 0.4, HOUSE[5]);
	compound(works, ...at(2.5, 6), 2.3, facing - 0.4, HOUSE[5]);
	for (let k = 0; k < 70; k++) {
		const lx = -9 + 14 * roll();
		const ly = -10 + 20 * roll();
		const [bx, by] = at(lx, ly);
		if (Math.hypot(lx + 1.5, ly) < 5.6 || Math.hypot(lx - 2.5, Math.abs(ly) - 6) < 3.3 || Math.hypot(lx, ly) > 9.4) continue;
		if (open(bx, by) < 1.2 || wet(bx, by)) continue;
		const [r, g, b] = shade(pick(roll, SLATE), 0.86 + 0.28 * roll());
		box(lx, ly, 0.5 + 0.3 * roll(), 0.3, 0.4, [r, g, b], false, roll() < 0.5);
	}
	light(8, 0, 6, HOUSE[5], 0.5);
	works.seats.push({ x, y, radius: 10.5, fields: 0, r: 92, g: 86, b: 104 });
}

/**
 * The Carriers' Way, from the foot of the great entrance to the fort's
 * gate: a paved road across the worked-out stretch, with walled halts a
 * few hours apart and a bridge where a gallery lies flooded. Off it, the
 * gallery of the Lost Muster, closed by its rockfall, running on behind.
 * Gives back the last bend before the fort, which is what the fort faces.
 */
export function gallery(
	works: Works,
	cut: (ax: number, ay: number, bx: number, by: number, half: number, flooded?: boolean, keep?: boolean) => void,
	where: { landing: XY; fort: XY; fall: XY; pillar: XY }
): XY {
	const roll = works.roll;
	const [lx, ly] = where.landing;
	const [fx, fy] = where.fort;
	const len = Math.hypot(fx - lx, fy - ly);
	const dx = (fx - lx) / len;
	const dy = (fy - ly) / len;
	const bends: XY[] = [
		[lx, ly],
		[lx + dx * len * 0.33 - dy * 13, ly + dy * len * 0.33 + dx * 13],
		[lx + dx * len * 0.68 + dy * 10, ly + dy * len * 0.68 - dx * 10],
		[fx, fy]
	];
	const pts: number[] = [];
	const halts: [number, number, number][] = [];
	let walked = 0;
	for (let k = 0; k < bends.length - 1; k++) {
		const [ax, ay] = bends[k];
		const [bx, by] = bends[k + 1];
		cut(ax, ay, bx, by, 2.7, false, true);
		const stretch = Math.hypot(bx - ax, by - ay);
		for (let d = 0; d < stretch; d += 3) {
			pts.push(ax + ((bx - ax) * d) / stretch, ay + ((by - ay) * d) / stretch);
			walked += 3;
			if (walked > 16 && d > 6 && d < stretch - 9) {
				halts.push([ax + ((bx - ax) * d) / stretch, ay + ((by - ay) * d) / stretch, Math.atan2(by - ay, bx - ax)]);
				walked = 0;
			}
		}
	}
	pts.push(fx, fy);
	works.ways.push({ points: new Float32Array(pts), half: 0.46, r: 176, g: 170, b: 156, solid: 0.95 });
	halts.forEach(([hx, hy, turn], k) => {
		const side = k % 2 ? 1 : -1;
		const halt = frame(works, hx - Math.sin(turn) * 1.75 * side, hy + Math.cos(turn) * 1.75 * side, turn);
		halt.yard(0, 0, 1.15, 0.85, [124, 118, 112], true);
		halt.box(-0.25, 0, 0.58, 0.42, 0.5, [128, 110, 88]);
		// The cairn where the General of the Host was killed.
		if (k === 2) halt.drum(0.75, 0, 0.26, 0.4, [206, 202, 192], true);
	});

	// A flooded gallery across the way, which the host bridged.
	const [mx, my] = [(bends[1][0] + bends[2][0]) / 2, (bends[1][1] + bends[2][1]) / 2];
	const along = Math.atan2(bends[2][1] - bends[1][1], bends[2][0] - bends[1][0]) + Math.PI / 2 + 0.25;
	cut(mx - Math.cos(along) * 24, my - Math.sin(along) * 24, mx + Math.cos(along) * 20, my + Math.sin(along) * 20, 1.5, true, true);

	// The gallery of the Lost Muster, and the fall that closes it.
	const [gx, gy] = where.fall;
	const [bx, by] = bends[1];
	const run = Math.hypot(gx - bx, gy - by);
	const ux = (gx - bx) / run;
	const uy = (gy - by) / run;
	cut(bx, by, gx - ux * 1.5, gy - uy * 1.5, 2, false, true);
	for (let k = 0; k < 9; k++) {
		const radius = 0.3 + 0.35 * roll();
		works.blocks.push({ x: gx - ux * (1.5 + 2.2 * roll()) + (roll() - 0.5) * 3, y: gy - uy * (1.5 + 2.2 * roll()) + (roll() - 0.5) * 3, hl: radius, hw: radius, c: 1, s: 0, tall: 0.35, r: 104, g: 100, b: 102, round: true, flat: false });
	}
	const [px, py] = where.pillar;
	const far: XY = [gx + ux * 42, gy + uy * 42];
	const toPillar = Math.hypot(px - far[0], py - far[1]);
	cut(gx + ux * 3.6, gy + uy * 3.6, far[0], far[1], 2.2, false, true);
	cut(far[0], far[1], far[0] + ((px - far[0]) / toPillar) * 46, far[1] + ((py - far[1]) / toPillar) * 46, 2.3, false, true);
	return bends[2];
}
