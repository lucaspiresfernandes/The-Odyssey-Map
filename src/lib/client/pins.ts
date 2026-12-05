// How big the pins of a world map are on screen. A pin is drawn 32 by 42
// pixels and scaled from there, by how far in the map is zoomed: the closer,
// the more room there is between them.

import { within, type Stage } from './stage.svelte.ts';

/** What of a stage says how far in it is zoomed. */
type Zoomed = Pick<Stage, 'view' | 'fitK' | 'maxK'>;

/**
 * How big a pin is with the whole map in view: 1 is as it is drawn. From
 * there they grow as the map is zoomed in, to be as they are drawn when it
 * is zoomed in all the way.
 */
const PIN_SIZE = 0.75;
/**
 * Zoomed out past the whole map, the pins shrink along with it, down to this
 * much of that size: a crowd of them keeps as far apart as it was.
 */
const PIN_SMALLEST = 0.6;

/** How tall a pin stands over its spot as it is drawn, and how far it reaches to either side. */
const PIN_HEIGHT = 44;
const PIN_REACH = 16;

/** How big the pins are at this zoom, against how they are drawn. */
export function pinSize(stage: Zoomed): number {
	const zoom = stage.view.k / stage.fitK;
	if (zoom <= 1) return PIN_SIZE * Math.max(zoom, PIN_SMALLEST);
	// Each doubling of the zoom adds as much as the last.
	const furthest = Math.log(stage.maxK / stage.fitK);
	const way = furthest > 0 ? within(Math.log(zoom) / furthest, 0, 1) : 1;
	return PIN_SIZE + (1 - PIN_SIZE) * way;
}

/** How tall a pin stands over its spot at this zoom, on screen. */
export function pinHeight(stage: Zoomed): number {
	return PIN_HEIGHT * pinSize(stage);
}

/** How far a pin reaches to either side of its spot at this zoom, on screen. */
export function pinReach(stage: Zoomed): number {
	return PIN_REACH * pinSize(stage);
}
