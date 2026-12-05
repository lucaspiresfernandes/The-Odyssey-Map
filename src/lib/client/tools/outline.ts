// The outlines a region is given when it is dragged out instead of laid a
// corner at a time: a box, from one corner to the other, and a circle, from
// its middle out. Either is kept as corners like any other region, so it
// is reshaped by them afterwards. And the outline a region has once it is
// moved to another spot of the map.

import type { Point } from '#lib/shared/types.ts';

/** How a region is drawn: a corner at each click, or one of the two shapes dragged out. */
export type RegionShape = 'corners' | 'box' | 'circle';

/** How many corners a circle is kept as: enough to look round, few enough to reshape by hand. */
export const CIRCLE_CORNERS = 32;

const onMap = (n: number) => Math.min(1, Math.max(0, n));

/**
 * The four corners of a box dragged from `a` to `b` on a map `W` by `H`
 * pixels. With `even` its sides are as long as each other on the map: a
 * square, as big as the drag is long and the map has room for.
 */
export function boxOutline(a: Point, b: Point, W: number, H: number, even = false): Point[] {
	const [ax, ay] = [onMap(a[0]), onMap(a[1])];
	let [bx, by] = [onMap(b[0]), onMap(b[1])];
	if (even) {
		const right = b[0] >= ax;
		const down = b[1] >= ay;
		const side = Math.min(
			Math.max(Math.abs(bx - ax) * W, Math.abs(by - ay) * H),
			(right ? 1 - ax : ax) * W,
			(down ? 1 - ay : ay) * H
		);
		bx = ax + (right ? side : -side) / W;
		by = ay + (down ? side : -side) / H;
	}
	return [
		[ax, ay],
		[bx, ay],
		[bx, by],
		[ax, by]
	];
}

/**
 * An outline picked up and put down somewhere else: the same corners, with
 * the middle of the box around them at `middle`, or as near to it as keeps
 * the whole of it on the map. It is neither turned nor resized.
 */
export function movedOutline(points: Point[], middle: Point): Point[] {
	const xs = points.map(([x]) => x);
	const ys = points.map(([, y]) => y);
	const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
	const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
	const dx = Math.min(1 - x1, Math.max(-x0, middle[0] - (x0 + x1) / 2));
	const dy = Math.min(1 - y1, Math.max(-y0, middle[1] - (y0 + y1) / 2));
	return points.map(([x, y]) => [onMap(x + dx), onMap(y + dy)]);
}

/**
 * The corners of a circle around `middle` that reaches `rim`, round on a
 * map `W` by `H` pixels. Where it would run off the map it follows the
 * map's edge instead, with a corner only where it leaves the edge again.
 */
export function circleOutline(middle: Point, rim: Point, W: number, H: number): Point[] {
	const [cx, cy] = [onMap(middle[0]), onMap(middle[1])];
	const reach = Math.hypot((rim[0] - cx) * W, (rim[1] - cy) * H);
	const round: Point[] = [];
	for (let i = 0; i < CIRCLE_CORNERS; i++) {
		// From the top, clockwise.
		const turn = (i / CIRCLE_CORNERS) * Math.PI * 2 - Math.PI / 2;
		const at: Point = [
			onMap(cx + (Math.cos(turn) * reach) / W),
			onMap(cy + (Math.sin(turn) * reach) / H)
		];
		// Several of them can be held back to the same corner of the map.
		const last = round.at(-1);
		if (!last || last[0] !== at[0] || last[1] !== at[1]) round.push(at);
	}
	const first = round[0];
	const last = round.at(-1)!;
	if (round.length > 1 && first[0] === last[0] && first[1] === last[1]) round.pop();

	// Along an edge of the map, only the two ends of the run are corners.
	const along = (p: Point, q: Point, r: Point) =>
		[0, 1].some(
			(axis) => (p[axis] === 0 || p[axis] === 1) && p[axis] === q[axis] && q[axis] === r[axis]
		);
	return round.filter(
		(at, i) => !along(round.at(i - 1)!, at, round[(i + 1) % round.length])
	);
}
