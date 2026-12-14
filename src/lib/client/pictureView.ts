import type { View } from './mapview.ts';

// Scale relative to fit, with offsets measured from the centre of the viewer.
export const fit: View = { x: 0, y: 0, k: 1 };
export const maxZoom = 8;

type Position = { x: number; y: number };

/** One finger drags. Two drag their midpoint and zoom by the change in distance. */
export function gesture([a, b]: Position[]) {
	if (!b) return { ...a, distance: 1 };
	return {
		x: (a.x + b.x) / 2,
		y: (a.y + b.y) / 2,
		distance: Math.hypot(a.x - b.x, a.y - b.y) || 1
	};
}

/** Keep the same detail under the pointer as the picture moves and scales. */
export function movePicture(view: View, zoom: number, from: Position, to = from): View {
	const k = Math.max(1, Math.min(maxZoom, zoom));
	return {
		k,
		x: to.x - (from.x - view.x) * (k / view.k),
		y: to.y - (from.y - view.y) * (k / view.k)
	};
}

/** Centre any axis that still fits, and stop at the edge on the other. */
export function pictureOffset(offset: number, size: number, viewport: number) {
	const limit = Math.max(0, (size - viewport) / 2);
	return Math.min(limit, Math.max(-limit, offset));
}
