// The sheet a close-up is drawn on, and the stamps that draw on it.
//
// A close-up is measured in feet, from the top left corner of its box, and
// a sheet is any window of it at any size: the whole place as its map, or
// a corner of it closer, to look at. Everything is drawn straight down from
// above, as the world's map is. Beside its colours a sheet keeps how high
// whatever stands at each spot is, and the shadows are cast from that once
// all is drawn: so a tower's shadow falls across the roofs beside it, and a
// chimney's across its own roof.

export interface Sheet {
	width: number;
	height: number;
	/** The window's corner, in feet, and how many pixels there are to a foot. */
	x0: number;
	y0: number;
	k: number;
	rgb: Uint8Array;
	/** How high what stands at each pixel is, in half feet. */
	high: Uint8Array;
}

export function sheet(x0: number, y0: number, wide: number, tall: number, width: number): Sheet {
	const k = width / wide;
	const height = Math.round(tall * k);
	return { width, height, x0, y0, k, rgb: new Uint8Array(width * height * 3), high: new Uint8Array(width * height) };
}

const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

/** Lays a colour over a pixel, as much of it as `a` says. */
export function tint(sh: Sheet, i: number, r: number, g: number, b: number, a: number) {
	const j = i * 3;
	const d = sh.rgb;
	d[j] += ((r < 0 ? 0 : r > 255 ? 255 : r) - d[j]) * a;
	d[j + 1] += ((g < 0 ? 0 : g > 255 ? 255 : g) - d[j + 1]) * a;
	d[j + 2] += ((b < 0 ? 0 : b > 255 ? 255 : b) - d[j + 2]) * a;
}

/** Darkens or lightens a pixel: by 1 it is left as it was. */
export function shadeBy(sh: Sheet, i: number, by: number, a = 1) {
	const j = i * 3;
	const d = sh.rgb;
	const m = 1 + (by - 1) * a;
	d[j] = Math.min(255, d[j] * m);
	d[j + 1] = Math.min(255, d[j + 1] * m);
	d[j + 2] = Math.min(255, d[j + 2] * m);
}

/** Says that something this many feet high stands at a pixel. */
export function raise(sh: Sheet, i: number, feet: number) {
	const h = feet * 2;
	if (h > sh.high[i]) sh.high[i] = h > 255 ? 255 : h;
}

/** What a stamp is told of each pixel it covers: which, how much of it, and where in the stamp it lies, in feet. */
export type Each = (i: number, cover: number, along: number, across: number, edge: number) => void;

/**
 * A box lying any way round: (x, y) its middle, hl and hw half its length
 * and half its depth, (c, s) the way its length runs. `edge` is how far
 * inside it a pixel is. Nothing is drawn thinner than `least` pixels.
 */
export function box(sh: Sheet, x: number, y: number, hl: number, hw: number, c: number, s: number, each: Each, least = 0.7) {
	const k = sh.k;
	const cx = (x - sh.x0) * k;
	const cy = (y - sh.y0) * k;
	const pl = Math.max(least, hl * k);
	const pw = Math.max(least, hw * k);
	const reach = Math.abs(c) * pl + Math.abs(s) * pw + 1;
	const reachY = Math.abs(s) * pl + Math.abs(c) * pw + 1;
	const minX = Math.max(0, Math.floor(cx - reach));
	const maxX = Math.min(sh.width - 1, Math.ceil(cx + reach));
	const minY = Math.max(0, Math.floor(cy - reachY));
	const maxY = Math.min(sh.height - 1, Math.ceil(cy + reachY));
	for (let py = minY; py <= maxY; py++) {
		for (let px = minX; px <= maxX; px++) {
			const dx = px + 0.5 - cx;
			const dy = py + 0.5 - cy;
			const along = dx * c + dy * s;
			const across = -dx * s + dy * c;
			const ea = pl - Math.abs(along);
			const eb = pw - Math.abs(across);
			if (ea <= -0.5 || eb <= -0.5) continue;
			const cover = clamp(ea + 0.5) * clamp(eb + 0.5);
			if (cover > 0) each(py * sh.width + px, cover, along / k, across / k, Math.min(ea, eb) / k);
		}
	}
}

