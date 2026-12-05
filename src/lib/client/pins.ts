// How big the pins of a world map are on screen. A pin is drawn 32 by 42
// pixels and scaled from there, so the one number below sizes them all.

import { within, type Stage } from './stage.svelte.ts';

/** How big a pin is with the whole map in view, or closer: 1 is as it is drawn. */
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
export function pinSize(stage: Pick<Stage, 'view' | 'fitK'>): number {
	return PIN_SIZE * within(stage.view.k / stage.fitK, PIN_SMALLEST, 1);
}

/** How tall a pin stands over its spot at this zoom, on screen. */
export function pinHeight(stage: Pick<Stage, 'view' | 'fitK'>): number {
	return PIN_HEIGHT * pinSize(stage);
}

/** How far a pin reaches to either side of its spot at this zoom, on screen. */
export function pinReach(stage: Pick<Stage, 'view' | 'fitK'>): number {
	return PIN_REACH * pinSize(stage);
}
