// Grids of numbers and the handful of things the atlas does to them:
// blurring, measuring distance to a shape, reading between the cells, noise.

export type Grid = { w: number; h: number; d: Float32Array };

export function grid(w: number, h: number, fill = 0): Grid {
	const d = new Float32Array(w * h);
	if (fill) d.fill(fill);
	return { w, h, d };
}

export const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function smoothstep(a: number, b: number, v: number): number {
	const t = clamp((v - a) / (b - a));
	return t * t * (3 - 2 * t);
}

// -------------------------------------------------------------------- blur

function boxPass(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, vertical: boolean) {
	const n = vertical ? h : w;
	const lines = vertical ? w : h;
	const step = vertical ? w : 1;
	const span = 2 * r + 1;
	for (let line = 0; line < lines; line++) {
		const base = vertical ? line : line * w;
		let sum = 0;
		// The edge repeats outwards, so a blur never darkens the border.
		for (let i = -r; i <= r; i++) sum += src[base + clamp(i, 0, n - 1) * step];
		for (let i = 0; i < n; i++) {
			dst[base + i * step] = sum / span;
			const out = clamp(i - r, 0, n - 1);
			const inn = clamp(i + r + 1, 0, n - 1);
			sum += src[base + inn * step] - src[base + out * step];
		}
	}
}

/** A Gaussian blur, near enough: three box blurs. */
export function blur(g: Grid, sigma: number): Grid {
	if (sigma <= 0.3) return { w: g.w, h: g.h, d: g.d.slice() };
	const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2 - 0.5));
	let a = g.d.slice();
	let b = new Float32Array(a.length);
	for (let i = 0; i < 3; i++) {
		boxPass(a, b, g.w, g.h, r, false);
		boxPass(b, a, g.w, g.h, r, true);
	}
	return { w: g.w, h: g.h, d: a };
}

// ---------------------------------------------------------------- distance

/** Distance from every cell to the nearest cell where `inside` is set, in cells. */
export function distanceTo(inside: Uint8Array, w: number, h: number): Float32Array {
	const INF = 1e12;
	const out = new Float32Array(w * h);
	const n = Math.max(w, h);
	const f = new Float64Array(n);
	const v = new Int32Array(n);
	const z = new Float64Array(n + 1);
	const dd = new Float64Array(n);
	const pass = (len: number) => {
		let k = 0;
		v[0] = 0;
		z[0] = -INF;
		z[1] = INF;
		for (let q = 1; q < len; q++) {
			let s: number;
			for (;;) {
				const p = v[k];
				s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
				if (s <= z[k] && k > 0) k--;
				else break;
			}
			k++;
			v[k] = q;
			z[k] = s;
			z[k + 1] = INF;
		}
		k = 0;
		for (let q = 0; q < len; q++) {
			while (z[k + 1] < q) k++;
			const p = v[k];
			dd[q] = (q - p) * (q - p) + f[p];
		}
	};
	const tmp = new Float64Array(w * h);
	for (let x = 0; x < w; x++) {
		for (let y = 0; y < h; y++) f[y] = inside[y * w + x] ? 0 : INF;
		pass(h);
		for (let y = 0; y < h; y++) tmp[y * w + x] = dd[y];
	}
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) f[x] = tmp[y * w + x];
		pass(w);
		for (let x = 0; x < w; x++) out[y * w + x] = Math.sqrt(dd[x]);
	}
	return out;
}

/** Positive inside the shape, negative outside, zero on its edge. */
export function signedDistance(inside: Uint8Array, w: number, h: number): Grid {
	const outside = new Uint8Array(inside.length);
	for (let i = 0; i < inside.length; i++) outside[i] = inside[i] ? 0 : 1;
	const toOut = distanceTo(outside, w, h);
	const toIn = distanceTo(inside, w, h);
	const d = new Float32Array(w * h);
	for (let i = 0; i < d.length; i++) d[i] = inside[i] ? toOut[i] - 0.5 : 0.5 - toIn[i];
	return { w, h, d };
}

// ---------------------------------------------------------------- sampling