/** A round thing: `along` and `across` are how far east and south of its middle a pixel is. */
export function disc(sh: Sheet, x: number, y: number, radius: number, each: Each, least = 0.7) {
	const k = sh.k;
	const cx = (x - sh.x0) * k;
	const cy = (y - sh.y0) * k;
	const r = Math.max(least, radius * k);
	const minX = Math.max(0, Math.floor(cx - r - 1));
	const maxX = Math.min(sh.width - 1, Math.ceil(cx + r + 1));
	const minY = Math.max(0, Math.floor(cy - r - 1));
	const maxY = Math.min(sh.height - 1, Math.ceil(cy + r + 1));
	for (let py = minY; py <= maxY; py++) {
		for (let px = minX; px <= maxX; px++) {
			const dx = px + 0.5 - cx;
			const dy = py + 0.5 - cy;
			const dist = Math.sqrt(dx * dx + dy * dy);
			const cover = clamp(r - dist + 0.5);
			if (cover > 0) each(py * sh.width + px, cover, dx / k, dy / k, (r - dist) / k);
		}
	}
}

/** A stretch of something long and thin, round at its ends: `along` runs 0..1 from a to b, `across` is how far off the middle line. */
export function line(sh: Sheet, ax: number, ay: number, bx: number, by: number, half: number, each: Each, least = 0.5) {
	const k = sh.k;
	const pax = (ax - sh.x0) * k;
	const pay = (ay - sh.y0) * k;
	const pbx = (bx - sh.x0) * k;
	const pby = (by - sh.y0) * k;
	const r = Math.max(least, half * k);
	const minX = Math.max(0, Math.floor(Math.min(pax, pbx) - r - 1));
	const maxX = Math.min(sh.width - 1, Math.ceil(Math.max(pax, pbx) + r + 1));
	const minY = Math.max(0, Math.floor(Math.min(pay, pby) - r - 1));
	const maxY = Math.min(sh.height - 1, Math.ceil(Math.max(pay, pby) + r + 1));
	if (minX > maxX || minY > maxY) return;
	const dx = pbx - pax;
	const dy = pby - pay;
	const len2 = dx * dx + dy * dy || 1e-6;
	const len = Math.sqrt(len2);
	for (let py = minY; py <= maxY; py++) {
		for (let px = minX; px <= maxX; px++) {
			const qx = px + 0.5 - pax;
			const qy = py + 0.5 - pay;
			const t = clamp((qx * dx + qy * dy) / len2);
			const ox = qx - dx * t;
			const oy = qy - dy * t;
			const dist = Math.sqrt(ox * ox + oy * oy);
			const cover = clamp(r - dist + 0.5);
			if (cover > 0) each(py * sh.width + px, cover, t, ((qx * -dy + qy * dx) / len) / k, (r - dist) / k);
		}
	}
}

/** A line through several points, each stretch drawn as `line` draws one. `along` is then how far along the whole a pixel is, in feet. */
export function path(sh: Sheet, pts: number[], half: number | ((far: number) => number), each: Each, least = 0.5) {
	let far = 0;
	for (let j = 0; j + 3 < pts.length; j += 2) {
		const len = Math.hypot(pts[j + 2] - pts[j], pts[j + 3] - pts[j + 1]);
		const from = far;
		const wide = typeof half === 'number' ? half : half(far + len / 2);
		line(sh, pts[j], pts[j + 1], pts[j + 2], pts[j + 3], wide, (i, cover, t, across, edge) => each(i, cover, from + t * len, across, edge), least);
		far += len;
	}
}

/**
 * A shape with straight sides and no hollows in it, its corners given in
 * order round it. `edge` is how far inside a pixel is, in feet.
 */
