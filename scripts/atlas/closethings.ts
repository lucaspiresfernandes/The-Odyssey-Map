// What a close-up is made of, besides its ground: roofs, round things
// (trees, domes, towers, heaps), patches of ground laid out for something,
// and strokes (streets, walls, fences, jetties). The files that build a
// place make lists of these, and this one draws them, lowest first.

import { noise } from './fields.ts';
import { box, disc, LX, LY, path, poly, raise, shadeBy, tint, type Sheet } from './closedraw.ts';

export type RGB = [number, number, number];

export interface Roof {
	kind: 'roof';
	z: number;
	x: number;
	y: number;
	/** Half its length and half its depth, and the way its length (and its ridge) runs. */
	hl: number;
	hw: number;
	c: number;
	s: number;
	/** Feet to the eaves, and how far the ridge stands above them. */
	tall: number;
	rise: number;
	/**
	 * gable: a ridge down the middle. hip: sloped at the ends too. flat: with a parapet.
	 * lean: one slope, falling away from its high side. saw: rows of north lights, as over a works.
	 * spire: four slopes to a point. deck: flat boards, no parapet. awning: cloth.
	 */
	form: 'gable' | 'hip' | 'flat' | 'lean' | 'saw' | 'spire' | 'deck' | 'awning';
	/** What it is covered in. */
	cloth: 'tile' | 'slate' | 'thatch' | 'plank' | 'iron' | 'stone' | 'lead' | 'cloth';
	tone: RGB;
	/** How many chimneys stand on it. */
	stacks?: number;
	seed: number;
}

export interface Round {
	kind: 'round';
	z: number;
	x: number;
	y: number;
	r: number;
	tall: number;
	/** tree: a ragged crown. bush: a small one. dome and cone: roofs. flat: a lid, a tank, a well. heap: a pile of something. stack: a chimney of a works. */
	form: 'tree' | 'bush' | 'dome' | 'cone' | 'flat' | 'heap' | 'stack';
	tone: RGB;
	seed: number;
}

export interface Patch {
	kind: 'patch';
	z: number;
	/** Its corners in order, x, y: a shape with no hollows. */
	pts: number[];
	tone: RGB;
	/** How much of the ground under it shows through: 1 hides it. */
	a: number;
	/** plain, or: beds (a garden in rows), cobble, flags, water, grass, planks, cinder, salt. */
	look: 'plain' | 'beds' | 'cobble' | 'flags' | 'water' | 'grass' | 'planks' | 'cinder' | 'salt';
	/** Something round its edge: a wall, a kerb, a bank. */
	rim?: { tone: RGB; wide: number; tall: number };
	/** How high it stands, if it does: a quay above the water. */
	tall?: number;
	seed: number;
}

export interface Stroke {
	kind: 'stroke';
	z: number;
	/** x, y a point. */
	pts: number[];
	half: number;
	tone: RGB;
	a?: number;
	tall?: number;
	/**
	 * plain, or: earth and setts (streets), ruts (a cart track, grass down its middle), wall, fence,
	 * hedge, planks (a jetty, with its piles), rubble (a breakwater's skirt), dash (a thing in pieces: posts, stakes),
	 * rampart (a town's wall from above: the walk along its head between two toothed parapets).
	 */
	look?: 'plain' | 'earth' | 'setts' | 'ruts' | 'wall' | 'fence' | 'hedge' | 'planks' | 'rubble' | 'dash' | 'rampart';
	seed: number;
}

export type Thing = Roof | Round | Patch | Stroke;

const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

/** A box of a roof: the handful of numbers every roof needs, with the rest to follow. */
export function roof(
	x: number,
	y: number,
	hl: number,
	hw: number,
	c: number,
	s: number,
	tall: number,
	tone: RGB,
	rest: Partial<Roof> = {}
): Roof {
	return { kind: 'roof', z: 30, x, y, hl, hw, c, s, tall, rise: Math.min(hw * 0.75, 9), form: 'gable', cloth: 'tile', tone, seed: (x * 73 + y * 151) | 0, ...rest };
}

