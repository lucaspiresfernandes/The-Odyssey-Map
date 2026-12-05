// Paints a window of the world in shaded relief: the ground lit from the
// north-west, coloured by what grows on it, with the sea deepening away
// from the shore. Any window can be painted at any size, and a closer one
// shows the same land with finer detail, so a region's own map agrees
// with the map it was drawn on.

import { blur, cells, clamp, fbm, noise, patchwork, sample, sampleLinear, smoothstep, type Grid } from './fields.ts';
import type { Survey } from './survey.ts';
import { coastAt, craterSpan, type Crater, type Patch, type Terrain } from './terrain.ts';

export interface View {
	/** The window, in survey cells. */
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	/** The picture, in pixels. */
	width: number;
	height: number;
	/** Streams carrying less water than this are left out. */
	riverLeast: number;
	seed: number;
	/** The ground of this window worked out finer than the world's, when it looks closer. */
	ground?: Patch;
	/**
	 * Ground people have built on: how bare it is at a spot, 0..1. Fills in
	 * the colour of that ground. Woods are left standing: a town in a forest
	 * is houses under the trees.
	 */
	built?: (u: number, v: number, tone: Float32Array) => number;
	/**
	 * How much a city makes itself felt at a spot: about a half at its edge,
	 * falling away to nothing. Fields are laid out where it does, fewer the
	 * further from the city, and the rest of the land is left as it was.
	 */
	farms?: (u: number, v: number) => number;
	/** How much of the woods at a spot was felled to clear the ground, 0..1: there the trees are gone, as they are not in a town. */
	felled?: (u: number, v: number) => number;
	/** Extra touches that belong to one window only. */
	extra?: (u: number, v: number, depth: number) => number;
}

export interface Fields {
	survey: Survey;
	terrain: Terrain;
	/** Ridges above their surroundings, valleys below: used to lighten one and darken the other. */
	relief: Grid;
	/** Where the shallows are sandy and pale. */
	lagoon: Grid;
	massif: Grid;
	/** The coast's distance, smoothed: far from land the sea floor has no creases. */
	openSea: Grid;
}

export function prepare(survey: Survey, terrain: Terrain): Fields {
	const wide = blur(terrain.height, 7);
	const relief = { w: wide.w, h: wide.h, d: wide.d };
	for (let i = 0; i < relief.d.length; i++) relief.d[i] = terrain.height.d[i] - wide.d[i];
	return { survey, terrain, relief, lagoon: blur(survey.sand, 26), massif: blur(survey.mountains, 9), openSea: blur(survey.coast, 45) };
}

/**
 * How burnt the ground is round the crater of a volcano raised on a mountain
 * (see raiseVolcano): all of it at the rim, none a little way down the slopes.
 */
function scorched(craters: Crater[], u: number, v: number, seed: number): number {
	let most = 0;
	for (const c of craters) {
		if (!c.raised || Math.abs(u - c.u) > c.radius * 2.2 || Math.abs(v - c.v) > c.radius * 2.2) continue;
		most = Math.max(most, 1 - smoothstep(1, 1.8, craterSpan(c, u, v, seed)));
	}
	return most;
}

/** Ground too small for the terrain's own cells: finer the closer the view. */
function detailAt(u: number, v: number, seed: number, fine: number, rough: number, cell: number): number {
	// Only what is smaller than the cells the ground was worked out in.
	let wave = 9 * cell;
	let amp = cell;
	let sum = 0;
	let k = 0;
	while (wave > fine * 2.2 && k < 8) {
		const n = noise(u / wave + k * 7.3, v / wave - k * 3.1, seed + 60 + k);
		// Crests in the mountains, swells in the plains.
		sum += amp * (rough > 0.4 ? (1 - 2 * Math.abs(n)) * 0.6 + n * 0.4 : n);
		wave /= 2;
		amp /= 2.3;
		k++;
	}
	return sum;
}

/** Half the width of a river carrying this much water, in survey cells on the world's own map. */
export function riverHalfWidth(flow: number): number {
	return Math.min(2.3, 0.5 * Math.pow(flow / 1000, 0.36));
}