export function poly(sh: Sheet, pts: number[], each: (i: number, cover: number, edge: number, x: number, y: number) => void) {
	const k = sh.k;
	const n = pts.length / 2;
	if (n < 3) return;
	const px = new Float64Array(n);
	const py = new Float64Array(n);
	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	let area = 0;
	for (let j = 0; j < n; j++) {
		px[j] = (pts[j * 2] - sh.x0) * k;
		py[j] = (pts[j * 2 + 1] - sh.y0) * k;
		minX = Math.min(minX, px[j]);
		maxX = Math.max(maxX, px[j]);
		minY = Math.min(minY, py[j]);
		maxY = Math.max(maxY, py[j]);
	}
	for (let j = 0; j < n; j++) {
		const j2 = (j + 1) % n;
		area += px[j] * py[j2] - px[j2] * py[j];
	}
	const turn = area < 0 ? -1 : 1;
	// Each side as a line to measure from: positive inside.
	const nx = new Float64Array(n);
	const ny = new Float64Array(n);
	const nd = new Float64Array(n);
	for (let j = 0; j < n; j++) {
		const j2 = (j + 1) % n;
		const ex = px[j2] - px[j];
		const ey = py[j2] - py[j];
		const len = Math.hypot(ex, ey);
		if (len < 1e-6) {
			// Two corners in one spot: no side between them to measure from.
			nd[j] = Infinity;
			continue;
		}
		nx[j] = (-ey / len) * turn;
		ny[j] = (ex / len) * turn;
		nd[j] = -(nx[j] * px[j] + ny[j] * py[j]);
	}
	const x0 = Math.max(0, Math.floor(minX - 1));
	const x1 = Math.min(sh.width - 1, Math.ceil(maxX + 1));
	const y0 = Math.max(0, Math.floor(minY - 1));
	const y1 = Math.min(sh.height - 1, Math.ceil(maxY + 1));
	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			let least = Infinity;
			for (let j = 0; j < n; j++) {
				const d = nx[j] * (x + 0.5) + ny[j] * (y + 0.5) + nd[j];
				if (d < least) least = d;
				if (least <= -0.5) break;
			}
			if (least <= -0.5) continue;
			each(y * sh.width + x, clamp(least + 0.5), least / k, sh.x0 + (x + 0.5) / k, sh.y0 + (y + 0.5) / k);
		}
	}
}

// The light comes from the north-west, as it does for the hills and the towns of the world's map.
export const LX = -0.707;
export const LY = -0.707;
/** A shadow is this many times as long as the thing that casts it is high. */
const LONG = 0.62;

/**
 * Casts the shadows of everything that stands on the sheet, from how high
 * each pixel was said to be. The light falls along the diagonal, so each
 * pixel has only to ask the one up and to the left of it how high the
 * shade it stands in reaches.
 */
export function castShadows(sh: Sheet) {
	const { width, height, high, rgb } = sh;
	// How much lower a shadow's top is, a pixel further along the diagonal: in half feet.
	const drop = (Math.SQRT2 / sh.k / LONG) * 2;
	let above = new Float32Array(width);
	let here = new Float32Array(width);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = y * width + x;
			let reach = 0;
			if (x > 0 && y > 0) {
				const from = i - width - 1;
				reach = Math.max(above[x - 1], high[from]) - drop;
			}
			here[x] = reach > 0 ? reach : 0;
			const over = reach - high[i];
			if (over > 0.4) {
				// Soft at the edge, and never quite black.
				const a = over > 3 ? 1 : (over - 0.4) / 2.6;
				rgb[i * 3] *= 1 - 0.46 * a;
				rgb[i * 3 + 1] *= 1 - 0.42 * a;
				rgb[i * 3 + 2] *= 1 - 0.3 * a;
			}
		}
		const swap = above;
		above = here;
		here = swap;
	}
}

/** A string of numbers that is always the same for the same seed. */
export function dice(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export function hash(a: number, b: number, seed: number): number {
	let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(seed, 1442695041);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967296;
}