export function round(x: number, y: number, r: number, tall: number, form: Round['form'], tone: RGB, z = form === 'tree' || form === 'bush' ? 40 : 30): Round {
	return { kind: 'round', z, x, y, r, tall, form, tone, seed: (x * 91 + y * 57) | 0 };
}

/** A box of ground lying any way round, as a patch. */
export function plot(x: number, y: number, hl: number, hw: number, c: number, s: number, tone: RGB, look: Patch['look'] = 'plain', rest: Partial<Patch> = {}): Patch {
	const pts: number[] = [];
	for (const [a, b] of [
		[-1, -1],
		[1, -1],
		[1, 1],
		[-1, 1]
	]) {
		pts.push(x + c * hl * a - s * hw * b, y + s * hl * a + c * hw * b);
	}
	return { kind: 'patch', z: 5, pts, tone, a: 1, look, seed: (x * 31 + y * 17) | 0, ...rest };
}

export function stroke(pts: number[], half: number, tone: RGB, look: Stroke['look'] = 'plain', rest: Partial<Stroke> = {}): Stroke {
	return { kind: 'stroke', z: 12, pts, half, tone, look, seed: (pts[0] * 13 + pts[1] * 7) | 0, ...rest };
}

function drawRoof(sh: Sheet, b: Roof) {
	const fine = sh.k >= 0.3;
	const [tr, tg, tb] = b.tone;
	// The way the far side of the roof faces, and the way its end does.
	const side = -b.s * LX + b.c * LY;
	const end = b.c * LX + b.s * LY;
	const steep = b.cloth === 'thatch' ? 0.2 : 0.27;
	const rim = Math.max(1.1, 0.9 / sh.k);
	box(sh, b.x, b.y, b.hl, b.hw, b.c, b.s, (i, soft, along, across, edge) => {
		// A hard edge: a roof covers a pixel or leaves it be.
		const cover = clamp((soft - 0.5) * 2.5 + 0.5);
		if (cover <= 0) return;
		let lit = 1;
		let up = b.tall;
		const fa = Math.abs(along);
		const fb = Math.abs(across);
		switch (b.form) {
			case 'gable':
			case 'hip': {
				const inEnd = b.form === 'hip' && b.hl - fa < b.hw - fb;
				if (inEnd) {
					lit = 1 + steep * end * (along > 0 ? 1 : -1);
					up += (b.rise * (b.hl - fa)) / b.hw;
				} else {
					lit = 1 + steep * side * (across > 0 ? 1 : -1);
					up += b.rise * (1 - fb / b.hw);
					// The ridge, where the two slopes meet.
					if (fine && fb < rim * 0.55) lit = 1.07;
				}
				break;
			}
			case 'lean':
				lit = 1 + steep * 0.8 * side;
				up += b.rise * (0.5 - across / (2 * b.hw));
				break;
			case 'saw': {
				// Each bay a long slope and a short upright face of glass.
				const bay = 17;
				const t = ((((along + b.hl) % bay) + bay) % bay) / bay;
				const glass = t > 0.78;
				lit = glass ? 0.62 + 0.3 * end : 1 + 0.2 * -end + 0.1 * t;
				up += b.rise * (glass ? 1 - (t - 0.78) / 0.22 : t / 0.78);
				break;
			}
			case 'spire': {
				const ra = fa / b.hl;
				const rb = fb / b.hw;
				lit = ra > rb ? 1 + 0.34 * end * (along > 0 ? 1 : -1) : 1 + 0.34 * side * (across > 0 ? 1 : -1);
				up += b.rise * (1 - Math.max(ra, rb));
				break;
			}
			case 'flat':
				lit = 1.02;
				// A parapet round it, a little lighter and a little higher.
				if (edge < Math.max(1.6, rim)) {
					lit = 1.14;
					up += 2.5;
				}
				break;
			case 'deck':
				lit = 1 + 0.05 * Math.sin(across * 2.2);
				break;
			case 'awning':
				lit = 1.04 + 0.08 * Math.sin(along * 1.4);
				break;
		}
		// What it is covered in, seen from above.
		let r = tr;
		let g = tg;
		let bl = tb;
		if (fine) {
			switch (b.cloth) {
				case 'tile':
					lit *= 1 + 0.05 * noise(along / 4.5 + b.seed, across / 2.6, b.seed) + 0.03 * Math.sin(across * 2.4);
					break;
				case 'slate':
					lit *= 1 + 0.035 * noise(along / 3.5 + b.seed, across / 3.5, b.seed);
					break;
				case 'thatch':
					lit *= 1 + 0.08 * noise(along / 7 + b.seed, across / 4, b.seed) + 0.03 * noise(along / 1.6, across / 1.6, b.seed + 1);
					break;
				case 'plank':
					lit *= 1 + 0.07 * noise(along / 2.2 + b.seed, across / 16, b.seed);
					break;
				case 'iron': {
					// Rust, where the rain runs.
					const rust = clamp(0.5 + noise(along / 15 + b.seed, across / 9, b.seed + 2)) * 0.5;
					r += (132 - r) * rust * 0.5;
					g += (88 - g) * rust * 0.5;
					bl += (66 - bl) * rust * 0.5;
					lit *= 1 + 0.04 * noise(along / 3, across / 22, b.seed);
					break;
				}
				case 'stone':
				case 'lead':
					lit *= 1 + 0.04 * noise(along / 6 + b.seed, across / 6, b.seed);
					break;
				case 'cloth':
					break;
			}
			// The eaves throw a thin line of shade.
			if (edge < rim * 0.8 && b.form !== 'flat') lit *= 0.8;
		}
		tint(sh, i, r * lit, g * lit, bl * lit, cover);
		if (cover > 0.5) raise(sh, i, up);
	});
	if (!b.stacks || sh.k < 0.3) return;
	// Chimneys, on the ridge or near it.
	for (let n = 0; n < b.stacks; n++) {
		const at = b.stacks === 1 ? ((b.seed % 7) / 7 - 0.5) * 1.2 : n / (b.stacks - 1) - 0.5;
		const off = (((b.seed >> 3) % 5) / 5 - 0.5) * 0.5 * b.hw;
		const cx = b.x + b.c * at * b.hl * 1.5 - b.s * off;
		const cy = b.y + b.s * at * b.hl * 1.5 + b.c * off;
		box(
			sh,
			cx,
			cy,
			1.5,
			1.5,
			b.c,
			b.s,
			(i, cover) => {
				tint(sh, i, 112, 88, 78, cover * 0.95);
				if (cover > 0.4) raise(sh, i, b.tall + b.rise + 4.5);
			},
			0.62
		);
	}
}

