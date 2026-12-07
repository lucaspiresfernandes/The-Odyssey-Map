/**
 * The town's wall, for a close-up: a curtain of stone round everything that stands close enough together to be
 * walled, a tower at each turn of it and along each long stretch, and a gate wherever a street goes through.
 *
 * Its line is not drawn by hand. The ground the walled quarters stand on is taken, its bays and hollows closed
 * over as a mason would close them, and the edge of what is left is the wall: straightened, since a wall is
 * built in straight stretches from tower to tower.
 */
import { distanceTo } from './fields.ts';
import { dice } from './closedraw.ts';
import { shoreAt, type Ground } from './closeground.ts';
import { SEED } from './closeland.ts';
import { roof, round, stroke, type RGB, type Thing } from './closethings.ts';
import type { Rect } from './closetown.ts';

export interface Gate {
	x: number;
	y: number;
	/** The way the wall runs through it. */
	c: number;
	s: number;
	/** Half the width of the street it lets through. */
	half: number;
	name: string;
}

export interface Wall {
	/** Its line, closed: x, y a corner. */
	loop: number[];
	/** How many feet inside the wall a spot is: nothing or less outside it. */
	deep: (x: number, y: number) => number;
	/** The ground it stands on, which nothing else is built on. */
	rects: Rect[];
	gates: Gate[];
	things: Thing[];
}

/** A street as the wall needs to know it: its line, its half-width, and what it is called. */
export interface Through {
	name: string;
	pts: number[];
	half: number;
}

const STONE: RGB = [186, 180, 164];
const WALK: RGB = [206, 200, 184];
/** How far the bays of the town are closed over, and how far out from the last house the wall stands: feet. */
const GROW = 330;
const OUT = 86;
/** Half its thickness, and how high it stands. */
const HALF = 8;
const TALL = 28;

/** The biggest piece of a mask that hangs together, with its holes filled. */
function whole(mask: Uint8Array, w: number, h: number): Uint8Array {
	const label = new Int32Array(w * h);
	const queue = new Int32Array(w * h);
	let best = 0;
	let most = 0;
	let next = 0;
	for (let start = 0; start < w * h; start++) {
		if (!mask[start] || label[start]) continue;
		next++;
		let head = 0;
		let tail = 0;
		queue[tail++] = start;
		label[start] = next;
		while (head < tail) {
			const at = queue[head++];
			const x = at % w;
			for (const to of [at - w, at + w, x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1]) {
				if (to < 0 || to >= w * h || !mask[to] || label[to]) continue;
				label[to] = next;
				queue[tail++] = to;
			}
		}
		if (tail > most) [most, best] = [tail, next];
	}
	// What the outside can be reached from is outside: everything else is the town, holes and all.
	const outside = new Uint8Array(w * h);
	let head = 0;
	let tail = 0;
	const seed = (at: number) => {
		if (label[at] === best || outside[at]) return;
		outside[at] = 1;
		queue[tail++] = at;
	};
	for (let x = 0; x < w; x++) {
		seed(x);
		seed((h - 1) * w + x);
	}
	for (let y = 0; y < h; y++) {
		seed(y * w);
		seed(y * w + w - 1);
	}
	while (head < tail) {
		const at = queue[head++];
		const x = at % w;
		for (const to of [at - w, at + w, x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1]) if (to >= 0 && to < w * h) seed(to);
	}
	const out = new Uint8Array(w * h);
	if (best) for (let i = 0; i < w * h; i++) out[i] = outside[i] ? 0 : 1;
	return out;
}