/** Reads between the cells, smoothly (Catmull-Rom). x and y are in cells, cell centres at +0.5. */
export function sample(g: Grid, x: number, y: number): number {
	const fx = x - 0.5;
	const fy = y - 0.5;
	const ix = Math.floor(fx);
	const iy = Math.floor(fy);
	const tx = fx - ix;
	const ty = fy - iy;
	const { w, h, d } = g;
	const wx0 = ((-0.5 * tx + 1) * tx - 0.5) * tx;
	const wx1 = (1.5 * tx - 2.5) * tx * tx + 1;
	const wx2 = ((-1.5 * tx + 2) * tx + 0.5) * tx;
	const wx3 = (0.5 * tx - 0.5) * tx * tx;
	const x0 = ix - 1 < 0 ? 0 : ix - 1 >= w ? w - 1 : ix - 1;
	const x1 = ix < 0 ? 0 : ix >= w ? w - 1 : ix;
	const x2 = ix + 1 < 0 ? 0 : ix + 1 >= w ? w - 1 : ix + 1;
	const x3 = ix + 2 < 0 ? 0 : ix + 2 >= w ? w - 1 : ix + 2;
	let sum = 0;
	for (let j = -1; j <= 2; j++) {
		const yy = iy + j < 0 ? 0 : iy + j >= h ? h - 1 : iy + j;
		const row = yy * w;
		const r = d[row + x0] * wx0 + d[row + x1] * wx1 + d[row + x2] * wx2 + d[row + x3] * wx3;
		const t = ty;
		const wy =
			j === -1
				? ((-0.5 * t + 1) * t - 0.5) * t
				: j === 0
					? (1.5 * t - 2.5) * t * t + 1
					: j === 1
						? ((-1.5 * t + 2) * t + 0.5) * t
						: (0.5 * t - 0.5) * t * t;
		sum += r * wy;
	}
	return sum;
}

/** Reads between the cells in straight lines: cheaper, and never overshoots. */
export function sampleLinear(g: Grid, x: number, y: number): number {
	const { w, h, d } = g;
	const fx = clamp(x - 0.5, 0, w - 1);
	const fy = clamp(y - 0.5, 0, h - 1);
	const ix = Math.min(w - 2, Math.floor(fx));
	const iy = Math.min(h - 2, Math.floor(fy));
	const tx = fx - ix;
	const ty = fy - iy;
	const i = iy * w + ix;
	return (d[i] * (1 - tx) + d[i + 1] * tx) * (1 - ty) + (d[i + w] * (1 - tx) + d[i + w + 1] * tx) * ty;
}

/**
 * A window of a grid at another size. The window (x0, y0)-(x1, y1) is in
 * the grid's own cells and may be any part of it.
 */
export function resample(
	g: Grid,
	w: number,
	h: number,
	win: [number, number, number, number] = [0, 0, g.w, g.h],
	smooth = true
): Grid {
	const out = grid(w, h);
	const sx = (win[2] - win[0]) / w;
	const sy = (win[3] - win[1]) / h;
	const read = smooth ? sample : sampleLinear;
	for (let y = 0; y < h; y++) {
		const gy = win[1] + (y + 0.5) * sy;
		for (let x = 0; x < w; x++) out.d[y * w + x] = read(g, win[0] + (x + 0.5) * sx, gy);
	}
	return out;
}

/** Halves a grid by averaging, as many times as asked. */
export function shrink(g: Grid, times: number): Grid {
	let cur = g;
	for (let t = 0; t < times; t++) {
		const w = cur.w >> 1;
		const h = cur.h >> 1;
		const out = grid(w, h);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const i = y * 2 * cur.w + x * 2;
				out.d[y * w + x] = (cur.d[i] + cur.d[i + 1] + cur.d[i + cur.w] + cur.d[i + cur.w + 1]) / 4;
			}
		}
		cur = out;
	}
	return cur;
}

// ------------------------------------------------------------------- noise

function hash2(x: number, y: number, seed: number): number {
	let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return (h ^ (h >>> 16)) >>> 0;
}

const GRAD = new Float32Array(32);
for (let i = 0; i < 16; i++) {
	GRAD[i * 2] = Math.cos((i / 16) * Math.PI * 2);
	GRAD[i * 2 + 1] = Math.sin((i / 16) * Math.PI * 2);
}