function drawRound(sh: Sheet, o: Round) {
	const [tr, tg, tb] = o.tone;
	const fine = sh.k >= 0.3;
	disc(sh, o.x, o.y, o.r * (o.form === 'tree' || o.form === 'heap' || o.form === 'bush' ? 1.12 : 1), (i, soft, dx, dy, edge) => {
		const far = Math.hypot(dx, dy) / o.r;
		let cover = clamp((soft - 0.5) * 2.5 + 0.5);
		let lit = 1;
		let up = o.tall;
		switch (o.form) {
			case 'tree':
			case 'bush':
			case 'heap': {
				// A ragged outline: a crown is made of boughs, a heap of whatever was tipped on it.
				const lobe = 0.9 + 0.2 * noise(dx / (o.r * 0.55) + o.seed, dy / (o.r * 0.55), o.seed);
				if (far > lobe) return;
				cover = clamp((lobe - far) * o.r * sh.k + 0.5);
				lit = 1 + 0.34 * ((dx * LX + dy * LY) / o.r) + (fine ? 0.13 * noise(dx / 2.6 + o.seed, dy / 2.6, o.seed + 3) : 0);
				// Darker down in the crown's edge away from the light.
				lit *= 0.86 + 0.14 * (1 - far * far);
				up = o.tall * (1 - 0.45 * far * far);
				break;
			}
			case 'dome':
				lit = 1 + 0.32 * ((dx * LX + dy * LY) / o.r) + 0.1 * (1 - far);
				up = o.tall + o.r * 0.7 * Math.sqrt(Math.max(0, 1 - far * far));
				if (fine && edge < 0.9 / sh.k) lit *= 0.82;
				break;
			case 'cone':
				lit = 1 + 0.3 * ((dx * LX + dy * LY) / (Math.hypot(dx, dy) || 1));
				up = o.tall + o.r * 1.1 * (1 - far);
				if (fine && edge < 0.9 / sh.k) lit *= 0.82;
				break;
			case 'stack':
				// A round chimney: its rim, and the dark of its throat.
				lit = far < 0.55 ? 0.35 : 1 + 0.25 * ((dx * LX + dy * LY) / o.r);
				break;
			case 'flat':
				if (fine && edge < 0.9 / sh.k) lit *= 0.84;
				break;
		}
		if (cover <= 0) return;
		tint(sh, i, tr * lit, tg * lit, tb * lit, cover);
		if (cover > 0.5 && up > 0) raise(sh, i, up);
	});
}