/** The edge of a mask in one piece, walked with the mask on the right hand: the corners of its cells, x, y. */
function edge(mask: Uint8Array, w: number, h: number): number[] {
	const has = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
	let sx = -1;
	let sy = -1;
	for (let y = 0; y < h && sx < 0; y++) for (let x = 0; x < w && sx < 0; x++) if (has(x, y)) [sx, sy] = [x, y];
	if (sx < 0) return [];
	// East, south, west, north: at a corner, the cell ahead on the right and the cell ahead on the left.
	const DIR = [
		[1, 0, 0, 0, 0, -1],
		[0, 1, -1, 0, 0, 0],
		[-1, 0, -1, -1, -1, 0],
		[0, -1, 0, -1, -1, -1]
	];
	const out: number[] = [];
	let x = sx;
	let y = sy;
	let d = 0;
	for (let guard = 0; guard < w * h * 4; guard++) {
		const [dx, dy, ax, ay, bx, by] = DIR[d];
		x += dx;
		y += dy;
		const right = has(x + ax, y + ay);
		const left = has(x + bx, y + by);
		let turn = d;
		if (left) turn = (d + 3) % 4;
		else if (!right) turn = (d + 1) % 4;
		if (turn !== d) out.push(x, y);
		d = turn;
		if (x === sx && y === sy && d === 0) break;
	}
	return out;
}

/** A line with fewer corners, none of them more than `slack` from where the line ran. */
function straighten(pts: number[], slack: number): number[] {
	const n = pts.length / 2;
	if (n < 4) return pts;
	const keep = new Uint8Array(n);
	const cut = (from: number, to: number) => {
		const stack = [[from, to]];
		while (stack.length) {
			const [a, b] = stack.pop()!;
			const ax = pts[a * 2];
			const ay = pts[a * 2 + 1];
			const dx = pts[(b % n) * 2] - ax;
			const dy = pts[(b % n) * 2 + 1] - ay;
			const len = Math.hypot(dx, dy) || 1e-6;
			let far = 0;
			let at = -1;
			for (let k = a + 1; k < b; k++) {
				const off = Math.abs((pts[(k % n) * 2] - ax) * dy - (pts[(k % n) * 2 + 1] - ay) * dx) / len;
				if (off > far) [far, at] = [off, k];
			}
			if (far > slack && at >= 0) {
				keep[at % n] = 1;
				stack.push([a, at], [at, b]);
			}
		}
	};
	// A closed line is cut at two corners far apart, and each half straightened.
	let other = 0;
	let most = 0;
	for (let k = 1; k < n; k++) {
		const far = Math.hypot(pts[k * 2] - pts[0], pts[k * 2 + 1] - pts[1]);
		if (far > most) [most, other] = [far, k];
	}
	keep[0] = 1;
	keep[other] = 1;
	cut(0, other);
	cut(other, n);
	const out: number[] = [];
	for (let k = 0; k < n; k++) if (keep[k]) out.push(pts[k * 2], pts[k * 2 + 1]);
	return out;
}

/**
 * Lays the wall round the cells of `town` (on a grid of `cell` feet) that are set.
 * `places` are kept wholly inside it or wholly outside, whichever their middle is; `streets` get gates.
 */
