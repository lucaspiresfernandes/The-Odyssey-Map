import { describe, expect, test } from 'bun:test';
import type { Point } from '#lib/shared/types.ts';
import { CIRCLE_CORNERS, boxOutline, circleOutline, movedOutline } from './outline.ts';

// A map twice as wide as it is tall.
const W = 2000;
const H = 1000;
const px = ([x, y]: Point): Point => [x * W, y * H];

describe('a region dragged out as a box', () => {
	test('has the two corners of the drag, and the two across from them', () => {
		expect(boxOutline([0.2, 0.3], [0.6, 0.8], W, H)).toEqual([
			[0.2, 0.3],
			[0.6, 0.3],
			[0.6, 0.8],
			[0.2, 0.8]
		]);
	});

	test('stops at the edge of the map', () => {
		expect(boxOutline([0.5, 0.5], [1.4, -0.2], W, H)[2]).toEqual([1, 0]);
	});

	test('with Shift is a square on the map, whichever way it is dragged', () => {
		const [a, , c] = boxOutline([0.5, 0.5], [0.4, 0.9], W, H, true).map(px);
		// 400 pixels down and 200 to the left: the longer of the two.
		expect(c[0] - a[0]).toBeCloseTo(-400);
		expect(c[1] - a[1]).toBeCloseTo(400);
	});

	test('a square is no bigger than the map has room for', () => {
		const [a, , c] = boxOutline([0.5, 0.8], [0.9, 0.9], W, H, true).map(px);
		expect(c[1]).toBeCloseTo(H);
		expect(c[0] - a[0]).toBeCloseTo(200);
	});
});

describe('a region moved to another spot', () => {
	// A triangle, 0.2 wide and 0.2 tall, with the middle of its box at 0.3, 0.3.
	const triangle: Point[] = [
		[0.2, 0.2],
		[0.4, 0.2],
		[0.3, 0.4]
	];

	test('has the middle of its box where it was put, and the shape it had', () => {
		const moved = movedOutline(triangle, [0.6, 0.7]);
		const want = [
			[0.5, 0.6],
			[0.7, 0.6],
			[0.6, 0.8]
		];
		moved.forEach(([x, y], i) => {
			expect(x).toBeCloseTo(want[i][0]);
			expect(y).toBeCloseTo(want[i][1]);
		});
	});

	test('stays whole on the map when it is put by the edge', () => {
		const moved = movedOutline(triangle, [0.98, -0.5]);
		const xs = moved.map(([x]) => x);
		const ys = moved.map(([, y]) => y);
		expect(Math.max(...xs)).toBe(1);
		expect(Math.min(...ys)).toBe(0);
		// As wide and as tall as it was.
		expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.2);
		expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.2);
	});

	test('one as big as the map has nowhere to go', () => {
		const whole = boxOutline([0, 0], [1, 1], W, H);
		expect(movedOutline(whole, [0.2, 0.9])).toEqual(whole);
	});
});

describe('a region dragged out as a circle', () => {
	test('is round on the map, not in its fractions', () => {
		const middle: Point = [0.5, 0.5];
		const round = circleOutline(middle, [0.6, 0.5], W, H);
		expect(round).toHaveLength(CIRCLE_CORNERS);
		const [mx, my] = px(middle);
		for (const corner of round.map(px)) {
			expect(Math.hypot(corner[0] - mx, corner[1] - my)).toBeCloseTo(200);
		}
	});

	test('follows the edge of the map where it would run off it', () => {
		const round = circleOutline([0.5, 0.9], [0.5, 0.5], W, H);
		for (const [x, y] of round) {
			expect(x).toBeGreaterThanOrEqual(0);
			expect(y).toBeLessThanOrEqual(1);
		}
		// The flat side along the bottom has a corner at each end and none between.
		expect(round.filter(([, y]) => y === 1)).toHaveLength(2);
	});

	test('one that swallows the map is the map', () => {
		const round = circleOutline([0.5, 0.5], [3, 3], W, H);
		expect(round).toHaveLength(4);
		expect(round).toContainEqual([0, 0]);
		expect(round).toContainEqual([1, 1]);
	});
});