function drawPatch(sh: Sheet, p: Patch) {
	const [tr, tg, tb] = p.tone;
	const fine = sh.k >= 0.3;
	poly(sh, p.pts, (i, cover, edge, x, y) => {
		if (p.rim && edge < p.rim.wide) {
			tint(sh, i, p.rim.tone[0], p.rim.tone[1], p.rim.tone[2], cover * Math.max(p.a, 0.9));
			if (p.rim.tall && cover > 0.5) raise(sh, i, p.rim.tall);
			return;
		}
		let r = tr;
		let g = tg;
		let b = tb;
		if (fine) {
			switch (p.look) {
				case 'beds': {
					// Rows of something, each bed its own green.
					const turn = (p.seed % 4) * 0.8;
					const row = Math.sin(((x * Math.cos(turn) + y * Math.sin(turn)) * Math.PI) / 3.6);
					const t = 9 * row + 6 * noise(x / 9, y / 9, p.seed);
					r += t * 0.7;
					g += t;
					b += t * 0.5;
					break;
				}
				case 'cobble': {
					const t = 9 * noise(x / 2.3, y / 2.3, 7) + 6 * noise(x / 19, y / 19, 8);
					r += t;
					g += t;
					b += t;
					break;
				}
				case 'flags': {
					const t = 5 * noise(x / 12, y / 12, 9) - ((x / 6) % 1 < 0.14 || (y / 6) % 1 < 0.14 ? 7 : 0);
					r += t;
					g += t;
					b += t;
					break;
				}
				case 'water': {
					const t = 8 * noise(x / 11, y / 7, p.seed) - 16 * clamp(1 - edge / 5);
					r += t;
					g += t;
					b += t * 0.6;
					break;
				}
				case 'grass': {
					const t = 7 * noise(x / 14, y / 14, p.seed) + 4 * noise(x / 4, y / 4, p.seed + 1);
					r += t * 0.7;
					g += t;
					b += t * 0.4;
					break;
				}
				case 'planks': {
					const t = 7 * Math.sin(x * 0.9 + y * 0.9) + 5 * noise(x / 6, y / 6, p.seed);
					r += t;
					g += t * 0.9;
					b += t * 0.7;
					break;
				}
				case 'cinder': {
					const t = 12 * noise(x / 9, y / 9, p.seed) + 8 * noise(x / 2.5, y / 2.5, p.seed + 1);
					r += t;
					g += t;
					b += t;
					break;
				}
				case 'salt': {
					// A pan drying out: white at the edges first.
					const crust = clamp(1 - edge / (5 + (p.seed % 9))) + 0.3 * noise(x / 8, y / 8, p.seed);
					r += (244 - r) * clamp(crust) * 0.8;
					g += (242 - g) * clamp(crust) * 0.8;
					b += (236 - b) * clamp(crust) * 0.8;
					break;
				}
				default: {
					const t = 5 * noise(x / 10, y / 10, p.seed);
					r += t;
					g += t;
					b += t * 0.8;
				}
			}
		}
		tint(sh, i, r, g, b, cover * p.a);
		if (p.tall && cover > 0.5) raise(sh, i, p.tall);
	});
}

