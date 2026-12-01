// Bridges over the sea, where a heatmap of their own says they stand. That
// picture is the same shape as the world, dark, with one light stroke for
// each bridge, drawn from one shore across to the other.
//
// A stroke is taken as which water is bridged and which way the bridge
// runs, not as its exact ends: each end is moved to the shore nearest it,
// so the bridge starts on dry ground and stops on dry ground. The roads
// between cities then cross by it: see settle.ts.

import sharp from 'sharp';
import type { Building } from './settle.ts';

/** A stroke or a bridge: from one end to the other, in survey cells. */
export interface Span {
	ax: number;
	ay: number;
	bx: number;
	by: number;
}

/** How much lighter than the background a pixel has to be, to be part of a stroke. */
const DRAWN = 60;

/** Reads the strokes of a bridges heatmap, in survey cells. */
export async function readStrokes(file: string, w: number, h: number): Promise<Span[]> {
	// At its own size: made smaller, a line one pixel wide would fade away.
	const { data, info } = await sharp(file, { limitInputPixels: false })
		.flatten({ background: '#000000' })
		.greyscale()
		.raw()
		.toBuffer({ resolveWithObject: true });
	const pw = info.width;
	const ph = info.height;
	const count = new Uint32Array(256);
	for (let i = 0; i < pw * ph; i += 7) count[data[i]]++;
	let paper = 0;
	for (let k = 1; k < 256; k++) if (count[k] > count[paper]) paper = k;
	const floor = paper + DRAWN;

	const strokes: Span[] = [];
	const seen = new Uint8Array(pw * ph);
	for (let start = 0; start < pw * ph; start++) {
		if (data[start] < floor || seen[start]) continue;
		// A stroke is the light pixels that touch, or nearly: a thin line drawn aslant has gaps in it.
		const patch = [start];
		seen[start] = 1;
		for (let k = 0; k < patch.length; k++) {
			const x = patch[k] % pw;
			const y = (patch[k] / pw) | 0;
			for (let ny = Math.max(0, y - 2); ny <= Math.min(ph - 1, y + 2); ny++) {
				for (let nx = Math.max(0, x - 2); nx <= Math.min(pw - 1, x + 2); nx++) {
					const j = ny * pw + nx;
					if (seen[j] || data[j] < floor) continue;
					seen[j] = 1;
					patch.push(j);
				}
			}
		}
		// A speck is not a bridge.
		if (patch.length < 6) continue;
		// The line that fits it best, and how far along that line it reaches each way.
		let sx = 0;
		let sy = 0;
		let sum = 0;
		for (const i of patch) {
			const m = data[i] - paper;
			sx += ((i % pw) + 0.5) * m;
			sy += (((i / pw) | 0) + 0.5) * m;
			sum += m;
		}
		const mx = sx / sum;
		const my = sy / sum;
		let xx = 0;
		let yy = 0;
		let xy = 0;
		for (const i of patch) {
			const m = data[i] - paper;
			const dx = (i % pw) + 0.5 - mx;
			const dy = ((i / pw) | 0) + 0.5 - my;
			xx += dx * dx * m;
			yy += dy * dy * m;
			xy += dx * dy * m;
		}
		const turn = 0.5 * Math.atan2(2 * xy, xx - yy);
		const c = Math.cos(turn);
		const s = Math.sin(turn);
		let lo = Infinity;
		let hi = -Infinity;
		for (const i of patch) {
			const t = ((i % pw) + 0.5 - mx) * c + (((i / pw) | 0) + 0.5 - my) * s;
			lo = Math.min(lo, t);
			hi = Math.max(hi, t);
		}
		const kx = w / pw;
		const ky = h / ph;
		strokes.push({ ax: (mx + c * lo) * kx, ay: (my + s * lo) * ky, bx: (mx + c * hi) * kx, by: (my + s * hi) * ky });
	}
	return strokes;
}

/** How far past a stroke's end the shore is looked for, in cells. */
const SEEK = 12;
/** How far onto the land a bridge comes before it stops. */
const ASHORE = 1.3;

/**
 * The bridge a stroke stands for: the same line, with each end where that
 * line comes ashore. `land` says whether a spot is dry. An end with no
 * shore near it stays where it was drawn.
 */
export function shoreToShore(stroke: Span, land: (x: number, y: number) => boolean): Span {
	const mx = (stroke.ax + stroke.bx) / 2;
	const my = (stroke.ay + stroke.by) / 2;
	const end = (ex: number, ey: number): [number, number] => {
		const half = Math.hypot(ex - mx, ey - my) || 1;
		const ux = (ex - mx) / half;
		const uy = (ey - my) / half;
		let at = half;
		if (land(ex, ey)) {
			// Drawn onto the land: back to where the water starts.
			while (at > 0 && land(mx + ux * (at - 0.25), my + uy * (at - 0.25))) at -= 0.25;
			if (at <= 0) return [ex, ey];
		} else {
			// Drawn short of it: on until the land starts.
			while (at < half + SEEK && !land(mx + ux * at, my + uy * at)) at += 0.25;
			if (at >= half + SEEK) return [ex, ey];
		}
		return [mx + ux * (at + ASHORE), my + uy * (at + ASHORE)];
	};
	const [ax, ay] = end(stroke.ax, stroke.ay);
	const [bx, by] = end(stroke.bx, stroke.by);
	return { ax, ay, bx, by };
}

/** Half the width of a bridge's deck, in cells: a road and a wall each side of it. */
const DECK = 0.42;
/** About how far one pier stands from the next. */
const PIERS = 3.2;

/**
 * A bridge as the town's painter draws things: a long flat deck of stone,
 * and under it a row of piers that stand out a little on both sides.
 */
export function bridgeParts(bridge: Span): Building[] {
	const long = Math.hypot(bridge.bx - bridge.ax, bridge.by - bridge.ay) || 1;
	const c = (bridge.bx - bridge.ax) / long;
	const s = (bridge.by - bridge.ay) / long;
	const parts: Building[] = [];
	const arches = Math.max(1, Math.round(long / PIERS));
	for (let k = 1; k < arches; k++) {
		const t = (k / arches) * long;
		parts.push({ x: bridge.ax + c * t, y: bridge.ay + s * t, hl: 0.27, hw: DECK + 0.26, c, s, tall: 0.3, r: 150, g: 145, b: 137, round: false, flat: true, sun: 0.95 });
	}
	parts.push({ x: (bridge.ax + bridge.bx) / 2, y: (bridge.ay + bridge.by) / 2, hl: long / 2, hw: DECK, c, s, tall: 0.45, r: 192, g: 185, b: 172, round: false, flat: true, sun: 0.95 });
	return parts;
}