/** Gradient noise, about -1..1, one feature per unit. */
export function noise(x: number, y: number, seed: number): number {
	const xi = Math.floor(x);
	const yi = Math.floor(y);
	const fx = x - xi;
	const fy = y - yi;
	const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
	const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
	const g00 = (hash2(xi, yi, seed) & 15) * 2;
	const g10 = (hash2(xi + 1, yi, seed) & 15) * 2;
	const g01 = (hash2(xi, yi + 1, seed) & 15) * 2;
	const g11 = (hash2(xi + 1, yi + 1, seed) & 15) * 2;
	const n00 = GRAD[g00] * fx + GRAD[g00 + 1] * fy;
	const n10 = GRAD[g10] * (fx - 1) + GRAD[g10 + 1] * fy;
	const n01 = GRAD[g01] * fx + GRAD[g01 + 1] * (fy - 1);
	const n11 = GRAD[g11] * (fx - 1) + GRAD[g11 + 1] * (fy - 1);
	return (lerp(lerp(n00, n10, u), lerp(n01, n11, u), v)) * 1.5;
}

/** Layers of noise, each twice as fine and half as strong. About -1..1. */
export function fbm(x: number, y: number, seed: number, octaves: number, gain = 0.5): number {
	let sum = 0;
	let amp = 1;
	let total = 0;
	for (let i = 0; i < octaves; i++) {
		sum += amp * noise(x, y, seed + i * 131);
		total += amp;
		amp *= gain;
		x = x * 2.03 + 17.1;
		y = y * 2.03 - 9.7;
	}
	return sum / total;
}

/** Noise folded into sharp crests, the way ridgelines run. 0..1. */
export function ridged(x: number, y: number, seed: number, octaves: number): number {
	let sum = 0;
	let amp = 1;
	let total = 0;
	let prev = 1;
	for (let i = 0; i < octaves; i++) {
		let n = 1 - Math.abs(noise(x, y, seed + i * 173));
		n *= n;
		sum += n * amp * prev;
		total += amp;
		prev = clamp(n * 1.6);
		amp *= 0.5;
		x = x * 2.07 + 31.3;
		y = y * 2.07 + 11.9;
	}
	return sum / total;
}

/**
 * The same scatter as `cells`, read as a patchwork: each point owns the
 * ground nearer to it than to any other. Gives a number 0..1 that is the
 * patch's own, and how far the spot is from the patch's edge.
 */
export function patchwork(x: number, y: number, seed: number, out: Float32Array): void {
	const xi = Math.floor(x);
	const yi = Math.floor(y);
	let best = 9;
	let next = 9;
	let whose = 0;
	for (let j = -1; j <= 1; j++) {
		for (let i = -1; i <= 1; i++) {
			const hsh = hash2(xi + i, yi + j, seed);
			const dx = xi + i + (hsh & 0xffff) / 65535 - x;
			const dy = yi + j + ((hsh >>> 16) & 0xffff) / 65535 - y;
			const dist = dx * dx + dy * dy;
			if (dist < best) {
				next = best;
				best = dist;
				whose = hsh;
			} else if (dist < next) next = dist;
		}
	}
	out[0] = (Math.imul(whose, 2654435761) >>> 8) / 16777216;
	out[1] = (Math.sqrt(next) - Math.sqrt(best)) / 2;
}

/** Distance to the nearest of a scatter of points, one per unit square on average. 0..~1. */
export function cells(x: number, y: number, seed: number): number {
	const xi = Math.floor(x);
	const yi = Math.floor(y);
	let best = 9;
	for (let j = -1; j <= 1; j++) {
		for (let i = -1; i <= 1; i++) {
			const hsh = hash2(xi + i, yi + j, seed);
			const px = xi + i + (hsh & 0xffff) / 65535;
			const py = yi + j + ((hsh >>> 16) & 0xffff) / 65535;
			const dx = px - x;
			const dy = py - y;
			const dist = dx * dx + dy * dy;
			if (dist < best) best = dist;
		}
	}
	return Math.sqrt(best);
}