function drawStroke(sh: Sheet, o: Stroke) {
	const [tr, tg, tb] = o.tone;
	const a = o.a ?? 1;
	const fine = sh.k >= 0.3;
	const look = o.look ?? 'plain';
	// A thing thinner than a pixel is drawn fainter, not wider.
	const thin = Math.min(1, (o.half * 2 * sh.k) / 0.9);
	const least = look === 'earth' || look === 'setts' || look === 'ruts' ? 0.45 : 0.5;
	path(
		sh,
		o.pts,
		o.half,
		(i, cover, along, across, edge) => {
			let r = tr;
			let g = tg;
			let b = tb;
			let much = cover * a * (0.45 + 0.55 * thin);
			switch (look) {
				case 'earth': {
					const t = fine ? 6 * noise(along / 9, across / 3, o.seed) + 4 * noise(along / 2.2, across / 2.2, o.seed + 1) : 0;
					// Worn hollow down the middle, and the edges ragged into the grass.
					const worn = 1 - 0.07 * clamp(1 - Math.abs(across) / (o.half * 0.6));
					r = (r + t) * worn;
					g = (g + t) * worn;
					b = (b + t * 0.8) * worn;
					much *= clamp(edge / 1.6 + 0.35);
					break;
				}
				case 'setts': {
					const t = fine ? 8 * noise(along / 2, across / 2, o.seed) + 5 * noise(along / 14, across / 5, o.seed + 1) : 0;
					// A kerb each side, and the crown of the road a shade lighter.
					const kerb = fine && o.half - Math.abs(across) < 1.5 ? -22 : 5 * clamp(1 - Math.abs(across) / o.half);
					r += t + kerb;
					g += t + kerb;
					b += t + kerb;
					break;
				}
				case 'ruts': {
					// Two wheel ruts, and the grass that grows between them.
					const rut = Math.abs(Math.abs(across) - o.half * 0.55) < o.half * 0.3 ? 1 : 0.3;
					much *= rut * (0.7 + 0.3 * noise(along / 30, 0.5, o.seed));
					break;
				}
				case 'wall': {
					const t = fine ? 7 * noise(along / 3, across, o.seed) : 0;
					r += t;
					g += t;
					b += t;
					break;
				}
				case 'rampart': {
					const t = fine ? 9 * noise(along / 5, across / 2, o.seed) + 5 * noise(along / 1.5, across / 1.5, o.seed + 1) : 0;
					// The parapets stand in teeth; the walk between them is worn pale.
					const lip = o.half - Math.abs(across) < 1.9;
					const tooth = lip ? ((((along / 7) % 1) + 1) % 1 < 0.55 ? -20 : 12) : 10;
					r += t + tooth;
					g += t + tooth;
					b += t + tooth;
					break;
				}
				case 'fence':
					much *= 0.85;
					break;
				case 'hedge': {
					const t = fine ? 0.75 + 0.5 * noise(along / 3.5, across / 2, o.seed) : 1;
					r *= t;
					g *= t;
					b *= t;
					break;
				}
				case 'planks': {
					// Boards laid across, and a pile each side every few yards.
					const board = fine ? 6 * Math.sin(along * 2.1) : 0;
					const pile = fine && o.half - Math.abs(across) < 1.4 && (along / 13) % 1 < 0.24 ? -38 : 0;
					r += board + pile;
					g += board * 0.9 + pile;
					b += board * 0.7 + pile;
					break;
				}
				case 'rubble': {
					const t = 16 * noise(along / 5, across / 5, o.seed) + 9 * noise(along / 1.8, across / 1.8, o.seed + 1);
					r += t;
					g += t;
					b += t;
					much *= clamp(edge / 3 + 0.3 + 0.4 * noise(along / 7, across / 4, o.seed + 2));
					break;
				}
				case 'dash':
					if ((along / (o.half * 5)) % 1 > 0.45) return;
					break;
			}
			tint(sh, i, r, g, b, clamp(much));
			if (o.tall && cover > 0.5) raise(sh, i, o.tall);
		},
		least
	);
}

