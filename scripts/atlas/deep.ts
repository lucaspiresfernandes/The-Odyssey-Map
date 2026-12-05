// The dark under Ploania, worked out before it is painted: where the rock
// is open and where it is solid, where water lies in the caves, where the
// stone is warm, and what the peoples below have built.
//
// It shares the surface map's frame, so a place below lies under the same
// spot above. Distances are in survey cells throughout, as in the rest of
// the atlas. The places themselves are read from underdark.json; what lies
// between them is grown from the seed, and comes out the same every time.

import { clamp, fbm, grid, noise, sampleLinear, signedDistance, smoothstep, blur, type Grid } from './fields.ts';
import { cityOfHouses, fortress, gallery, hold, market, type Spoke, type Works } from './deepworks.ts';
import { forgeRuin, scatterLife } from './deeplife.ts';
import type { Survey } from './survey.ts';

export type RGB = [number, number, number];
type XY = [number, number];

export interface Places {
	/** The four pillars: where each meets the surface, and how far its warmth reaches, in fractions of the map's width. */
	pillars: { name: string; at: XY; reach: number }[];
	/** How much of each pillar's way down to the temple is high enough to warm the caves: 0 is only where it stands at the surface, 1 the whole way to the temple. Without a temple the pillars lean toward the middle of the four. */
	lean: number;
	/** Where the warm stone was first guessed to be. The caves were grown thick there, and are still grown from it so that they stay where they are. */
	caveLay?: { lean: number; reach: number[] };
	/** Where the stone is wrong. */
	wrong: { at: XY; reach: number }[];
	/** Where a volcano's roots heat the rock. */
	fires: { name: string; at: XY; reach: number }[];
	zharvessa: { at: XY; cavern: number };
	thorns: { at: XY; cavern: number };
	orutal: { at: XY; cavern: number };
	/** The foot of the great entrance under Kasnen, the fort below it, and the rockfall off the stretch between them. */
	entrance: { at: XY };
	fort: { at: XY };
	musterFall: { at: XY };
	/** Ways up that have a name. `size` is how big the opening is: 1 when left out. */
	ways: { name: string; at: XY; size?: number }[];
	/** How far round the way down from Kasnen's great entrance the stone has been worked out and gone cold. */
	workedOut?: number;
	/** How many long rivers run through the dark. */
	rivers?: number;
	/** A forge-fort by a volcano's fire, given up: where, and how big its cave is. */
	forgeFort?: { at: XY; cavern: number };
	/** The temple under everything, far below what the map shows: where, how big, and how plainly it shows through (0 hides it). */
	temple?: { at: XY; size: number; show?: number };
	/** How many more ways up there are, scattered under the land. */
	openings: number;
	/** The Drowned Road, from under Atlantis to where it ends. */
	drownedRoad: XY[];
}

/** Something built, seen from above: a roofed box or a round tower. Colours and sizes as in settle.ts. */
export interface Block {
	x: number;
	y: number;
	hl: number;
	hw: number;
	c: number;
	s: number;
	tall: number;
	r: number;
	g: number;
	b: number;
	round: boolean;
	flat: boolean;
}

/** A piece of floor laid out for something, with or without a wall round it. */
export interface Yard {
	x: number;
	y: number;
	hl: number;
	hw: number;
	c: number;
	s: number;
	r: number;
	g: number;
	b: number;
	wall: boolean;
}

/** A road, a lane or a track: x, y a point. */
export interface Way {
	points: Float32Array;
	half: number;
	r: number;
	g: number;
	b: number;
	/** How much of the floor it covers: a paved road nearly all, a track about half. */
	solid: number;
}

export interface Light {
	x: number;
	y: number;
	reach: number;
	r: number;
	g: number;
	b: number;
	power: number;
}

/** Running water in a passage: x, y and half its width, three numbers a point. */
export interface Stream {
	points: Float32Array;
}

/** Where people live: the floor there is trodden, and fields lie around it. */
export interface Seat {
	x: number;
	y: number;
	radius: number;
	/** How far beyond its edge its fields reach. */
	fields: number;
	r: number;
	g: number;
	b: number;
	/** The cavern it stands in, and the colour its lights give the place: what it is known by from far off. */
	cavern?: number;
	glow?: RGB;
}

/** The fields below are worked out this many times coarser than the caves: they change slowly. */
export const Q = 4;

export interface Deep {
	w: number;
	h: number;
	/** Distance to the nearest cave wall: positive in the open, negative in the rock. */
	cave: Grid;
	/** Distance to the nearest shore: positive in the water. */
	water: Grid;
	/** 0..1 each, a quarter of the size: how warm the stone is, how wrong, how near a volcano's roots, and how much land lies above. */
	warm: Grid;
	wrong: Grid;
	fire: Grid;
	above: Grid;
	/** 0..1, a quarter of the size: how much a spot is on the way somewhere. The caves off the known ways are drawn dimmer. */
	known: Grid;
	/** The coasts of the world above, as the survey has them: positive under the land. */
	coast: Grid;
	blocks: Block[];
	yards: Yard[];
	ways: Way[];
	lights: Light[];
	streams: Stream[];
	seats: Seat[];
	/** The temple far below, and where each pillar that rises from it comes to the surface: x, y a pillar. */
	temple: { x: number; y: number; r: number; show: number; tops: number[] } | null;
}

export function dice(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
	const dx = bx - ax;
	const dy = by - ay;
	const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1e-6));
	return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/** A cave: a chamber in the rock, with passages leading off it. */
interface Node {
	x: number;
	y: number;
	r: number;
	/** A seat is where something is built, a made one is part of a cut road: neither is joined up by chance. */
	kind: 'cave' | 'seat' | 'made';
	/** Side chambers that make it less of a circle: dx, dy, radius, three numbers each. */
	lobes: number[];
	rough: number;
	lake: boolean;
	/** A way up to the shallow caves and the surface, and how big. */
	up: number;
	/** Kept clear: no pillars of rock are left standing in it. */
	guard: boolean;
}

