// Paints a window of the Underdark as paint.ts paints the surface: seen
// from straight above with the roof of rock taken off, lit from the
// north-west so that every cave reads as a hollow, and coloured by what the
// stone is like there. Cold stone is bare and grey. Warm stone is alive:
// carpets of moss, groves of great fungus, glowing seams in the rock
// itself. Where the stone is wrong, nothing that grows is a healthy colour.

import { cells, clamp, fbm, noise, patchwork, ridged, sample, sampleLinear, smoothstep, type Grid } from './fields.ts';
import { Q, type Block, type Deep } from './deep.ts';

export interface Window {
	/** The window, in survey cells. */
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	/** The picture, in pixels. */
	width: number;
	height: number;
	seed: number;
}

// The light on the ground, as on the surface.
const LX = -0.56;
const LY = -0.6;
const LZ = 0.57;
const STEEP = 80;
/** How high the rock stands above a cave's floor, in the heights the surface uses. */
const WALL = 0.05;
// The light on what is built: a little lower, to throw shadows.
const BX = -0.682;
const BY = -0.731;

/** A wall or a shore, with the small bays and points the worked-out one doesn't have. `fine` is the smallest worth drawing. */
function edgeAt(g: Grid, u: number, v: number, seed: number, fine: number): number {
	let d = sample(g, u, v);
	if (d > -5 && d < 5) {
		d += 0.34 * fbm(u / 5.5, v / 5.5, seed, 3);
		let wave = 1.5;
		let amp = 0.17;
		let k = 0;
		while (wave > fine * 2.5 && k < 3) {
			d += amp * noise(u / wave, v / wave, seed + 3 + k);
			wave /= 2.1;
			amp /= 2;
			k++;
		}
	}
	return d;
}

// Still water, shallow to deep: how far from the shore in cells, and the colour there.
const POOL: [number, number, number, number][] = [
	[0, 84, 160, 160],
	[1.1, 56, 124, 140],
	[3.5, 36, 92, 122],
	[10, 20, 54, 90],
	[30, 12, 30, 58],
	[90, 8, 18, 40]
];

// What is grown in the fields round a city: fungus of one sort or another, each sort its own colour.
const CROPS: [number, number, number][] = [
	[98, 164, 152],
	[130, 112, 176],
	[74, 136, 160],
	[166, 156, 190],
	[66, 120, 114],
	[188, 176, 132],
	[108, 94, 146],
	[90, 156, 124]
];

// The caps of the great fungus, by the sort of grove: three sorts, four shades of each.
const CAPS: [number, number, number][][] = [
	[
		[78, 190, 184],
		[60, 160, 168],
		[110, 208, 190],
		[92, 176, 206]
	],
	[
		[150, 108, 198],
		[126, 92, 176],
		[176, 126, 210],
		[196, 150, 214]
	],
	[
		[214, 164, 96],
		[196, 140, 84],
		[222, 196, 132],
		[214, 208, 186]
	]
];

