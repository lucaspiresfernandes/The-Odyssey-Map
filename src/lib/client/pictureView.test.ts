import { expect, test } from 'bun:test';
import { fit, gesture, maxZoom, movePicture, pictureOffset } from './pictureView.ts';

test('zoom keeps the detail under the cursor even after a pan', () => {
	const at = { x: 40, y: -20 };
	const view = { x: 10, y: 20, k: 2 };
	const closer = movePicture(view, 4, at);
	expect(closer).toEqual({ x: -20, y: 60, k: 4 });
	expect(movePicture(closer, 2, at)).toEqual(view);
});

test('a drag follows one finger and a pinch follows the moving midpoint', () => {
	const start = gesture([{ x: 10, y: 30 }]);
	const end = gesture([{ x: 20, y: 15 }]);
	expect(movePicture({ ...fit, k: 2 }, 2, start, end)).toEqual({ x: 10, y: -15, k: 2 });

	const from = gesture([{ x: -20, y: 0 }, { x: 20, y: 0 }]);
	const to = gesture([{ x: -30, y: 15 }, { x: 50, y: 15 }]);
	expect(movePicture(fit, to.distance / from.distance, from, to)).toEqual({ x: 10, y: 15, k: 2 });
});

test('zoom stops at fit and at the maximum magnification', () => {
	const centre = { x: 0, y: 0 };
	expect(movePicture(fit, 0.5, centre)).toEqual(fit);
	expect(movePicture(fit, 100, centre).k).toBe(maxZoom);
});

test('dragging stops at either edge and centres a picture smaller than the window', () => {
	expect(pictureOffset(-350, 900, 500)).toBe(-200);
	expect(pictureOffset(350, 900, 500)).toBe(200);
	expect(pictureOffset(80, 900, 500)).toBe(80);
	expect(pictureOffset(350, 400, 500)).toBe(0);
});