export function layWall(g: Ground, cell: number, w: number, h: number, town: Uint8Array, places: Rect[], streets: Through[], log: (line: string) => void): Wall | undefined {
	// The town, swollen until its bays close, then drawn back to a little outside its last houses.
	const near = distanceTo(town, w, h);
	const open = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) open[i] = near[i] * cell <= GROW ? 0 : 1;
	const back = distanceTo(open, w, h);
	let mask: Uint8Array = new Uint8Array(w * h);
	for (let j = 0; j < h; j++) {
		for (let i = 0; i < w; i++) {
			const at = j * w + i;
			const x = (i + 0.5) * cell;
			const y = (j + 0.5) * cell;
			if (back[at] * cell > GROW - OUT && x > 40 && y > 40 && x < g.wide - 40 && y < g.tall - 40 && shoreAt(g, x, y) > 120) mask[at] = 1;
		}
	}
	// A wall does not run through a house. What stands at its line is taken in or left out whole.
	for (const p of places) {
		const inside = mask[Math.floor(p.y / cell) * w + Math.floor(p.x / cell)] === 1;
		const reach = Math.hypot(p.hl, p.hw) + 70;
		for (let j = Math.max(0, Math.floor((p.y - reach) / cell)); j <= Math.min(h - 1, Math.floor((p.y + reach) / cell)); j++) {
			for (let i = Math.max(0, Math.floor((p.x - reach) / cell)); i <= Math.min(w - 1, Math.floor((p.x + reach) / cell)); i++) {
				const dx = (i + 0.5) * cell - p.x;
				const dy = (j + 0.5) * cell - p.y;
				if (Math.abs(dx * p.c + dy * p.s) > p.hl + 64 || Math.abs(-dx * p.s + dy * p.c) > p.hw + 64) continue;
				if (!inside) mask[j * w + i] = 0;
				else if (shoreAt(g, (i + 0.5) * cell, (j + 0.5) * cell) > 60) mask[j * w + i] = 1;
			}
		}
	}
	// No necks and no spurs: nothing narrower than a wall could sensibly go round.
	const THIN = 9;
	const not = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) not[i] = mask[i] ? 0 : 1;
	const inFar = distanceTo(not, w, h);
	const core = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) core[i] = inFar[i] > THIN ? 1 : 0;
	const coreFar = distanceTo(core, w, h);
	for (let i = 0; i < w * h; i++) mask[i] = mask[i] && coreFar[i] <= THIN + 0.5 ? 1 : 0;
	mask = whole(mask, w, h);

	const raw = edge(mask, w, h);
	if (raw.length < 8) return undefined;
	const loop = straighten(
		raw.map((v) => v * cell),
		58
	);
	const n = loop.length / 2;

	for (let i = 0; i < w * h; i++) not[i] = mask[i] ? 0 : 1;
	const depth = distanceTo(not, w, h);
	const deep = (x: number, y: number) => {
		const i = Math.floor(x / cell);
		const j = Math.floor(y / cell);
		return i < 0 || j < 0 || i >= w || j >= h ? 0 : depth[j * w + i] * cell;
	};

	const things: Thing[] = [];
	const rects: Rect[] = [];
	const roll = dice(SEED + 811);
	let length = 0;
	const towers: [number, number][] = [];
	for (let k = 0; k < n; k++) {
		const ax = loop[k * 2];
		const ay = loop[k * 2 + 1];
		const bx = loop[((k + 1) % n) * 2];
		const by = loop[((k + 1) % n) * 2 + 1];
		const len = Math.hypot(bx - ax, by - ay);
		if (len < 1) continue;
		length += len;
		rects.push({ x: (ax + bx) / 2, y: (ay + by) / 2, hl: len / 2 + 6, hw: HALF + 11, c: (bx - ax) / len, s: (by - ay) / len });
		// A tower at each turn, and along a long stretch one every bowshot.
		const parts = Math.max(1, Math.round(len / 290));
		for (let m = 0; m < parts; m++) towers.push([ax + ((bx - ax) * m) / parts, ay + ((by - ay) * m) / parts]);
	}

	// Gates: where a street goes from inside to outside, at the nearest spot of the wall.
	const gates: Gate[] = [];
	for (const street of streets) {
		const p = street.pts;
		for (let k = 0; k + 3 < p.length; k += 2) {
			if (deep(p[k], p[k + 1]) > 0 === deep(p[k + 2], p[k + 3]) > 0) continue;
			const mx = (p[k] + p[k + 2]) / 2;
			const my = (p[k + 1] + p[k + 3]) / 2;
			let best = Infinity;
			let gate: Gate | undefined;
			for (let m = 0; m < n; m++) {
				const ax = loop[m * 2];
				const ay = loop[m * 2 + 1];
				const dx = loop[((m + 1) % n) * 2] - ax;
				const dy = loop[((m + 1) % n) * 2 + 1] - ay;
				const len = Math.hypot(dx, dy) || 1e-6;
				// Not hard against a turn of the wall, where a tower stands.
				const t = Math.min(Math.max(((mx - ax) * dx + (my - ay) * dy) / (len * len), Math.min(0.5, 40 / len)), Math.max(0.5, 1 - 40 / len));
				const far = Math.hypot(mx - ax - dx * t, my - ay - dy * t);
				if (far < best) [best, gate] = [far, { x: ax + dx * t, y: ay + dy * t, c: dx / len, s: dy / len, half: street.half, name: street.name }];
			}
			if (!gate || best > 140) continue;
			const twin = gates.findIndex((other) => Math.hypot(other.x - gate.x, other.y - gate.y) < 420);
			if (twin < 0) gates.push(gate);
			else if (gates[twin].half < gate.half) gates[twin] = gate;
		}
	}

	// The curtain: a ditch before it, the wall, and the walk along its head.
	const ring = [...loop, loop[0], loop[1]];
	things.push(stroke(ring, HALF + 24, [150, 140, 104], 'earth', { z: 4, a: 0.5, seed: 4 }));
	things.push(stroke(ring, HALF + 9, [96, 92, 74], 'earth', { z: 4.1, a: 0.5, seed: 5 }));
	things.push(stroke(ring, HALF, STONE, 'rampart', { z: 32, tall: TALL, seed: 6 }));
	for (const [x, y] of towers) {
		if (gates.some((gate) => Math.hypot(gate.x - x, gate.y - y) < 60)) continue;
		const r = 14 + 4 * roll();
		const up = TALL + 9 + 6 * roll();
		if (roll() < 0.3) {
			// A square one, older than the rest.
			const turn = roll() * Math.PI;
			things.push(roof(x, y, r, r, Math.cos(turn), Math.sin(turn), up, STONE, { form: 'flat', cloth: 'stone', z: 34, seed: towers.length }));
		} else {
			things.push(round(x, y, r, up, 'flat', [170, 164, 148], 34));
			things.push(round(x, y, r - 3, up + 1, 'flat', WALK, 35));
			// Some keep a roof on.
			if (roll() < 0.35) things.push(round(x, y, r - 1.2, up + 2, 'cone', roll() < 0.5 ? [112, 112, 122] : [164, 92, 64], 36));
		}
		rects.push({ x, y, hl: r + 4, hw: r + 4, c: 1, s: 0 });
	}
	for (const gate of gates) {
		// Which way is out.
		const out = deep(gate.x - gate.s * 30, gate.y + gate.c * 30) > 0 ? -1 : 1;
		const nx = -gate.s * out;
		const ny = gate.c * out;
		const big = gate.half >= 7;
		const span = gate.half + (big ? 11 : 6);
		const thick = big ? 16 : 11;
		const up = TALL + (big ? 16 : 7);
		things.push(roof(gate.x, gate.y, span, thick, gate.c, gate.s, up, [176, 170, 156], { form: 'flat', cloth: 'stone', z: 36, seed: gates.length }));
		if (big) {
			// A drum each side of the way through, standing out before the wall.
			for (const side of [-1, 1]) {
				const x = gate.x + gate.c * (span + 8) * side + nx * 9;
				const y = gate.y + gate.s * (span + 8) * side + ny * 9;
				things.push(round(x, y, 14, up + 4, 'flat', [170, 164, 148], 37));
				things.push(round(x, y, 12.4, up + 6, 'cone', [108, 110, 122], 38));
			}
			// And the way out over the ditch.
			things.push(stroke([gate.x + nx * thick, gate.y + ny * thick, gate.x + nx * (thick + 22), gate.y + ny * (thick + 22)], gate.half + 2.5, [150, 146, 136], 'wall', { z: 14, tall: 3, seed: 9 }));
		}
		rects.push({ x: gate.x, y: gate.y, hl: span + 18, hw: thick + 10, c: gate.c, s: gate.s });
	}
	log(`the wall: ${Math.round(length)} feet of it, ${towers.length} towers and ${gates.length} gates (${gates.map((gate) => gate.name).join(', ')})`);
	return { loop, deep, rects, gates, things };
}
