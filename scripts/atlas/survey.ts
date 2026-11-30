// Reads an existing map picture for what is where: which pixels are land,
// and where its mountains, forests, jungle, sand and lakes were drawn. The
// redraw is built on these, so the coastlines stay where they were and
// every region already traced on the old picture still fits the new one.

import sharp from 'sharp';
import { blur, grid, signedDistance, type Grid } from './fields.ts';

export interface Survey {
	w: number;
	h: number;
	/** Distance to the coast in cells: positive on land, negative at sea. Lakes count as land. */
	coast: Grid;
	/** Distance to the shore of the nearest lake: positive inside one. */
	lake: Grid;
	/** 0..1 each: how much of the old picture around here was drawn as that. */
	mountains: Grid;
	forest: Grid;
	jungle: Grid;
	sand: Grid;
}

/** Marks every cell that can be reached from the border through cells where `open` is set. */
function fromBorder(open: Uint8Array, w: number, h: number): Uint8Array {
	const seen = new Uint8Array(w * h);
	const stack: number[] = [];
	const push = (i: number) => {
		if (open[i] && !seen[i]) {
			seen[i] = 1;
			stack.push(i);
		}
	};
	for (let x = 0; x < w; x++) {
		push(x);
		push((h - 1) * w + x);
	}
	for (let y = 0; y < h; y++) {
		push(y * w);
		push(y * w + w - 1);
	}
	while (stack.length) {
		const i = stack.pop()!;
		const x = i % w;
		if (x > 0) push(i - 1);
		if (x < w - 1) push(i + 1);
		if (i >= w) push(i - w);
		if (i < w * (h - 1)) push(i + w);
	}
	return seen;
}

/** Clears every patch of set cells smaller than `least`. */
function dropSpecks(mask: Uint8Array, w: number, h: number, least: number) {
	const label = new Int32Array(w * h);
	const stack: number[] = [];
	let next = 0;
	for (let start = 0; start < mask.length; start++) {
		if (!mask[start] || label[start]) continue;
		next++;
		const members: number[] = [];
		label[start] = next;
		stack.push(start);
		while (stack.length) {
			const i = stack.pop()!;
			members.push(i);
			const x = i % w;
			const visit = (j: number) => {
				if (mask[j] && !label[j]) {
					label[j] = next;
					stack.push(j);
				}
			};
			if (x > 0) visit(i - 1);
			if (x < w - 1) visit(i + 1);
			if (i >= w) visit(i - w);
			if (i < w * (h - 1)) visit(i + w);
		}
		if (members.length < least) for (const i of members) mask[i] = 0;
	}
}

/**
 * Mountain symbols stamped along a coast stick out over the water, each
 * peak a tooth in the coastline. Where the ground by the sea is rock, the
 * coast is drawn through the middle of the teeth instead: smoothed until
 * they are gone. An islet that would mostly go with them is left as it was.
 */
function smoothRockyCoast(land: Uint8Array, rock: Grid, w: number, h: number) {
	const n = w * h;
	const scale = w / 4096;
	const ground = grid(w, h);
	for (let i = 0; i < n; i++) ground.d[i] = land[i];
	const soft = blur(ground, 20 * scale);
	const rocky = blur(rock, 12 * scale);
	const around = blur(ground, 12 * scale);
	const next = new Uint8Array(n);
	for (let i = 0; i < n; i++) {
		// At the water's edge half of what is around a cell is sea, so rock is
		// counted against the land around it and not against everything.
		const share = rocky.d[i] / Math.max(0.05, around.d[i]);
		const t = Math.min(1, Math.max(0, (share - 0.3) / 0.3));
		next[i] = land[i] + (soft.d[i] - land[i]) * t > 0.5 ? 1 : 0;
	}

	const seen = new Uint8Array(n);
	const stack: number[] = [];
	for (let start = 0; start < n; start++) {
		if (!land[start] || seen[start]) continue;
		const members: number[] = [];
		let lost = 0;
		seen[start] = 1;
		stack.push(start);
		while (stack.length) {
			const i = stack.pop()!;
			members.push(i);
			if (!next[i]) lost++;
			const x = i % w;
			const visit = (j: number) => {
				if (land[j] && !seen[j]) {
					seen[j] = 1;
					stack.push(j);
				}
			};
			if (x > 0) visit(i - 1);
			if (x < w - 1) visit(i + 1);
			if (i >= w) visit(i - w);
			if (i < w * (h - 1)) visit(i + w);
		}
		if (lost > members.length * 0.4) for (const i of members) next[i] = 1;
	}
	land.set(next);
}