/** Draws the rivers of a view into a sheet of coverage, 0..1 a pixel. */
function drawRivers(f: Fields, view: View): Float32Array {
	const { width, height } = view;
	const sheet = new Float32Array(width * height);
	const s = (view.x1 - view.x0) / width;
	// A river doesn't grow as fast as the map does when you step closer.
	const scale = (1 / s) * Math.pow(s / 0.5, 0.35);
	for (const river of f.terrain.rivers) {
		const p = river.points;
		const n = p.length / 3;
		for (let k = 0; k < n - 1; k++) {
			const flowA = p[k * 3 + 2];
			const flowB = p[k * 3 + 5];
			if (flowB < view.riverLeast) continue;
			const ax = (p[k * 3] - view.x0) / s;
			const ay = (p[k * 3 + 1] - view.y0) / s;
			const bx = (p[k * 3 + 3] - view.x0) / s;
			const by = (p[k * 3 + 4] - view.y0) / s;
			// A stream starts as a thread and fills out.
			const young = (flow: number) => 0.45 + 0.55 * smoothstep(view.riverLeast, view.riverLeast * 2.5, flow);
			const ra = Math.max(0.9, riverHalfWidth(flowA) * scale * young(flowA));
			const rb = Math.max(0.9, riverHalfWidth(flowB) * scale * young(flowB));
			const reach = Math.max(ra, rb) + 1.5;
			const minX = Math.max(0, Math.floor(Math.min(ax, bx) - reach));
			const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + reach));
			const minY = Math.max(0, Math.floor(Math.min(ay, by) - reach));
			const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by) + reach));
			if (minX > maxX || minY > maxY) continue;
			const dx = bx - ax;
			const dy = by - ay;
			const len2 = dx * dx + dy * dy || 1e-6;
			for (let y = minY; y <= maxY; y++) {
				for (let x = minX; x <= maxX; x++) {
					const t = clamp(((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / len2);
					const dist = Math.hypot(x + 0.5 - ax - dx * t, y + 0.5 - ay - dy * t);
					const cover = clamp(ra + (rb - ra) * t - dist + 0.5);
					const i = y * width + x;
					if (cover > sheet[i]) sheet[i] = cover;
				}
			}
		}
	}
	return sheet;
}

// What grows in a field: green crops, ripe ones, stubble, ploughed earth, fallow.
const CROPS: [number, number, number][] = [
	[128, 172, 82],
	[108, 152, 74],
	[146, 180, 92],
	[208, 192, 112],
	[222, 208, 142],
	[190, 172, 104],
	[152, 120, 86],
	[150, 162, 98]
];

// The sea, shallow to deep: how far from the shore in survey cells, and the colour there.
const SEA: [number, number, number, number][] = [
	[0, 150, 204, 200],
	[2.5, 112, 182, 192],
	[8, 82, 154, 180],
	[24, 60, 128, 164],
	[70, 46, 108, 150],
	[160, 37, 88, 132],
	[340, 31, 72, 114],
	[700, 26, 60, 98]
];