interface Edge {
	a: number;
	b: number;
	/** x, y a point, from a's middle to b's. */
	pts: Float32Array;
	/** Half the passage's width at each point. */
	halves: Float32Array;
	len: number;
	rough: number;
	flooded: boolean;
	made: boolean;
	main: boolean;
	/** A river fills it from wall to wall. */
	river: boolean;
}

export function buildDeep(survey: Survey, places: Places, seed: number, log: (line: string) => void): Deep {
	const { w, h } = survey;
	let roll = dice(seed * 7919 + 13);
	const cells = ([x, y]: XY): XY => [x * w, y * h];

	// ------------------------------------------------- what the stone is like

	const qw = Math.round(w / Q);
	const qh = Math.round(h / Q);
	const warm = grid(qw, qh);
	const wrong = grid(qw, qh);
	const fire = grid(qw, qh);
	let above = grid(qw, qh);
	const pillars = places.pillars.map((p) => ({ at: cells(p.at), reach: p.reach * w }));
	// The pillars rise from one place far below, so each leans in toward the middle of the four on its way down.
	const heart: XY = [pillars.reduce((sum, p) => sum + p.at[0], 0) / pillars.length, pillars.reduce((sum, p) => sum + p.at[1], 0) / pillars.length];
	// Each pillar leans from where it breaks the surface toward the temple it rises from, and warms the caves along the upper part of that.
	const root: XY = places.temple ? cells(places.temple.at) : heart;
	const feet = pillars.map((p): XY => [p.at[0] + (root[0] - p.at[0]) * places.lean, p.at[1] + (root[1] - p.at[1]) * places.lean]);
	// The caves themselves keep to an older reckoning of the warmth (see caveLay), or every one of them would move.
	const layLean = places.caveLay?.lean ?? places.lean;
	const layReach = pillars.map((p, k) => (places.caveLay ? places.caveLay.reach[k] * w : p.reach));
	const layFeet = pillars.map((p): XY => (places.caveLay ? [p.at[0] + (heart[0] - p.at[0]) * layLean, p.at[1] + (heart[1] - p.at[1]) * layLean] : feet[pillars.indexOf(p)]));
	const thick = grid(qw, qh);
	const wrongs = places.wrong.map((p) => ({ at: cells(p.at), reach: p.reach * w }));
	const fires = places.fires.map((p) => ({ at: cells(p.at), reach: p.reach * w }));
	const [deadX, deadY] = cells(places.entrance.at);
	const [holdX, holdY] = cells(places.fort.at);
	const dead = [deadX, deadY, deadX + (holdX - deadX) * 0.72, deadY + (holdY - deadY) * 0.72];
	const deadReach = (places.workedOut ?? 0) * w || 1e-3;
	for (let y = 0; y < qh; y++) {
		for (let x = 0; x < qw; x++) {
			const u = (x + 0.5) * Q;
			const v = (y + 0.5) * Q;
			const i = y * qw + x;
			let sum = 0;
			let before = 0;
			for (let k = 0; k < pillars.length; k++) {
				const p = pillars[k];
				const d = toSegment(u, v, p.at[0], p.at[1], feet[k][0], feet[k][1]);
				sum += Math.exp(-(d * d) / (p.reach * p.reach));
				const was = toSegment(u, v, p.at[0], p.at[1], layFeet[k][0], layFeet[k][1]);
				before += Math.exp(-(was * was) / (layReach[k] * layReach[k]));
			}
			// Where the surface has carried the stone away, the warmth has gone with it.
			const robbed = Math.exp(-((toSegment(u, v, dead[0], dead[1], dead[2], dead[3]) / deadReach) ** 2) * (0.8 + 0.5 * fbm(u / 28, v / 28, seed + 8, 3)));
			const uneven = 0.8 + 0.4 * fbm(u / 240, v / 240, seed + 1, 3);
			warm.d[i] = clamp(sum * uneven) * (1 - 0.94 * clamp(robbed * 1.25));
			thick.d[i] = clamp(before * uneven) * (1 - 0.94 * clamp(robbed * 1.25));
			let bad = 0;
			for (const p of wrongs) bad = Math.max(bad, Math.exp(-((u - p.at[0]) ** 2 + (v - p.at[1]) ** 2) / (p.reach * p.reach)));
			wrong.d[i] = clamp(bad * (0.85 + 0.5 * fbm(u / 70, v / 70, seed + 2, 3)));
			let hot = 0;
			for (const p of fires) hot = Math.max(hot, Math.exp(-((u - p.at[0]) ** 2 + (v - p.at[1]) ** 2) / (p.reach * p.reach)));
			fire.d[i] = clamp(hot * (0.85 + 0.5 * fbm(u / 50, v / 50, seed + 3, 3)));
			above.d[i] = smoothstep(-6, 6, sampleLinear(survey.coast, u, v));
		}
	}
	above = blur(above, 0.8);
	const warmAt = (x: number, y: number) => sampleLinear(thick, x / Q, y / Q);
	const fireAt = (x: number, y: number) => sampleLinear(fire, x / Q, y / Q);
	const landAt = (x: number, y: number) => sampleLinear(above, x / Q, y / Q);

	// ------------------------------------------------------------- the caves

	const nodes: Node[] = [];
	const edges: Edge[] = [];
	const add = (x: number, y: number, r: number, more: Partial<Node> = {}): number => {
		const lobes: number[] = [];
		if (r > 15) {
			// A big cavern is several that have run together.
			for (let k = 0, n = 2 + Math.floor(r / 9); k < n; k++) {
				const turn = roll() * Math.PI * 2;
				const out = (0.45 + 0.45 * roll()) * r;
				lobes.push(Math.cos(turn) * out, Math.sin(turn) * out, (0.34 + 0.3 * roll()) * r);
			}
		}
		nodes.push({ x, y, r, kind: 'cave', lobes, rough: 0.5, lake: false, up: 0, guard: false, ...more });
		return nodes.length - 1;
	};

	// The places that are known, first: everything else keeps clear of them.
	const [zx, zy] = cells(places.zharvessa.at);
	const zr = places.zharvessa.cavern * w;
	const zhar = add(zx, zy, zr, { kind: 'seat', guard: true, rough: 0.13, lobes: [] });
	const [tx, ty] = cells(places.thorns.at);
	const tr = places.thorns.cavern * w;
	const thorns = add(tx, ty, tr, { kind: 'seat', guard: true, rough: 0.12, lobes: [] });
	const [ox, oy] = cells(places.orutal.at);
	const or = places.orutal.cavern * w;
	const orutal = add(ox, oy, or, { kind: 'seat', guard: true, rough: 0.15, lobes: [] });
	const [fx, fy] = cells(places.fort.at);
	const fort = add(fx, fy, 15, { kind: 'seat', guard: true, rough: 0.22, lobes: [] });
	const [ex, ey] = cells(places.entrance.at);
	// The foot of the great entrance is reached from below by the Carriers' Way and nothing else.
	add(ex, ey, 12, { kind: 'made', guard: true, rough: 0.3, up: 3, lobes: [] });
	// The lake Zhar'vessa fishes.
	add(zx + zr * 1.5, zy - zr * 0.5, zr * 0.55, { lake: true });
	const named = places.ways.map((way) => {
		const [x, y] = cells(way.at);
		const size = way.size ?? 1;
		return add(x, y, 6 + 1.5 * size, { up: size, guard: true });
	});
	const wells = named[places.ways.findIndex((way) => way.name === 'The Bitter Wells')] ?? -1;
	const oath = named[places.ways.findIndex((way) => way.name === 'The Oath Gate')] ?? -1;
	// Lakes of fire under the volcanoes.
	const hearts: number[] = [];
	for (const p of fires) {
		hearts.push(add(p.at[0], p.at[1], p.reach * 0.42, { lake: true }));
		for (let k = 0; k < 4; k++) {
			const turn = roll() * Math.PI * 2;
			const out = p.reach * (0.5 + 0.5 * roll());
			add(p.at[0] + Math.cos(turn) * out, p.at[1] + Math.sin(turn) * out, 7 + 9 * roll(), { lake: roll() < 0.7 });
		}
	}
	// The Drowned Road: cut, not worn, so it runs straight from bend to bend. It ends in a sunless lake.
	const drowned = places.drownedRoad.map(cells);
	const roadNodes = drowned.map(([x, y], k) =>
		k === drowned.length - 1 ? add(x, y, 36, { lake: true }) : add(x, y, k === 0 ? 9 : 5, { kind: 'made', lake: k === 0, rough: 0.12, guard: true, lobes: [] })
	);
	const known = nodes.length;

	// Then the caves nobody named: more of them, and bigger, where the stone is warm.
	const SPACING = 44;
	const big: number[] = [];
	for (let gy = 0; gy * SPACING < h; gy++) {
		for (let gx = 0; gx * SPACING < w; gx++) {
			const x = (gx + 0.12 + 0.76 * roll()) * SPACING;
			const y = (gy + 0.12 + 0.76 * roll()) * SPACING;
			const heat = warmAt(x, y);
			const keep = roll() < 0.34 + 0.34 * heat + 0.16 * fbm(x / 300, y / 300, seed + 4, 2);
			let r = 5.5 + 7.5 * roll() + 8 * heat * roll();
			const grand = roll() < 0.085 + 0.05 * heat;
			if (grand) r = (r + 8) * (1.7 + 1.5 * roll());
			if (!keep) continue;
			if (nodes.slice(0, known).some((n) => Math.hypot(n.x - x, n.y - y) < n.r + r + (n.kind === 'cave' ? 4 : 16))) continue;
			// Two great caverns side by side would be one.
			if (r > 26 && big.some((i) => Math.hypot(nodes[i].x - x, nodes[i].y - y) < nodes[i].r + r + 30)) continue;
			const i = add(x, y, r);
			if (r > 26) big.push(i);
		}
	}

	// Ways up, under the land: every island has holes in it.
	const ups: XY[] = nodes.filter((n) => n.up).map((n): XY => [n.x, n.y]);
	for (let tries = 0, found = 0; tries < 20000 && found < places.openings; tries++) {
		const x = roll() * w;
		const y = roll() * h;
		if (sampleLinear(survey.coast, x, y) < 7) continue;
		// A small island has room for one; a big one has them a good way apart.
		if (ups.some(([ux, uy]) => Math.hypot(ux - x, uy - y) < 130)) continue;
		ups.push([x, y]);
		found++;
		let near = -1;
		let best = 60;
		for (let i = known; i < nodes.length; i++) {
			const d = Math.hypot(nodes[i].x - x, nodes[i].y - y);
			if (d < best && nodes[i].r < 20) {
				best = d;
				near = i;
			}
		}
		if (near >= 0) nodes[near].up = 1;
		else if (!nodes.slice(0, known).some((n) => Math.hypot(n.x - x, n.y - y) < n.r + 20)) add(x, y, 5 + 2 * roll(), { up: 1 });
	}
	log(`${nodes.length} caves, ${nodes.filter((n) => n.up).length} of them with a way up`);

	// Passages. Every cave is joined to its nearest neighbours, and enough more are added that there are ways round.
	const tunnel = (a: number, b: number, half: number, more: Partial<Edge> = {}): Edge => {
		const A = nodes[a];
		const B = nodes[b];
		const dx = B.x - A.x;
		const dy = B.y - A.y;
		const len = Math.hypot(dx, dy) || 1;
		const n = Math.max(2, Math.ceil(len / 5));
		const pts = new Float32Array((n + 1) * 2);
		const halves = new Float32Array(n + 1);
		const wander = more.made ? 0 : Math.min(20, 0.24 * len) * 1.6;
		const phase = roll() * 200;
		for (let k = 0; k <= n; k++) {
			const t = k / n;
			const off = wander * Math.sin(Math.PI * t) * fbm(phase + (t * len) / 55, phase * 0.7, seed + 5, 2);
			pts[k * 2] = A.x + dx * t - (dy / len) * off;
			pts[k * 2 + 1] = A.y + dy * t + (dx / len) * off;
			halves[k] = half * (more.made ? 1 : 0.82 + 0.4 * noise(phase + k * 0.33, 3.3, seed + 6));
		}
		const edge: Edge = { a, b, pts, halves, len, rough: more.made ? 0.1 : 0.4, flooded: false, made: false, main: false, river: false, ...more };
		edges.push(edge);
		return edge;
	};
	const widthOf = (a: number, b: number) => 2 + 1.5 * roll() + 0.8 * warmAt((nodes[a].x + nodes[b].x) / 2, (nodes[a].y + nodes[b].y) / 2);

	const seats = nodes.map((n, i) => (n.kind !== 'cave' ? i : -1)).filter((i) => i >= 0);
	interface Maybe {
		a: number;
		b: number;
		gap: number;
	}
	const maybe: Maybe[] = [];
	const BUCKET = 200;
	const buckets = new Map<number, number[]>();
	const key = (bx: number, by: number) => by * 1000 + bx;
	nodes.forEach((n, i) => {
		const k = key(Math.floor(n.x / BUCKET), Math.floor(n.y / BUCKET));
		if (!buckets.has(k)) buckets.set(k, []);
		buckets.get(k)!.push(i);
	});
	const REACH = 150;
	nodes.forEach((A, a) => {
		const bx = Math.floor(A.x / BUCKET);
		const by = Math.floor(A.y / BUCKET);
		const span = Math.ceil((REACH + A.r + 80) / BUCKET);
		for (let j = -span; j <= span; j++) {
			for (let i = -span; i <= span; i++) {
				for (const b of buckets.get(key(bx + i, by + j)) ?? []) {
					if (b <= a) continue;
					const B = nodes[b];
					if (A.kind === 'made' || B.kind === 'made') continue;
					const gap = Math.hypot(B.x - A.x, B.y - A.y) - A.r - B.r;
					if (gap > REACH) continue;
					// No passage runs through somebody's city on its way elsewhere.
					if (seats.some((s) => s !== a && s !== b && toSegment(nodes[s].x, nodes[s].y, A.x, A.y, B.x, B.y) < nodes[s].r + 8)) continue;
					maybe.push({ a, b, gap });
				}
			}
		}
	});
	maybe.sort((p, q) => p.gap - q.gap);
	const parent = nodes.map((_, i) => i);
	const find = (i: number): number => {
		while (parent[i] !== i) {
			parent[i] = parent[parent[i]];
			i = parent[i];
		}
		return i;
	};
	const degree = new Uint16Array(nodes.length);
	const full = (i: number) => nodes[i].kind === 'seat' && degree[i] >= (i === zhar ? 7 : 5);
	const joined = new Set<number>();
	const join = (a: number, b: number, half = widthOf(a, b)) => {
		joined.add(a * 100000 + b);
		degree[a]++;
		degree[b]++;
		parent[find(a)] = find(b);
		tunnel(a, b, half);
	};
	for (const { a, b } of maybe) {
		if (find(a) === find(b) || full(a) || full(b)) continue;
		join(a, b);
	}
	for (const { a, b, gap } of maybe) {
		if (joined.has(a * 100000 + b) || full(a) || full(b)) continue;
		if (gap < 95 && roll() < 0.2) join(a, b);
	}
	// Anything still cut off is reached by one long passage.
	for (;;) {
		const main = find(zhar);
		let best: Maybe | null = null;
		for (let a = 0; a < nodes.length; a++) {
			if (nodes[a].kind === 'made' || find(a) === main) continue;
			for (let b = 0; b < nodes.length; b++) {
				if (nodes[b].kind !== 'cave' || find(b) !== main) continue;
				const gap = Math.hypot(nodes[b].x - nodes[a].x, nodes[b].y - nodes[a].y) - nodes[a].r - nodes[b].r;
				if (!best || gap < best.gap) best = { a, b, gap };
			}
		}
		if (!best) break;
		join(best.a, best.b);
	}
	// The Drowned Road, flooded for most of its length.
	for (let k = 0; k < roadNodes.length - 1; k++) {
		tunnel(roadNodes[k], roadNodes[k + 1], 3.1, { made: true, flooded: k % 3 !== 1, main: true });
	}
	log(`${edges.length} passages`);

	// The ways people go: the shortest through the caves from one place to another, and those passages are the broad ones.
	const around: [number, number][][] = nodes.map(() => []);
	edges.forEach((e, k) => {
		if (e.made) return;
		around[e.a].push([e.b, k]);
		around[e.b].push([e.a, k]);
	});
	const route = (from: number, to: number): number[] => {
		const dist = new Float64Array(nodes.length).fill(Infinity);
		const came = new Int32Array(nodes.length).fill(-1);
		const done = new Uint8Array(nodes.length);
		dist[from] = 0;
		for (;;) {
			let at = -1;
			for (let i = 0; i < nodes.length; i++) if (!done[i] && dist[i] < Infinity && (at < 0 || dist[i] < dist[at])) at = i;
			if (at < 0 || at === to) break;
			done[at] = 1;
			for (const [next, k] of around[at]) {
				// Nobody's road runs through somebody else's city, or across a lake.
				if ((nodes[next].kind === 'seat' || nodes[next].lake) && next !== to) continue;
				const far = dist[at] + edges[k].len + nodes[next].r * 0.3;
				if (far < dist[next]) {
					dist[next] = far;
					came[next] = k;
				}
			}
		}
		const path: number[] = [];
		for (let at = to; at !== from; ) {
			const k = came[at];
			if (k < 0) return [];
			path.push(k);
			at = edges[k].a === at ? edges[k].b : edges[k].a;
		}
		return path.reverse();
	};
	const ways: Way[] = [];
	const onRoute = new Uint8Array(nodes.length);
	const lay = (from: number, to: number, tone: RGB, half: number, solid: number) => {
		if (from < 0 || to < 0) return;
		const path = route(from, to);
		const all: number[] = [];
		let at = from;
		for (const k of path) {
			const e = edges[k];
			e.main = true;
			for (let j = 0; j < e.halves.length; j++) e.halves[j] = Math.max(e.halves[j], 3.5 + 0.9 * noise(j * 0.2, k, seed + 7));
			const forward = e.a === at;
			const n = e.pts.length / 2;
			for (let j = 0; j < n; j++) {
				const p = forward ? j : n - 1 - j;
				all.push(e.pts[p * 2], e.pts[p * 2 + 1]);
			}
			at = forward ? e.b : e.a;
			onRoute[at] = 1;
		}
		if (all.length) ways.push({ points: new Float32Array(all), half, r: tone[0], g: tone[1], b: tone[2], solid });
	};
	const DROW: RGB = [198, 186, 226];
	const DWARF: RGB = [206, 184, 160];
	const TRACK: RGB = [176, 166, 156];
	lay(zhar, fort, DROW, 0.6, 0.9);
	lay(zhar, wells, DROW, 0.5, 0.85);
	lay(zhar, oath, DROW, 0.5, 0.85);
	lay(thorns, oath, DWARF, 0.55, 0.9);
	lay(thorns, orutal, TRACK, 0.42, 0.7);
	lay(zhar, orutal, TRACK, 0.42, 0.7);

	// Water: more of it under the sea than under the land. A road keeps to dry caves.
	nodes.forEach((n, i) => {
		if (n.kind !== 'cave' || n.up || onRoute[i] || n.lake) return;
		const sea = 1 - landAt(n.x, n.y);
		n.lake = n.r > 5.5 && roll() < (n.r > 26 ? 0.2 + 0.45 * sea : 0.07 + 0.2 * sea);
	});
	for (const e of edges) {
		if (e.main || e.made) continue;
		const mx = e.pts[Math.floor(e.pts.length / 4) * 2];
		const my = e.pts[Math.floor(e.pts.length / 4) * 2 + 1];
		// Few passages are under water from end to end: the rivers are, and those that run with fire.
		const chance = roll();
		const once = 0.02 + 0.1 * (1 - landAt(mx, my));
		e.flooded = chance >= once && fireAt(mx, my) > 0.45 ? roll() < 0.5 : chance < once * 0.3;
	}

	// Rivers: from one sunless lake to another a long way off, filling the passages between. Where one meets a road it runs beside it.
	const streams: Stream[] = [];
	const lakes = nodes.map((n, i) => (n.lake && n.kind === 'cave' && fireAt(n.x, n.y) < 0.3 ? i : -1)).filter((i) => i >= 0);
	const sources = new Set<number>();
	for (let tries = 0, found = 0; tries < 400 && found < (places.rivers ?? 0) && lakes.length > 1; tries++) {
		const a = lakes[Math.floor(roll() * lakes.length)];
		const b = lakes[Math.floor(roll() * lakes.length)];
		const far = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
		if (far < 520 || far > 1500 || sources.has(a) || sources.has(b)) continue;
		// Two rivers don't rise in the same country.
		if ([...sources].some((s) => Math.hypot(nodes[s].x - nodes[a].x, nodes[s].y - nodes[a].y) < 420)) continue;
		const path = route(a, b);
		if (!path.length) continue;
		sources.add(a);
		sources.add(b);
		found++;
		let at = a;
		const beside: number[] = [];
		for (const k of path) {
			const e = edges[k];
			const forward = e.a === at;
			if (e.main) {
				const count = e.halves.length;
				for (let j = 0; j < count; j++) {
					const p = forward ? j : count - 1 - j;
					beside.push(e.pts[p * 2] + 1.3, e.pts[p * 2 + 1] + 1.1, 0.75);
				}
			} else {
				e.flooded = true;
				e.river = true;
				for (let j = 0; j < e.halves.length; j++) e.halves[j] = Math.max(e.halves[j], 2.5 + 0.8 * noise(j * 0.2, k, seed + 9));
			}
			at = forward ? e.b : e.a;
		}
		if (beside.length > 6) streams.push({ points: new Float32Array(beside) });
	}
	log(`${sources.size / 2} rivers`);

	// The forge-fort by the fire: its cave, the ways into it, and the tongue of the lake that has come in at its door.
	// Like everything added late it has dice of its own, so that nothing drawn before it moves.
	let ruin = -1;
	let ruinFire = 0;
	const embers: number[][] = [];
	if (places.forgeFort) {
		const usual = roll;
		roll = dice(seed * 613 + 5);
		const [rx, ry] = cells(places.forgeFort.at);
		const rr = places.forgeFort.cavern * w;
		let heart = -1;
		for (const i of hearts) if (heart < 0 || Math.hypot(nodes[i].x - rx, nodes[i].y - ry) < Math.hypot(nodes[heart].x - rx, nodes[heart].y - ry)) heart = i;
		ruin = add(rx, ry, rr, { kind: 'seat', guard: true, rough: 0.2, lobes: [] });
		around.push([]);
		const near = nodes
			.map((n, i) => ({ i, gap: Math.hypot(n.x - rx, n.y - ry) - n.r - rr }))
			.filter(({ i }) => nodes[i].kind === 'cave' && !nodes[i].lake && fireAt(nodes[i].x, nodes[i].y) < 0.45)
			.sort((p, q) => p.gap - q.gap)
			.slice(0, 2);
		for (const { i } of near) {
			const e = tunnel(ruin, i, 2.7);
			around[ruin].push([i, edges.length - 1]);
			around[i].push([ruin, edges.length - 1]);
			// The road that served it, which nobody keeps up.
			ways.push({ points: e.pts, half: 0.4, r: 150, g: 142, b: 136, solid: 0.32 });
		}
		if (heart >= 0) {
			const H = nodes[heart];
			ruinFire = Math.atan2(H.y - ry, H.x - rx);
			tunnel(heart, ruin, 4.4, { flooded: true });
			add(rx + Math.cos(ruinFire) * rr * 0.55, ry + Math.sin(ruinFire) * rr * 0.55, rr * 0.5, { kind: 'made', lake: true, lobes: [] });
			around.push([]);
			embers.push([H.x, H.y, rx, ry]);
		}
		roll = usual;
	}

	// What was dug, not worn: the stretch under Kasnen that both sides have worked out, and the road across it.
	const works: Works = { blocks: [], yards: [], ways, lights: [], seats: [], roll };
	const cuts: { ax: number; ay: number; bx: number; by: number; half: number; flooded: boolean; keep: boolean }[] = [];
	const cut = (ax: number, ay: number, bx: number, by: number, half: number, flooded = false, keep = false) => cuts.push({ ax, ay, bx, by, half, flooded, keep });
	const carriers = gallery(works, cut, { landing: [ex, ey], fort: [fx, fy], fall: cells(places.musterFall.at), pillar: pillars[0].at });
	// The galleries the Ironthew dug when they broke faith, below the Oath Gate, and the veins they have worked out round the Castle.
	const workings = (x: number, y: number, turn: number, cols: number, rows: number, step: number, half: number) => {
		const c = Math.cos(turn);
		const s = Math.sin(turn);
		const at = (i: number, j: number): XY => [x + (i - (cols - 1) / 2) * step * c - (j - (rows - 1) / 2) * step * s, y + (i - (cols - 1) / 2) * step * s + (j - (rows - 1) / 2) * step * c];
		for (let j = 0; j < rows; j++) {
			for (let i = 0; i < cols; i++) {
				const [px, py] = at(i, j);
				if (i < cols - 1 && roll() < 0.8) cut(px, py, ...at(i + 1, j), half * (0.8 + 0.4 * roll()), false, true);
				if (j < rows - 1 && roll() < 0.8) cut(px, py, ...at(i, j + 1), half * (0.8 + 0.4 * roll()), false, true);
			}
		}
	};
	workings(ex + 20, ey - 26, 0.5, 5, 4, 6.5, 1.25);
	workings(ex - 30, ey - 12, -0.3, 4, 5, 6.5, 1.25);
	workings(fx + 24, fy + 18, 1.1, 4, 3, 7, 1.2);
	if (oath >= 0) {
		const O = nodes[oath];
		const toCastle = Math.atan2(ty - O.y, tx - O.x);
		workings(O.x + Math.cos(toCastle) * 18, O.y + Math.sin(toCastle) * 18, toCastle, 6, 4, 6, 1.2);
		workings(O.x + Math.cos(toCastle + 1.2) * 20, O.y + Math.sin(toCastle + 1.2) * 20, toCastle + 0.4, 4, 4, 6, 1.15);
	}
	for (let k = 0; k < 4; k++) {
		const turn = roll() * Math.PI * 2;
		workings(tx + Math.cos(turn) * (tr + 14), ty + Math.sin(turn) * (tr + 14), turn + 0.2, 5, 3, 6, 1.2);
	}
	if (wells >= 0) workings(nodes[wells].x - 14, nodes[wells].y + 16, 0.9, 4, 3, 6, 1.15);

	// ------------------------------------------- the rock, opened where they are

	const F = new Float32Array(w * h).fill(-6);
	const L = new Float32Array(w * h).fill(-6);
	const guard = new Uint8Array(w * h);
	const disc = (into: Float32Array, x: number, y: number, r: number, rough: number, keep: boolean) => {
		const reach = r * (1 + rough) + 1.5;
		const wave = Math.max(5, r * 0.85);
		const x0 = Math.max(0, Math.floor(x - reach));
		const x1 = Math.min(w - 1, Math.ceil(x + reach));
		const y0 = Math.max(0, Math.floor(y - reach));
		const y1 = Math.min(h - 1, Math.ceil(y + reach));
		for (let j = y0; j <= y1; j++) {
			for (let i = x0; i <= x1; i++) {
				const base = r - Math.hypot(i + 0.5 - x, j + 0.5 - y);
				if (base < -rough * r - 0.5) continue;
				// The wall wanders in and out by a share of the cave's size, so a small cave is never closed by it.
				const val = base + rough * r * fbm((i + 0.5) / wave, (j + 0.5) / wave, seed + 11, 3);
				const at = j * w + i;
				if (val > into[at]) into[at] = val;
				if (keep && base > 0) guard[at] = 1;
			}
		}
	};
	const line = (into: Float32Array, ax: number, ay: number, ar: number, bx: number, by: number, br: number, rough: number, keep: boolean) => {
		const big = Math.max(ar, br);
		const reach = big * (1 + rough) + 1.5;
		const wave = Math.max(5, big * 2.2);
		const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - reach));
		const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + reach));
		const y0 = Math.max(0, Math.floor(Math.min(ay, by) - reach));
		const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + reach));
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy || 1e-6;
		for (let j = y0; j <= y1; j++) {
			for (let i = x0; i <= x1; i++) {
				const t = clamp(((i + 0.5 - ax) * dx + (j + 0.5 - ay) * dy) / len2);
				const r = ar + (br - ar) * t;
				const base = r - Math.hypot(i + 0.5 - ax - dx * t, j + 0.5 - ay - dy * t);
				if (base < -rough * r - 0.5) continue;
				const val = base + rough * r * fbm((i + 0.5) / wave, (j + 0.5) / wave, seed + 12, 3);
				const at = j * w + i;
				if (val > into[at]) into[at] = val;
				if (keep && base > 0) guard[at] = 1;
			}
		}
	};
	for (const n of nodes) {
		const lobed = n.lobes.length > 0;
		disc(F, n.x, n.y, n.r * (lobed && n.kind !== 'seat' ? 0.8 : 1), n.rough, n.guard);
		for (let k = 0; k < n.lobes.length; k += 3) disc(F, n.x + n.lobes[k], n.y + n.lobes[k + 1], n.lobes[k + 2], 0.5, false);
		if (n.lake) {
			// A lake fills its cave nearly to the walls.
			disc(L, n.x, n.y, n.r * (lobed ? 0.8 : 1) * 0.86, 0.45, false);
			for (let k = 0; k < n.lobes.length; k += 3) if (k % 2 === 0) disc(L, n.x + n.lobes[k], n.y + n.lobes[k + 1], n.lobes[k + 2] * 0.9, 0.45, false);
		}
	}
	for (const e of edges) {
		for (let k = 0; k < e.halves.length - 1; k++) {
			const ax = e.pts[k * 2];
			const ay = e.pts[k * 2 + 1];
			const bx = e.pts[k * 2 + 2];
			const by = e.pts[k * 2 + 3];
			line(F, ax, ay, e.halves[k], bx, by, e.halves[k + 1], e.rough, e.main || nodes[e.a].kind !== 'cave' || nodes[e.b].kind !== 'cave');
			if (e.flooded) line(L, ax, ay, e.halves[k] + 1.5, bx, by, e.halves[k + 1] + 1.5, 0.2, false);		}
	}
	for (const c of cuts) {
		line(F, c.ax, c.ay, c.half, c.bx, c.by, c.half, 0.1, c.keep);
		if (c.flooded) line(L, c.ax, c.ay, c.half + 1.5, c.bx, c.by, c.half + 1.5, 0.1, false);
	}
	log('caves opened');

	// Pillars of rock left standing in the wide caves.
	for (let j = 0; j < h; j++) {
		for (let i = 0; i < w; i++) {
			const at = j * w + i;
			const u = i + 0.5;
			const v = j + 0.5;
			let f = F[at];
			if (f > 2.6) {
				if (guard[at]) continue;
				const n = fbm(u / 17, v / 17, seed + 21, 3);
				if (n > 0.4) f = Math.min(f, (0.46 - n) * 45);
			}
			F[at] = f;
		}
	}
	// Nothing threads into a city, a fort or a made road but its own passages.
	for (const n of nodes) {
		if (n.kind === 'cave') continue;
		const reach = n.r + 10;
		for (let j = Math.max(0, Math.floor(n.y - reach)); j <= Math.min(h - 1, Math.ceil(n.y + reach)); j++) {
			for (let i = Math.max(0, Math.floor(n.x - reach)); i <= Math.min(w - 1, Math.ceil(n.x + reach)); i++) {
				const d = Math.hypot(i + 0.5 - n.x, j + 0.5 - n.y);
				const at = j * w + i;
				if (d > n.r * 0.9 && d < reach && F[at] > 0 && F[at] < 1.3 && !guard[at]) F[at] = Math.min(F[at], -0.5);
			}
		}
	}

	/** A field of rough distances made into true ones, keeping the smooth edge the rough one had. */
	const settleField = (f: Float32Array): Grid => {
		const mask = new Uint8Array(w * h);
		for (let i = 0; i < mask.length; i++) mask[i] = f[i] > 0 ? 1 : 0;
		const out = signedDistance(mask, w, h);
		for (let i = 0; i < mask.length; i++) {
			const d = out.d[i];
			const near = 1 - smoothstep(0.8, 1.8, Math.abs(d));
			if (near > 0) out.d[i] = d + (clamp(f[i], -1.5, 1.5) - d) * near;
		}
		return out;
	};
	const cave = settleField(F);
	for (let i = 0; i < L.length; i++) L[i] = Math.min(L[i], F[i]);
	const water = settleField(L);
	log('walls and shores measured');

	// Streams: out of a lake, along the passages, to wherever they sink.
	nodes.forEach((n, i) => {
		if (!n.lake || n.kind !== 'cave' || fireAt(n.x, n.y) > 0.4 || roll() > 0.22) return;
		const all: number[] = [];
		let at = i;
		let last = -1;
		for (let step = 0, most = 2 + Math.floor(roll() * 5); step < most; step++) {
			const out = around[at].filter(([next, k]) => k !== last && !edges[k].flooded && nodes[next].kind === 'cave');
			if (!out.length) break;
			const [next, k] = out[Math.floor(roll() * out.length)];
			const e = edges[k];
			const forward = e.a === at;
			const count = e.halves.length;
			for (let j = 0; j < count; j++) {
				const p = forward ? j : count - 1 - j;
				all.push(e.pts[p * 2], e.pts[p * 2 + 1], Math.min(0.9, e.halves[p] * 0.3) * (0.7 + 0.3 * Math.min(1, all.length / 60)));
			}
			last = k;
			at = next;
			if (nodes[at].lake) break;
		}
		if (all.length > 6) streams.push({ points: new Float32Array(all) });
	});

	// ----------------------------------------------------- what has been built

	const open = (x: number, y: number) => sampleLinear(cave, x, y);
	const wet = (x: number, y: number) => sampleLinear(water, x, y) > -0.6;
	/** The passages that lead out of a place, each as far as `reach` from its middle: its roads follow them. */
	const spokes = (i: number, reach: number): Spoke[] =>
		around[i].map(([, k]) => {
			const e = edges[k];
			const forward = e.a === i;
			const n = e.halves.length;
			const pts: number[] = [];
			for (let j = 0; j < n; j++) {
				const p = forward ? j : n - 1 - j;
				pts.push(e.pts[p * 2], e.pts[p * 2 + 1]);
				if (Math.hypot(e.pts[p * 2] - nodes[i].x, e.pts[p * 2 + 1] - nodes[i].y) > reach) break;
			}
			return pts;
		});
	// Each place is known from far off by the colour of its lights: the drow's violet, the forges' red, the market's lamps, a house's crimson.
	const known_as = (cavern: number, glow: RGB) => Object.assign(works.seats[works.seats.length - 1], { cavern, glow });
	cityOfHouses(works, { x: zx, y: zy, radius: zr * 0.74, spokes: spokes(zhar, zr * 0.74), open, wet });
	known_as(zr, [170, 112, 255]);
	fortress(works, { x: tx, y: ty, radius: tr * 0.6, cavern: tr * 1.2, spokes: spokes(thorns, tr * 1.15), open, wet });
	known_as(tr, [255, 104, 44]);
	market(works, { x: ox, y: oy, radius: or * 0.74, spokes: spokes(orutal, or * 0.74), open, wet });
	known_as(or, [255, 214, 120]);
	hold(works, { x: fx, y: fy, toward: carriers, open, wet });
	known_as(15, [255, 60, 96]);
	const late: Works = { ...works, roll: dice(seed * 977 + 3) };
	if (ruin >= 0) forgeRuin(late, { x: nodes[ruin].x, y: nodes[ruin].y, radius: nodes[ruin].r, fire: ruinFire, open, wet });

	// What is on the way somewhere: the roads and what they pass through, what was dug, and the places themselves.
	let travelled = grid(qw, qh);
	const mark = (x: number, y: number, reach: number) => {
		for (let j = Math.max(0, Math.floor((y - reach) / Q)); j <= Math.min(qh - 1, Math.floor((y + reach) / Q)); j++) {
			for (let i = Math.max(0, Math.floor((x - reach) / Q)); i <= Math.min(qw - 1, Math.floor((x + reach) / Q)); i++) {
				if (Math.hypot((i + 0.5) * Q - x, (j + 0.5) * Q - y) <= reach) travelled.d[j * qw + i] = 1;
			}
		}
	};
	for (const e of edges) {
		if (!e.main) continue;
		for (let k = 0; k < e.halves.length; k++) mark(e.pts[k * 2], e.pts[k * 2 + 1], e.halves[k] + 5);
	}
	nodes.forEach((n, i) => {
		if (n.kind !== 'cave' || onRoute[i] || n.up > 1) mark(n.x, n.y, n.r * 1.2 + 5);
	});
	for (const c of cuts) {
		const steps = Math.max(1, Math.ceil(Math.hypot(c.bx - c.ax, c.by - c.ay) / 3));
		for (let k = 0; k <= steps; k++) mark(c.ax + ((c.bx - c.ax) * k) / steps, c.ay + ((c.by - c.ay) * k) / steps, c.half + 4);
	}
	travelled = blur(travelled, 1.6);

	// Where the fire has come out of its lake the rock round it is as hot as the lake's own.
	for (const [ax, ay, bx, by] of embers) {
		for (let j = 0; j < qh; j++) {
			for (let i = 0; i < qw; i++) {
				const far = toSegment((i + 0.5) * Q, (j + 0.5) * Q, ax, ay, bx, by);
				if (far > 80) continue;
				const hot = 0.82 * Math.exp(-((far / 21) ** 2));
				if (hot > fire.d[j * qw + i]) fire.d[j * qw + i] = hot;
			}
		}
	}

	// And what lives in the caves nobody lives in.
	const { tally, first } = scatterLife(late, {
		dens: nodes.filter((n) => n.kind === 'cave'),
		seats: works.seats,
		warm: (x, y) => sampleLinear(warm, x / Q, y / Q),
		wrong: (x, y) => sampleLinear(wrong, x / Q, y / Q),
		fire: fireAt,
		known: (x, y) => sampleLinear(travelled, x / Q, y / Q),
		open,
		water: (x, y) => sampleLinear(water, x, y)
	});
	log(Object.entries(tally).map(([what, count]) => `${count} ${what}${first[what] ? ` (one at ${(first[what][0] / w).toFixed(4)}, ${(first[what][1] / h).toFixed(4)})` : ''}`).join(', '));
	const temple = places.temple
		? { x: places.temple.at[0] * w, y: places.temple.at[1] * h, r: places.temple.size * w, show: places.temple.show ?? 1, tops: pillars.flatMap((p) => p.at) }
		: null;

	// A way up: a shaft in the floor of its cave, and the cold light that comes down it.
	for (const n of nodes) {
		if (!n.up) continue;
		const r = 0.55 + 0.3 * n.up;
		works.blocks.push({ x: n.x, y: n.y, hl: r, hw: r, c: 1, s: 0, tall: 0, r: 168, g: 172, b: 178, round: true, flat: true });
		works.blocks.push({ x: n.x, y: n.y, hl: r * 0.62, hw: r * 0.62, c: 1, s: 0, tall: 0, r: 26, g: 28, b: 34, round: true, flat: true });
		works.lights.push({ x: n.x, y: n.y, reach: 3.5 + 2.4 * n.up, r: 190, g: 208, b: 238, power: 0.34 + 0.12 * n.up });
	}
	log(`${works.blocks.length} things built, ${works.lights.length} lights, ${streams.length} streams`);

	return { w, h, cave, water, warm, wrong, fire, above, known: travelled, coast: survey.coast, blocks: works.blocks, yards: works.yards, ways, lights: works.lights, streams, seats: works.seats, temple };
}