export async function survey(file: string, w: number, h: number): Promise<Survey> {
	const { data } = await sharp(file, { limitInputPixels: false })
		.resize(w, h, { fit: 'fill', kernel: 'cubic' })
		.removeAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });

	const n = w * h;
	const wet = grid(w, h);
	const rock = grid(w, h);
	const dark = grid(w, h);
	const lush = grid(w, h);
	const pale = grid(w, h);
	const green = grid(w, h);
	for (let i = 0; i < n; i++) {
		const r = data[i * 3];
		const g = data[i * 3 + 1];
		const b = data[i * 3 + 2];
		// The old map's water is every shade of teal, its land every shade
		// of green, brown and sand: blue against red tells them apart.
		if (b > r + 4) {
			wet.d[i] = 1;
			continue;
		}
		// Rock and snow are grey or brown; even the darkest tree keeps its green.
		if (r > 150 && g > 135 && g - b > 40 && r - g < 26) pale.d[i] = 1;
		else if (g - b < 0.4 * g) rock.d[i] = 1;
		else {
			green.d[i] = 1;
			if (r * 0.3 + g * 0.6 + b * 0.1 < 62) dark.d[i] = 1;
			if (g > r + 2) lush.d[i] = 1;
		}
	}

	// Smooth the coast a little: the old one was stamped with a jagged brush.
	const soft = blur(wet, 1.6);
	const land = new Uint8Array(n);
	for (let i = 0; i < n; i++) land[i] = soft.d[i] < 0.5 ? 1 : 0;
	dropSpecks(land, w, h, 60);
	smoothRockyCoast(land, rock, w, h);
	dropSpecks(land, w, h, 60);
	const water = new Uint8Array(n);
	for (let i = 0; i < n; i++) water[i] = land[i] ? 0 : 1;
	// Water the sea doesn't reach is a lake, and a lake is part of its island.
	const sea = fromBorder(water, w, h);
	const lakes = new Uint8Array(n);
	for (let i = 0; i < n; i++) lakes[i] = water[i] && !sea[i] ? 1 : 0;
	dropSpecks(lakes, w, h, 40);
	const ground = new Uint8Array(n);
	for (let i = 0; i < n; i++) ground[i] = sea[i] ? 0 : 1;

	const onLand = (g: Grid, sigma: number) => {
		const out = blur(g, sigma);
		for (let i = 0; i < n; i++) if (!ground[i]) out.d[i] = 0;
		return out;
	};

	// What grows is counted against the green around it, so that a wood runs
	// up to the foot of a mountain symbol and not just to its outline. Under
	// the symbol itself there is no green to count: there, the wood is what
	// grows around the range, and it climbs the slopes.
	const rocky = blur(rock, 5);
	const growth = (g: Grid, sigma: number) => {
		const near = blur(g, sigma);
		const nearGreen = blur(green, sigma);
		const wide = blur(g, 30);
		const wideGreen = blur(green, 30);
		const out = grid(w, h);
		for (let i = 0; i < n; i++) {
			if (!ground[i]) continue;
			const here = near.d[i] / (nearGreen.d[i] + 0.06);
			const about = wide.d[i] / (wideGreen.d[i] + 0.02);
			const under = Math.min(1, Math.max(0, (rocky.d[i] - 0.2) / 0.3));
			out.d[i] = Math.min(1, here + (about - here) * under);
		}
		return out;
	};

	return {
		w,
		h,
		coast: signedDistance(ground, w, h),
		lake: signedDistance(lakes, w, h),
		mountains: onLand(rock, 5),
		forest: growth(dark, 7),
		jungle: growth(lush, 9),
		sand: onLand(pale, 4)
	};
}