export function paint(f: Fields, view: View): Uint8Array {
	const { survey, terrain } = f;
	const { width, height, seed } = view;
	const s = (view.x1 - view.x0) / width;
	const sv = (view.y1 - view.y0) / height;
	const n = width * height;

	// First the lie of the land: where the shore is, how high the ground, what grows.
	const shoreAt = new Float32Array(n);
	const ground = new Float32Array(n);
	const wooded = new Uint8Array(n);
	const patch = view.ground;
	const tone = new Float32Array(3);
	const plot = new Float32Array(2);
	for (let y = 0; y < height; y++) {
		const v = view.y0 + (y + 0.5) * sv;
		const south = v / survey.h;
		for (let x = 0; x < width; x++) {
			const u = view.x0 + (x + 0.5) * s;
			const i = y * width + x;
			const shore = coastAt(survey.coast, u, v, seed, s);
			shoreAt[i] = shore;
			if (shore <= 0) continue;
			const rough = smoothstep(0.1, 0.7, sampleLinear(f.massif, u, v));
			let level = Math.max(
				0,
				patch ? sample(patch.grid, (u - patch.x0) / patch.cell, (v - patch.y0) / patch.cell) : sample(terrain.height, u, v)
			);
			const edge = smoothstep(0, 3, shore);
			level += (0.0012 + 0.0075 * rough * smoothstep(0.05, 0.3, level)) * detailAt(u, v, seed, s, rough, patch?.cell ?? 1) * edge;
			level *= 0.25 + 0.75 * edge;

			// Woods where the old map had them, ragged at the edges, with groves scattered beyond.
			const patchy = 0.17 * fbm(u / 24, v / 24, seed + 70, 3) + 0.07 * fbm(u / 5, v / 5, seed + 71, 2);
			let cover = smoothstep(0.3, 0.44, sampleLinear(survey.forest, u, v) + patchy);
			const jungle = smoothstep(0.34, 0.5, sampleLinear(survey.jungle, u, v) + patchy * 0.8);
			cover = Math.max(cover, jungle);
			const treeline = 0.42 + 0.14 * jungle;
			cover *= 1 - smoothstep(treeline, treeline + 0.16, level);
			cover *= 1 - smoothstep(0.25, 0.5, sampleLinear(survey.sand, u, v));
			cover *= smoothstep(0.6, 2.2, shore);
			if (sampleLinear(survey.lake, u, v) > -0.6) cover = 0;
			if (cover > 0 && view.felled) cover *= 1 - view.felled(u, v);
			if (cover > 0.02) {
				// The canopy, as bumps for the light to catch.
				const crowns = 1 - cells(u / 1.7, v / 1.7, seed + 80);
				const crowns2 = s < 0.3 ? 1 - cells(u / 0.6, v / 0.6, seed + 81) : 0.5;
				level += cover * (0.0042 * crowns + 0.0012 * crowns2 + 0.002);
			}
			wooded[i] = Math.round(cover * 255);
			ground[i] = level;
		}
	}

	const rivers = drawRivers(f, view);

	// Then the colours.
	const rgb = new Uint8Array(n * 3);
	const LX = -0.56;
	const LY = -0.6;
	const LZ = 0.57;
	const STEEP = 80;
	for (let y = 0; y < height; y++) {
		const v = view.y0 + (y + 0.5) * sv;
		const south = v / survey.h;
		const cold = smoothstep(0.42, 0.05, south);
		const hot = smoothstep(0.62, 0.92, south);
		for (let x = 0; x < width; x++) {
			const u = view.x0 + (x + 0.5) * s;
			const i = y * width + x;
			const shore = shoreAt[i];
			const lake = shore > 0 ? sample(survey.lake, u, v) + 0.5 * fbm(u / 6, v / 6, seed + 90, 2) : -9;
			let r: number;
			let g: number;
			let b: number;

			if (shore <= 0 || lake > 0) {
				// Water.
				let depth = lake > 0 ? Math.min(22, 2 + lake * 0.9) : -shore;
				if (lake <= 0) {
					const far = smoothstep(8, 70, depth);
					depth += (Math.max(depth, -sampleLinear(f.openSea, u, v) * 1.15) - depth) * far;
					depth *= 1 + 0.4 * fbm(u / 150, v / 150, seed + 91, 3);
				}
				if (view.extra) depth = view.extra(u, v, depth);
				let k = 1;
				while (k < SEA.length - 1 && SEA[k][0] < depth) k++;
				const lo = SEA[k - 1];
				const hi = SEA[k];
				const t = clamp((depth - lo[0]) / (hi[0] - lo[0]));
				r = lo[1] + (hi[1] - lo[1]) * t;
				g = lo[2] + (hi[2] - lo[2]) * t;
				b = lo[3] + (hi[3] - lo[3]) * t;
				// Sandy shallows are paler and greener, and reach further out.
				const pale = clamp(sampleLinear(f.lagoon, u, v) * 2.2) * smoothstep(120, 4, depth);
				r += pale * 34;
				g += pale * 30;
				b += pale * 8;
				// Warmer seas in the south, greyer in the north.
				r += hot * 4 - cold * 2;
				g += hot * 8 - cold * 6;
				b += -cold * 4;
				// The swell, faint.
				const swell = fbm(u / 40, v / 28, seed + 92, 4) * 5 + noise(u / 3.1, v / 2.2, seed + 93) * 2.2;
				r += swell;
				g += swell;
				b += swell * 0.8;
				if (lake > 0) {
					r = r * 0.86 + 6;
					g = g * 0.9;
					b = b * 0.96 + 4;
				}
				// A light line where the water breaks on the shore.
				const surf = lake > 0 ? smoothstep(0.9, 0, lake) : smoothstep(1.1, 0, -shore);
				r += surf * 40;
				g += surf * 30;
				b += surf * 24;
			} else {
				const level = ground[i];
				const xl = x > 0 ? i - 1 : i;
				const xr = x < width - 1 ? i + 1 : i;
				const yu = y > 0 ? i - width : i;
				const yd = y < height - 1 ? i + width : i;
				const gx = (ground[xr] - ground[xl]) / ((xr - xl) * s || s);
				const gy = (ground[yd] - ground[yu]) / (((yd - yu) / width) * sv || sv);
				const slope = Math.hypot(gx, gy);
				const nx = -gx * STEEP;
				const ny = -gy * STEEP;
				const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
				const lit = (nx * LX + ny * LY + LZ) * inv;

				const mottle = fbm(u / 90, v / 90, seed + 100, 4);
				const speck = fbm(u / 7, v / 7, seed + 101, 3);
				// Grass: greener in the wet south, greyer in the north, yellowing with height and dry ground.
				const dry = clamp(0.38 + 1.1 * mottle + level * 1.8 - hot * 0.35);
				r = 118 + 50 * dry + 6 * cold - 14 * hot + 8 * speck;
				g = 160 + 8 * dry - 8 * cold + 8 * hot + 7 * speck;
				b = 78 + 22 * dry + 14 * cold - 12 * hot + 4 * speck;

				// Sand, in dunes.
				const sand = smoothstep(0.3, 0.6, sampleLinear(survey.sand, u, v) + 0.1 * speck);
				const beach =
					smoothstep(2.6, 0.5, shore + 0.9 * speck) * (1 - smoothstep(0.003, 0.012, slope)) * 0.85;
				const sandy = Math.max(sand, beach);
				if (sandy > 0) {
					const ripple = noise(u / 2.6 + v / 9, v / 1.7, seed + 102) * 6 * sand;
					r += (232 + ripple - r) * sandy;
					g += (212 + ripple - g) * sandy;
					b += (164 + ripple * 0.7 - b) * sandy;
				}

				// Farmland round the cities, on low, level, open ground: parishes of long fields, each parish lying its own way.
				const felt = view.farms ? view.farms(u, v) : 0;
				if (felt > 0.003) {
					// The belt of fields has a ragged edge, further out here and nearer in there.
					const near = smoothstep(0.012, 0.13, felt * (1 + 0.6 * fbm(u / 45, v / 45, seed + 120, 3)));
					const tame =
						smoothstep(0.26, 0.12, level) *
						(1 - smoothstep(0.009, 0.015, slope)) *
						(1 - smoothstep(0.15, 0.45, sampleLinear(f.massif, u, v))) *
						smoothstep(1.5, 4, shore) *
						(1 - sandy);
					if (tame > 0.01 && near > 0) {
						patchwork(u / 34, v / 34, seed + 121, plot);
						const parish = plot[0];
						const bound = plot[1] * 34;
						const turn = parish * Math.PI;
						const along = u * Math.cos(turn) + v * Math.sin(turn);
						const across = -u * Math.sin(turn) + v * Math.cos(turn);
						patchwork(along / 7, across / 3.2, seed + 122 + Math.floor(parish * 997), plot);
						const crop = CROPS[Math.floor(plot[0] * 7.999)];
						const fade = 0.9 + 0.2 * ((plot[0] * 61) % 1);
						// Furrows, when close enough to see them.
						const furrow = s < 0.3 ? 4 * Math.sin(across * 9) * (plot[0] > 0.3 ? 1 : 0.4) : 0;
						// A field is tilled or it is not: away from the city fewer of them are, with the wild ground between.
						const sown = (plot[0] * 173.3) % 1 < near * 0.94 ? 1 : 0;
						const amount = tame * 0.82 * sown;
						r += (crop[0] * fade + furrow + 6 * speck - 8 * cold - r) * amount;
						g += (crop[1] * fade + furrow + 5 * speck - 4 * cold - g) * amount;
						b += (crop[2] * fade + furrow * 0.7 + 3 * speck + 6 * cold - b) * amount;
						// Hedges between the fields, and a thicker one round the parish.
						const hedge = Math.max(smoothstep(0.2, 0.06, plot[1] * 3.2), smoothstep(0.34, 0.1, bound) * near) * tame * sown * (s < 0.4 ? 0.7 : 0.4);
						r += (78 - r) * hedge;
						g += (108 - g) * hedge;
						b += (62 - b) * hedge;
					}
				}

				// Woods.
				const cover = wooded[i] / 255;
				if (cover > 0) {
					const jungle = smoothstep(0.3, 0.55, sampleLinear(survey.jungle, u, v));
					const shade = 7 * speck + 6 * mottle + 11 * fbm(u / 28, v / 28, seed + 103, 3);
					const wr = 66 - 14 * cold + shade - 16 * jungle;
					const wg = 104 - 10 * cold + shade + 14 * jungle;
					const wb = 58 + 10 * cold + shade * 0.5 - 8 * jungle;
					r += (wr - r) * cover;
					g += (wg - g) * cover;
					b += (wb - b) * cover;
				}

				// Bare rock on steep and high ground, and snow above it.
				const bare = clamp(
					smoothstep(0.0065, 0.014, slope) * smoothstep(0.16, 0.36, level) + smoothstep(0.4, 0.6, level + 0.05 * speck)
				);
				if (bare > 0) {
					const tone = 22 * smoothstep(0.3, 0.8, level) + 9 * speck;
					r += (146 + tone - r) * bare;
					g += (133 + tone - g) * bare;
					b += (117 + tone * 1.15 - b) * bare;
				}
				// Inside a crater the rock is dark and burnt, and no snow lies on it.
				let pit = 0;
				for (const c of terrain.craters) {
					if (Math.abs(u - c.u) > c.radius * 1.4 || Math.abs(v - c.v) > c.radius * 1.4) continue;
					pit = Math.max(pit, 1 - smoothstep(0.7, 1.02, craterSpan(c, u, v, seed)));
				}
				if (pit > 0) {
					const ash = 9 * speck + 10 * fbm(u / 1.6, v / 1.6, seed + 113, 3);
					r += (92 + ash - r) * pit * 0.85;
					g += (76 + ash - g) * pit * 0.85;
					b += (68 + ash - b) * pit * 0.85;
				}
				// Ash lies round the crater of a volcano raised on a mountain, thinning down
				// the slopes: the rock below it is the mountain's own, coloured as the rest.
				const burnt = scorched(terrain.craters, u, v, seed);
				if (burnt > 0) {
					const cinder = 8 * speck + 9 * fbm(u / 1.6, v / 1.6, seed + 113, 3);
					const much = 0.5 * burnt;
					r += (106 + cinder - r) * much;
					g += (92 + cinder - g) * much;
					b += (86 + cinder - b) * much;
				}
				const snowline = 0.7 - 0.2 * cold + 0.12 * hot + 0.05 * speck;
				const snow =
					smoothstep(snowline, snowline + 0.1, level) * (1 - 0.6 * smoothstep(0.012, 0.03, slope)) * (1 - Math.max(pit, burnt));
				if (snow > 0) {
					r += (244 - r) * snow;
					g += (246 - g) * snow;
					b += (250 - b) * snow;
				}

				// Trodden ground among houses.
				if (view.built) {
					const bare = view.built(u, v, tone) * (1 - 0.85 * (wooded[i] / 255));
					if (bare > 0) {
						const grit = 7 * speck;
						r += (tone[0] + grit - r) * bare;
						g += (tone[1] + grit - g) * bare;
						b += (tone[2] + grit * 0.8 - b) * bare;
					}
				}

				// Rivers, a shade darker at the banks.
				const stream = rivers[i] * smoothstep(0, 0.8, shore);
				if (stream > 0) {
					r += (84 - r) * stream;
					g += (150 - g) * stream;
					b += (186 - b) * stream;
				}

				// The light: warm where it falls, blue in the shade.
				const flat = LZ;
				let light = lit / flat;
				light = stream > 0.5 ? 1 : light;
				const lift = clamp(sampleLinear(f.relief, u, v) * 9, -0.25, 0.22);
				if (light < 1) {
					const dark = clamp((1 - light) * 0.95);
					r *= 1 - dark * 0.5;
					g *= 1 - dark * 0.45;
					b *= 1 - dark * 0.32;
				} else {
					const bright = clamp((light - 1) * 0.9);
					r += (255 - r) * bright * 0.42;
					g += (250 - g) * bright * 0.4;
					b += (232 - b) * bright * 0.3;
				}
				r *= 1 + lift;
				g *= 1 + lift;
				b *= 1 + lift * 0.9;
				// A dark edge at the waterline.
				const brink = smoothstep(0.7, 0, shore) * 0.25;
				r *= 1 - brink;
				g *= 1 - brink;
				b *= 1 - brink * 0.8;
			}
			rgb[i * 3] = r < 0 ? 0 : r > 255 ? 255 : r;
			rgb[i * 3 + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
			rgb[i * 3 + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
		}
	}
	return rgb;
}