/** Draws a list of things, the lowest first, so that what stands higher is drawn over what stands lower. */
export function drawThings(sh: Sheet, things: Thing[]) {
	const reach = 40;
	const seen = things.filter((t) => {
		// Only what the sheet shows, with a little to spare for a long shadow.
		let x0 = Infinity;
		let y0 = Infinity;
		let x1 = -Infinity;
		let y1 = -Infinity;
		if (t.kind === 'patch' || t.kind === 'stroke') {
			for (let k = 0; k < t.pts.length; k += 2) {
				x0 = Math.min(x0, t.pts[k]);
				x1 = Math.max(x1, t.pts[k]);
				y0 = Math.min(y0, t.pts[k + 1]);
				y1 = Math.max(y1, t.pts[k + 1]);
			}
		} else {
			const r = t.kind === 'roof' ? t.hl + t.hw : t.r;
			x0 = t.x - r;
			x1 = t.x + r;
			y0 = t.y - r;
			y1 = t.y + r;
		}
		return x1 > sh.x0 - reach && y1 > sh.y0 - reach && x0 < sh.x0 + sh.width / sh.k + reach && y0 < sh.y0 + sh.height / sh.k + reach;
	});
	const height = (t: Thing) => (t.kind === 'roof' ? t.tall + t.rise : t.kind === 'round' ? t.tall : (t.tall ?? 0));
	const order = seen.map((t, n) => ({ t, n }));
	order.sort((a, b) => a.t.z - b.t.z || height(a.t) - height(b.t) || a.n - b.n);
	for (const { t } of order) {
		if (t.kind === 'roof') drawRoof(sh, t);
		else if (t.kind === 'round') drawRound(sh, t);
		else if (t.kind === 'patch') drawPatch(sh, t);
		else drawStroke(sh, t);
	}
}

/** Smoke: a plume from a spot, drifting the way the wind goes and thinning as it does. Drawn after the shadows, which it does not cast. */
export function smoke(sh: Sheet, x: number, y: number, wide: number, long: number, wx: number, wy: number, tone: RGB, thick: number, seed: number) {
	const steps = Math.ceil(long / (wide * 0.7));
	for (let n = 0; n < steps; n++) {
		const t = n / steps;
		// It rolls as it goes: each puff a little off the line of the last, and bigger.
		const sway = wide * (1.3 * noise(t * 4.3 + seed, seed * 0.7, seed) * (0.3 + 3.4 * t) + 0.5 * noise(n * 0.9, seed * 1.3, seed + 5));
		const cx = x + wx * long * t - wy * sway;
		const cy = y + wy * long * t + wx * sway;
		const r = wide * (0.55 + 3.6 * t) * (0.8 + 0.4 * noise(n * 1.7, seed, seed + 6) + 0.2);
		const a = thick * Math.pow(1 - t, 1.6) * 0.3;
		disc(sh, cx, cy, r, (i, _cover, dx, dy) => {
			const far = Math.hypot(dx, dy) / r;
			if (far >= 1) return;
			const puff = (1 - far * far) * (0.7 + 0.3 * noise(dx / (r * 0.4) + n, dy / (r * 0.4), seed + n));
			tint(sh, i, tone[0], tone[1], tone[2], clamp(a * puff));
		});
	}
}

export { shadeBy };