export function paintDeep(d: Deep, view: Window): Uint8Array {
	const { width, height, seed } = view;
	const s = (view.x1 - view.x0) / width;
	const sv = (view.y1 - view.y0) / height;
	const k = 1 / s;
	const n = width * height;

	// How built-up a spot is and whose ground it is, and how much it is tilled.
	const tone = new Float32Array(3);
	const peopled = (u: number, v: number): number => {
		let most = 0;
		for (const seat of d.seats) {
			const far = Math.hypot(u - seat.x, v - seat.y);
			if (far > seat.radius * 1.2) continue;
			const here = smoothstep(seat.radius * 1.03, seat.radius * 0.97, far);
			if (here > most) {
				most = here;
				tone[0] = seat.r;
				tone[1] = seat.g;
				tone[2] = seat.b;
			}
		}
		return most;
	};
	// Whose cavern a spot is in, and how far into it: the place's own colour goes into `glow`.
	const glow = new Float32Array(3);
	const homeAt = (u: number, v: number, from: number, to: number, beyond = 0): number => {
		let most = 0;
		for (const seat of d.seats) {
			if (!seat.cavern || !seat.glow) continue;
			const far = Math.hypot(u - seat.x, v - seat.y);
			if (far > seat.cavern * from + beyond) continue;
			const here = smoothstep(seat.cavern * from + beyond, seat.cavern * to, far);
			if (here > most) {
				most = here;
				glow[0] = seat.glow[0];
				glow[1] = seat.glow[1];
				glow[2] = seat.glow[2];
			}
		}
		return most;
	};
	// The temple under it all and the pillars that rise from it, seen through the rock from a long way above:
	// how plainly a spot shows a line of it, with the line's colour in `ghost`.
	const T = d.temple;
	const ghost = new Float32Array(3);
	let axisX = 1;
	let axisY = 0;
	if (T) {
		// The two who are held there lie side by side, the one the pillars rise from on the side they lean to.
		let sumX = 0;
		let sumY = 0;
		for (let j = 0; j + 1 < T.tops.length; j += 2) {
			const len = Math.hypot(T.tops[j] - T.x, T.tops[j + 1] - T.y);
			if (len < T.r) continue;
			sumX += (T.tops[j] - T.x) / len;
			sumY += (T.tops[j + 1] - T.y) / len;
		}
		const len = Math.hypot(sumX, sumY) || 1;
		axisX = sumX / len || 1;
		axisY = sumY / len;
	}
	const stroke = (off: number, wide: number) => smoothstep(wide, wide * 0.3, Math.abs(off));
	const deepAt = (u: number, v: number): number => {
		if (!T || T.show <= 0) return 0;
		ghost[0] = 168;
		ghost[1] = 198;
		ghost[2] = 255;
		let most = 0;
		const dx = u - T.x;
		const dy = v - T.y;
		const far = Math.hypot(dx, dy);
		const R = T.r;
		if (far < R + 3) {
			// Its outer wall, a colonnade within that, and a court of two squares.
			most = Math.max(stroke(far - R, 2), 0.75 * stroke(far - R * 0.84, 1.2), far < R ? 0.1 : 0);
			if (far > R * 0.84 && far < R) {
				const turn = (Math.atan2(dy, dx) / (Math.PI * 2)) * 72;
				most = Math.max(most, 0.5 * stroke((turn - Math.round(turn)) * ((Math.PI * 2 * far) / 72), 0.7));
			}
			if (far < R * 0.84) {
				const ax = Math.abs(dx);
				const ay = Math.abs(dy);
				most = Math.max(most, 0.5 * stroke(Math.max(ax, ay) - R * 0.594, 0.9), 0.5 * stroke((ax + ay) / Math.SQRT2 - R * 0.594, 0.9));
				// The two cells, each a ring within a ring, and where they overlap the place they were sealed.
				for (const side of [1, -1]) {
					const from = Math.hypot(dx - side * axisX * R * 0.215, dy - side * axisY * R * 0.215);
					const cell = Math.max(stroke(from - R * 0.3, 1.2), 0.7 * stroke(from - R * 0.16, 0.9), from < R * 0.3 ? 0.16 : 0);
					if (cell > most) {
						most = cell;
						ghost[0] = side > 0 ? 238 : 124;
						ghost[1] = side > 0 ? 222 : 216;
						ghost[2] = side > 0 ? 168 : 170;
					}
				}
			}
		}
		for (let j = 0; j + 1 < T.tops.length; j += 2) {
			const px = T.tops[j] - T.x;
			const py = T.tops[j + 1] - T.y;
			const len = Math.hypot(px, py);
			let here: number;
			if (len < R) {
				// One rises straight, and is seen end on.
				here = Math.max(stroke(far - 6.5, 1.4), far < 6.5 ? 0.4 : 0);
			} else {
				// The rest lean away to where they break the surface, thinner and fainter as they climb.
				const t = clamp((dx * px + dy * py) / (len * len));
				const off = Math.hypot(dx - px * t, dy - py * t);
				const half = 8 - 4.5 * t;
				if (off > half + 2) continue;
				here = (1 - 0.7 * t) * smoothstep(1, 0.93, t) * smoothstep(R * 0.48, R * 0.56, far) * Math.max(stroke(off - half, 1.3), off < half ? 0.3 : 0);
			}
			if (here > most) {
				most = here;
				ghost[0] = 168;
				ghost[1] = 198;
				ghost[2] = 255;
			}
		}
		return most * T.show;
	};
	const tilledAt = (u: number, v: number): number => {
		let most = 0;
		for (const seat of d.seats) {
			if (!seat.fields) continue;
			const far = Math.hypot(u - seat.x, v - seat.y) - seat.radius;
			if (far > seat.fields) continue;
			most = Math.max(most, smoothstep(seat.fields, seat.fields * 0.35, far) * smoothstep(-seat.radius * 0.12, 2, far));
		}
		return most;
	};

	// First the lie of it: where the walls are, where the water, how the floor rises, what grows.
	const wallAt = new Float32Array(n);
	const shoreAt = new Float32Array(n).fill(-9);
	const ground = new Float32Array(n);
	const grown = new Uint8Array(n);
	const alive = new Uint8Array(n);
	const tilled = new Uint8Array(n);
	const trodden = new Uint8Array(n);
	for (let y = 0; y < height; y++) {
		const v = view.y0 + (y + 0.5) * sv;
		for (let x = 0; x < width; x++) {
			const u = view.x0 + (x + 0.5) * s;
			const i = y * width + x;
			const open = edgeAt(d.cave, u, v, seed + 40, s);
			wallAt[i] = open;
			if (open <= 0) {
				// The rock is shown cut across, and the cut is rough: crags, and the grain of the stone.
				ground[i] = WALL + 0.0075 * ridged(u / 52, v / 52, seed + 54, 3) + 0.003 * fbm(u / 8.5, v / 8.5, seed + 50, 3) + (s < 0.7 ? 0.0011 * noise(u / 1.6, v / 1.6, seed + 55) : 0);
				continue;
			}
			const wet = sample(d.water, u, v);
			const shore = wet > -5 ? edgeAt(d.water, u, v, seed + 44, s) : wet;
			shoreAt[i] = shore;
			if (shore > 0) continue;
			const heat = sampleLinear(d.warm, u / Q, v / Q);
			const hot = sampleLinear(d.fire, u / Q, v / Q);
			const built = peopled(u, v);
			const fields = built < 0.98 ? tilledAt(u, v) : 0;
			// The floor: swells, rubble, and the foot of the wall.
			let level = 0.011 * fbm(u / 36, v / 36, seed + 51, 4) + 0.0035 * fbm(u / 3.2, v / 3.2, seed + 52, 3) * (1 - 0.8 * built);
			level += WALL * Math.pow(1 - clamp(open / 2.3), 2.2);
			// A shore slopes down to its water.
			level -= 0.004 * smoothstep(-3, 0, shore);
			const patchy = 0.5 * fbm(u / 60, v / 60, seed + 70, 3) + 0.25 * fbm(u / 13, v / 13, seed + 71, 2);
			const life = smoothstep(0.16, 0.55, heat + 0.35 * patchy) * (1 - smoothstep(0.25, 0.6, hot));
			let grove =
				smoothstep(0.5, 0.66, heat * 0.85 + 0.55 * fbm(u / 38, v / 38, seed + 72, 3) + 0.08 * fbm(u / 7, v / 7, seed + 73, 2)) *
				smoothstep(0.7, 2.2, open) *
				(1 - built) *
				(1 - smoothstep(0.02, 0.2, fields)) *
				(1 - smoothstep(0.25, 0.6, hot));
			if (grove > 0.02) {
				// The caps, as bumps for the light to catch.
				const caps = 1 - cells(u / 1.9, v / 1.9, seed + 80);
				const caps2 = s < 0.3 ? 1 - cells(u / 0.7, v / 0.7, seed + 81) : 0.5;
				level += grove * (0.0046 * caps + 0.0013 * caps2 + 0.002);
			} else {
				grove = 0;
				// Where nothing grows, the floor is all teeth.
				const spike = Math.max(0, 0.36 - cells(u / 2.4, v / 2.4, seed + 82)) * (1 - life) * (1 - built) * smoothstep(0, 0.3, fbm(u / 40, v / 40, seed + 83, 2) + 0.1);
				level += 0.05 * spike * spike;
			}
			grown[i] = Math.round(grove * 255);
			alive[i] = Math.round(life * 255);
			tilled[i] = Math.round(fields * 255);
			trodden[i] = Math.round(built * 255);
			ground[i] = level;
		}
	}

	// Streams, as a sheet of how much of each pixel they cover.
	const stream = new Float32Array(n);
	for (const { points } of d.streams) {
		for (let j = 0; j + 5 < points.length; j += 3) {
			const ax = (points[j] - view.x0) * k;
			const ay = (points[j + 1] - view.y0) * k;
			const bx = (points[j + 3] - view.x0) * k;
			const by = (points[j + 4] - view.y0) * k;
			const ra = Math.max(0.8, points[j + 2] * k);
			const rb = Math.max(0.8, points[j + 5] * k);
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
					const cover = clamp(ra + (rb - ra) * t - Math.hypot(x + 0.5 - ax - dx * t, y + 0.5 - ay - dy * t) + 0.5);
					const i = y * width + x;
					if (cover > stream[i]) stream[i] = cover;
				}
			}
		}
	}

	// Then the colours.
	const rgb = new Uint8Array(n * 3);
	const plot = new Float32Array(2);
	for (let y = 0; y < height; y++) {
		const v = view.y0 + (y + 0.5) * sv;
		for (let x = 0; x < width; x++) {
			const u = view.x0 + (x + 0.5) * s;
			const i = y * width + x;
			const open = wallAt[i];
			const heat = sampleLinear(d.warm, u / Q, v / Q);
			const bad = sampleLinear(d.wrong, u / Q, v / Q);
			const hot = sampleLinear(d.fire, u / Q, v / Q);
			const land = sampleLinear(d.above, u / Q, v / Q);
			const way = sampleLinear(d.known, u / Q, v / Q);
			const mottle = fbm(u / 85, v / 85, seed + 100, 4);
			const speck = fbm(u / 7, v / 7, seed + 101, 3);
			let r: number;
			let g: number;
			let b: number;
			// What gives off its own light, which no shadow dims.
			let er = 0;
			let eg = 0;
			let eb = 0;
			let shaded = 1;

			if (open <= 0) {
				// Solid rock: a shade browner under the land, bluer and darker under the sea.
				const depth = -open;
				// The coasts above show through as a change in the stone, and a faint line where the sea begins.
				const over = sampleLinear(d.coast, u, v);
				const dry = smoothstep(-1.4, 1.4, over);
				r = 34 + 9 * dry + 4 * mottle + 4 * speck;
				g = 34 + 5 * dry + 4 * mottle + 4 * speck;
				b = 46 - 5 * dry + 4 * mottle + 4 * speck;
				const trace = smoothstep(1.15, 0.3, Math.abs(over)) * 10;
				r += trace;
				g += trace;
				b += trace;
				const far = smoothstep(1.5, 50, depth);
				r *= 1 - 0.2 * far;
				g *= 1 - 0.2 * far;
				b *= 1 - 0.18 * far;
				// The cut edge of the rock is paler: it outlines every cave, and the caves on the known ways most.
				const rim = smoothstep(1.9, 0, depth);
				const edge = 15 + 30 * way;
				r += edge * rim;
				g += edge * rim;
				b += edge * rim;
				shaded = 0.5;
				const under = deepAt(u, v);
				if (under > 0) {
					const amount = 0.15 * under * (1 - 0.6 * rim);
					er += ghost[0] * amount;
					eg += ghost[1] * amount;
					eb += ghost[2] * amount;
				}
				// The rock round a place where people live takes the colour of its lights.
				const home = homeAt(u, v, 1.45, 0.9, 42);
				if (home > 0) {
					const amount = home * home * (0.1 + 0.3 * rim);
					er += glow[0] * amount;
					eg += glow[1] * amount;
					eb += glow[2] * amount;
				}
				if (heat > 0.04 || hot > 0.04 || bad > 0.04) {
					// Seams in the stone, which glow where it is warm.
					// Warm stone has a glow of its own, faint and even.
					const warmth = heat * heat * 0.075;
					er += 22 * warmth;
					eg += 150 * warmth;
					eb += 172 * warmth;
					const burn = hot * hot * (0.85 * smoothstep(0.95, 0.992, 1 - Math.abs(fbm(u / 19 + 0.5 * mottle, v / 19, seed + 143, 3))) * smoothstep(-0.1, 0.3, fbm(u / 40, v / 40, seed + 154, 2)) + 0.14);
					er += 250 * burn;
					eg += 104 * burn;
					eb += 26 * burn;
					if (bad > 0.04) {
						const stain = bad * (0.55 + 0.45 * fbm(u / 15, v / 15, seed + 141, 2));
						r += (30 - r) * 0.5 * stain;
						g += (20 - g) * 0.6 * stain;
						b += (40 - b) * 0.4 * stain;
						// It creeps out of the caves into the rock round them.
						const tendril = smoothstep(0.95, 0.99, 1 - Math.abs(fbm(u / 11, v / 11, seed + 142, 3))) * bad * smoothstep(16, 2, depth) * smoothstep(-0.15, 0.2, fbm(u / 27, v / 27, seed + 149, 2));
						er += 60 * tendril;
						eg += 84 * tendril;
						eb += 66 * tendril;
					}
				}
			} else if (shoreAt[i] > 0) {
				const depth = shoreAt[i];
				const fiery = smoothstep(0.34, 0.5, hot);
				let p = 1;
				while (p < POOL.length - 1 && POOL[p][0] < depth) p++;
				const lo = POOL[p - 1];
				const hi = POOL[p];
				const t = clamp((depth - lo[0]) / (hi[0] - lo[0]));
				r = lo[1] + (hi[1] - lo[1]) * t;
				g = lo[2] + (hi[2] - lo[2]) * t;
				b = lo[3] + (hi[3] - lo[3]) * t;
				// Away from the warm stone water is only water: darker, and it gives off no light.
				const chill = 1 - smoothstep(0.05, 0.45, heat);
				r *= 1 - 0.46 * chill;
				g *= 1 - 0.38 * chill;
				b *= 1 - 0.22 * chill;
				const ripple = fbm(u / 26, v / 18, seed + 92, 3) * 5 + noise(u / 2.6, v / 1.9, seed + 93) * 2;
				r += ripple;
				g += ripple;
				b += ripple;
				// Warm water glows along its shores; wrong water gives nothing back.
				const lit = heat * smoothstep(2.4, 0, depth);
				er += 16 * lit;
				eg += 54 * lit;
				eb += 44 * lit;
				const dead = smoothstep(0.25, 0.7, bad);
				r += (10 - r) * 0.8 * dead;
				g += (16 - g) * 0.7 * dead;
				b += (14 - b) * 0.8 * dead;
				eg += 30 * dead * smoothstep(1.2, 0, depth);
				const surf = smoothstep(0.5, 0, depth);
				r += surf * (34 - 16 * chill);
				g += surf * (30 - 12 * chill);
				b += surf * (26 - 8 * chill);
				shaded = 0;
				const aside = 1 - 0.3 * (1 - way);
				r *= aside;
				g *= aside;
				b *= aside;
				if (fiery > 0) {
					// A lake of fire: bright where it wells up, crusted over where it has stood.
					const drift = fbm(u / 9, v / 9, seed + 150, 3);
					patchwork(u / 3.4 + drift * 0.7, v / 3.4 - drift * 0.5, seed + 151, plot);
					// Where it has stood it has skinned over in plates, and the fire shows in the cracks between them.
					const stood = smoothstep(-0.14, 0.2, fbm(u / 24, v / 24, seed + 152, 3) + 0.25 * (plot[0] - 0.5)) * smoothstep(0.2, 1.6, depth);
					const crust = stood * smoothstep(0.03, 0.11, plot[1]) * (0.86 + 0.14 * plot[0]);
					const well = 0.5 + 0.5 * fbm(u / 13, v / 13, seed + 153, 2);
					const fr = 255 + (62 - 255) * crust;
					const fg = 146 + 74 * well + (32 - 146 - 74 * well) * crust;
					const fb = 38 + 52 * well + (28 - 38 - 52 * well) * crust;
					r += (fr - r) * fiery;
					g += (fg - g) * fiery;
					b += (fb - b) * fiery;
					er *= 1 - fiery;
					eg *= 1 - fiery;
					eb *= 1 - fiery;
				}
			} else {
				// The floor of a cave. Bare stone first: greyer and wetter under the sea.
				const damp = 1 - land;
				r = 116 + 12 * mottle + 10 * speck - 18 * damp;
				g = 109 + 11 * mottle + 10 * speck - 9 * damp;
				b = 104 + 10 * mottle + 9 * speck + 6 * damp;
				const life = alive[i] / 255;
				const cover = grown[i] / 255;
				// What grows wild is one colour, greener here and bluer there. Violet is the drow's, and red the forges'.
				const sort = fbm(u / 150, v / 150, seed + 104, 2);
				if (life > 0) {
					// Moss and lichen on the warm stone, faintly alight.
					const cr = 62 + 14 * sort;
					const cg = 132 + 8 * sort;
					const cb = 122 - 20 * sort;
					// It grows in patches, and the stone shows between them.
					const amount = life * 0.86 * smoothstep(-0.34, 0.16, fbm(u / 8, v / 8, seed + 105, 3) + 0.6 * (life - 0.55));
					r += (cr + 9 * speck - r) * amount;
					g += (cg + 9 * speck - g) * amount;
					b += (cb + 7 * speck - b) * amount;
					er += cr * 0.05 * amount;
					eg += cg * 0.05 * amount;
					eb += cb * 0.05 * amount;
				}

				// Fields round the cities: parishes of long beds, each bed its own crop.
				const felt = tilled[i] / 255;
				if (felt > 0.01) {
					const near = smoothstep(0.02, 0.5, felt * (1 + 0.5 * fbm(u / 30, v / 30, seed + 120, 3)));
					const tame = smoothstep(1.3, 2.6, open) * (1 - trodden[i] / 255);
					if (tame > 0.01 && near > 0) {
						patchwork(u / 22, v / 22, seed + 121, plot);
						const parish = plot[0];
						const bound = plot[1] * 22;
						const turn = parish * Math.PI;
						const along = u * Math.cos(turn) + v * Math.sin(turn);
						const across = -u * Math.sin(turn) + v * Math.cos(turn);
						patchwork(along / 5.5, across / 2.5, seed + 122 + Math.floor(parish * 997), plot);
						const crop = CROPS[Math.floor(plot[0] * 7.999)];
						const fade = 0.56 + 0.14 * ((plot[0] * 61) % 1);
						const rows = s < 0.3 ? 5 * Math.sin(across * 9) : 0;
						const sown = (plot[0] * 173.3) % 1 < near * 0.9 ? 1 : 0;
						const amount = tame * 0.8 * sown;
						// Beds of fungus are dull things next to what grows wild: the colour is in the caps, and those are picked.
						const shade = 0.9 + 0.2 * fade;
						r += ((86 + (crop[0] - 116) * 0.22) * shade + rows + 5 * speck - r) * amount;
						g += ((112 + (crop[1] - 139) * 0.22) * shade + rows + 5 * speck - g) * amount;
						b += ((116 + (crop[2] - 149) * 0.22) * shade + rows + 4 * speck - b) * amount;
						const ditch = Math.max(smoothstep(0.2, 0.06, plot[1] * 2.5), smoothstep(0.3, 0.1, bound) * near) * tame * sown * (s < 0.4 ? 0.34 : 0.18);
						r += (58 - r) * ditch;
						g += (62 - g) * ditch;
						b += (76 - b) * ditch;
					}
				}

				// Groves of the great fungus, every cap its own shade.
				if (cover > 0) {
					patchwork(u / 1.9, v / 1.9, seed + 80, plot);
					// A few pale caps among the rest.
					const stray = plot[0] > 0.955 ? CAPS[2] : CAPS[0];
					const cap = stray[Math.floor(((plot[0] * 37) % 1) * 3.999)];
					const round = smoothstep(0, 0.12, plot[1]);
					const shadeOf = 0.5 + 0.42 * round;
					r += (cap[0] * shadeOf - r) * cover;
					g += (cap[1] * shadeOf - g) * cover;
					b += (cap[2] * shadeOf - b) * cover;
					const lit = 0.09 * cover * round;
					er += cap[0] * lit;
					eg += cap[1] * lit;
					eb += cap[2] * lit;
				}

				// Wrong stone: dark and slick, with pale things growing through it.
				if (bad > 0.05) {
					const amount = smoothstep(0.22, 0.65, bad + 0.25 * fbm(u / 24, v / 24, seed + 144, 3));
					r += (50 - r) * 0.82 * amount;
					g += (40 - g) * 0.82 * amount;
					b += (62 - b) * 0.78 * amount;
					const tendril = smoothstep(0.9, 0.985, 1 - Math.abs(fbm(u / 8, v / 8, seed + 145, 3))) * amount;
					r += (176 - r) * tendril;
					g += (196 - g) * tendril;
					b += (158 - b) * tendril;
					const eye = smoothstep(0.1, 0.03, cells(u / 3.4, v / 3.4, seed + 146)) * amount;
					er += 220 * eye + 26 * tendril;
					eg += 60 * eye + 40 * tendril;
					eb += 180 * eye + 26 * tendril;
				}

				// Near a volcano's roots: black rock, cracked, with the fire showing through.
				const scorch = smoothstep(0.2, 0.55, hot);
				if (scorch > 0) {
					r += (58 - r) * 0.85 * scorch;
					g += (50 - g) * 0.85 * scorch;
					b += (50 - b) * 0.85 * scorch;
					const crack = smoothstep(0.9, 0.985, 1 - Math.abs(fbm(u / 6, v / 6, seed + 147, 3))) * scorch * hot;
					er += 255 * crack;
					eg += 120 * crack;
					eb += 30 * crack;
				}

				// Crystals in the cold caves, catching what light there is.
				if (life < 0.25 && scorch < 0.2) {
					const bed = smoothstep(0.18, 0.4, fbm(u / 46, v / 46, seed + 160, 2)) * (1 - life * 4);
					if (bed > 0) {
						const spark = smoothstep(0.13, 0.03, cells(u / 1.25, v / 1.25, seed + 161)) * bed;
						er += 120 * spark;
						eg += 170 * spark;
						eb += 210 * spark;
						r += (150 - r) * 0.3 * bed * smoothstep(0.3, 0.1, cells(u / 1.25, v / 1.25, seed + 161));
						g += (170 - g) * 0.3 * bed * smoothstep(0.3, 0.1, cells(u / 1.25, v / 1.25, seed + 161));
						b += (196 - b) * 0.3 * bed * smoothstep(0.3, 0.1, cells(u / 1.25, v / 1.25, seed + 161));
					}
				}

				// Trodden floor among houses.
				const built = trodden[i] / 255;
				if (built > 0) {
					peopled(u, v);
					const amount = built * 0.8 * (1 - 0.6 * cover);
					r += (tone[0] + 7 * speck - r) * amount;
					g += (tone[1] + 7 * speck - g) * amount;
					b += (tone[2] + 6 * speck - b) * amount;
				}

				// Streams.
				const run = stream[i];
				if (run > 0) {
					const chill = 1 - smoothstep(0.05, 0.45, heat);
					r += (70 - 24 * chill - r) * run * 0.9;
					g += (150 - 38 * chill - g) * run * 0.9;
					b += (160 - 22 * chill - b) * run * 0.9;
					if (run > 0.5) shaded = 0;
				}
				// Where people live it is never dark, and everything there has the colour of their lights.
				const home = homeAt(u, v, 1.3, 1);
				if (home > 0) {
					r += (r * 0.84 + glow[0] * 0.2 - r) * home;
					g += (g * 0.84 + glow[1] * 0.2 - g) * home;
					b += (b * 0.84 + glow[2] * 0.2 - b) * home;
				}
				// Away from the warm stone a cave is a dimmer place, and off the known ways dimmer still.
				const off = (1 - way) * (1 - home);
				const dim = (0.74 + 0.26 * Math.max(home, smoothstep(0.03, 0.5, heat + 0.6 * hot))) * (1 - 0.32 * off);
				const grey = (r + g + b) / 3;
				r = (r + (grey - r) * 0.45 * off) * dim;
				g = (g + (grey - g) * 0.45 * off) * dim;
				b = (b + (grey - b) * 0.45 * off) * dim;
				er *= 1 - 0.65 * off;
				eg *= 1 - 0.65 * off;
				eb *= 1 - 0.65 * off;
			}

			if (shaded > 0) {
				const xl = x > 0 ? i - 1 : i;
				const xr = x < width - 1 ? i + 1 : i;
				const yu = y > 0 ? i - width : i;
				const yd = y < height - 1 ? i + width : i;
				const gx = (ground[xr] - ground[xl]) / ((xr - xl) * s || s);
				const gy = (ground[yd] - ground[yu]) / (((yd - yu) / width) * sv || sv);
				const nx = -gx * STEEP;
				const ny = -gy * STEEP;
				const light = ((nx * LX + ny * LY + LZ) / Math.sqrt(nx * nx + ny * ny + 1) / LZ - 1) * shaded + 1;
				if (light < 1) {
					const dark = clamp((1 - light) * 0.95);
					r *= 1 - dark * 0.52;
					g *= 1 - dark * 0.5;
					b *= 1 - dark * 0.4;
				} else {
					const bright = clamp((light - 1) * 0.9);
					r += (236 - r) * bright * 0.4;
					g += (232 - g) * bright * 0.4;
					b += (240 - b) * bright * 0.36;
				}
			}
			r += er;
			g += eg;
			b += eb;
			rgb[i * 3] = r < 0 ? 0 : r > 255 ? 255 : r;
			rgb[i * 3 + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
			rgb[i * 3 + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
		}
	}

	drawWorks(rgb, d, view, wallAt);
	return rgb;
}

/** Draws roads, yards, shadows, roofs and lights over a painted view, as settle.ts draws a town. */
function drawWorks(rgb: Uint8Array, d: Deep, view: Window, wallAt: Float32Array) {
	const { width, height } = view;
	const s = (view.x1 - view.x0) / width;
	const k = 1 / s;
	const n = width * height;
	const fine = k >= 3;

	// Roads and lanes: each pixel keeps whichever covers it most. They lie on the floor, never on the rock.
	const lane = new Uint8Array(n);
	const whose = new Uint16Array(n);
	d.ways.forEach((way, index) => {
		const half = Math.max(0.5, way.half * k);
		const p = way.points;
		for (let j = 0; j + 3 < p.length; j += 2) {
			const ax = (p[j] - view.x0) * k;
			const ay = (p[j + 1] - view.y0) * k;
			const bx = (p[j + 2] - view.x0) * k;
			const by = (p[j + 3] - view.y0) * k;
			const reach = half + 1;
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
					const i = y * width + x;
					if (wallAt[i] <= 0.3) continue;
					const t = clamp(((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / len2);
					const cover = Math.round(clamp(half - Math.hypot(x + 0.5 - ax - dx * t, y + 0.5 - ay - dy * t) + 0.5) * 255 * way.solid);
					if (cover > lane[i]) {
						lane[i] = cover;
						whose[i] = index;
					}
				}
			}
		}
	});
	for (let i = 0; i < n; i++) {
		if (!lane[i]) continue;
		const way = d.ways[whose[i]];
		// A lane in the shade of a wall is in the shade too.
		const lit = clamp(0.5 + (0.5 * (rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2])) / 330, 0.62, 1.1);
		const a = lane[i] / 255;
		rgb[i * 3] += (way.r * lit - rgb[i * 3]) * a;
		rgb[i * 3 + 1] += (way.g * lit - rgb[i * 3 + 1]) * a;
		rgb[i * 3 + 2] += (way.b * lit - rgb[i * 3 + 2]) * a;
	}

	const seen = (b: { x: number; y: number; hl: number; hw: number }) => {
		const reach = 6 + Math.max(b.hl, b.hw);
		return b.x > view.x0 - reach && b.x < view.x1 + reach && b.y > view.y0 - reach && b.y < view.y1 + reach;
	};
	const visible = d.blocks.filter(seen);

	// How much of a pixel a shape covers, and where in the shape the pixel is.
	const stamp = (b: Omit<Block, 'r' | 'g' | 'b' | 'flat' | 'tall'>, ox: number, oy: number, each: (i: number, cover: number, along: number, across: number, edge: number) => void) => {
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

	// Yards go down first, with their walls.
	for (const p of d.yards) {
		if (!seen(p)) continue;
		const rim = Math.max(1.2, 0.13 * k);
		stamp({ ...p, round: false }, 0, 0, (i, cover, _along, _across, edge) => {
			const wall = p.wall && edge < rim;
			const a = cover * 0.93;
			rgb[i * 3] += ((wall ? p.r * 0.56 : p.r) - rgb[i * 3]) * a;
			rgb[i * 3 + 1] += ((wall ? p.g * 0.56 : p.g) - rgb[i * 3 + 1]) * a;
			rgb[i * 3 + 2] += ((wall ? p.b * 0.6 : p.b) - rgb[i * 3 + 2]) * a;
		});
	}

	// Shadows, laid down together so that two of them don't make the floor twice as dark.
	const shade = new Uint8Array(n);
	for (const b of visible) {
		const far = b.tall * k;
		if (far < 0.35) continue;
		for (const step of far > 2.5 ? [0.33, 0.66, 1] : [0.5, 1]) {
			stamp(b, -BX * far * step, -BY * far * step, (i, cover) => {
				const c = Math.round(cover * 255);
				if (c > shade[i]) shade[i] = c;
			});
		}
	}
	for (let i = 0; i < n; i++) {
		if (!shade[i]) continue;
		const a = shade[i] / 255;
		rgb[i * 3] *= 1 - 0.46 * a;
		rgb[i * 3 + 1] *= 1 - 0.44 * a;
		rgb[i * 3 + 2] *= 1 - 0.36 * a;
	}

	// Roofs: a ridge down the middle, one side to the light and one away from it.
	for (const b of visible) {
		const facing = -b.s * BX + b.c * BY;
		stamp(b, 0, 0, (i, soft, along, across, edge) => {
			const cover = clamp((soft - 0.5) * 2.5 + 0.5);
			if (cover <= 0) return;
			let lit: number;
			if (b.flat) lit = 1.03;
			else if (b.round) {
				const out = Math.hypot(along, across);
				lit = 1 + 0.3 * (along * BX + across * BY) + (fine ? 0.1 * (1 - out) : 0);
			} else {
				lit = 1 + 0.26 * facing * (across > 0 ? 1 : -1);
				if (fine && (1 - Math.abs(along)) * b.hl < (1 - Math.abs(across)) * b.hw) {
					lit = 1 + 0.26 * (b.c * BX + b.s * BY) * (along > 0 ? 1 : -1);
				}
			}
			if (fine && edge < 0.9 && b.tall > 0) lit *= 0.8;
			rgb[i * 3] += (clamp(b.r * lit, 0, 255) - rgb[i * 3]) * cover;
			rgb[i * 3 + 1] += (clamp(b.g * lit, 0, 255) - rgb[i * 3 + 1]) * cover;
			rgb[i * 3 + 2] += (clamp(b.b * lit, 0, 255) - rgb[i * 3 + 2]) * cover;
		});
	}

	// Lights last: each brightens what is round it and tints it its own colour. Rock takes little of it.
	for (const light of d.lights) {
		const cx = (light.x - view.x0) * k;
		const cy = (light.y - view.y0) * k;
		const reach = light.reach * k;
		if (cx < -reach || cy < -reach || cx > width + reach || cy > height + reach) continue;
		const minX = Math.max(0, Math.floor(cx - reach));
		const maxX = Math.min(width - 1, Math.ceil(cx + reach));
		const minY = Math.max(0, Math.floor(cy - reach));
		const maxY = Math.min(height - 1, Math.ceil(cy + reach));
		for (let y = minY; y <= maxY; y++) {
			for (let x = minX; x <= maxX; x++) {
				const far = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / reach;
				if (far >= 1) continue;
				const i = y * width + x;
				const fall = (1 - far) * (1 - far);
				const amount = light.power * fall * (wallAt[i] > 0 ? 1 : 0.3);
				for (let c = 0; c < 3; c++) {
					const tint = c === 0 ? light.r : c === 1 ? light.g : light.b;
					const now = rgb[i * 3 + c];
					const lit = now * (1 + 0.5 * amount * (tint / 255)) + tint * 0.3 * amount;
					rgb[i * 3 + c] = lit > 255 ? 255 : lit;
				}
			}
		}
	}
}
