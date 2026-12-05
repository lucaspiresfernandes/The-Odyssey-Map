// One painter of the big map: a thread of its own, given the world when it
// starts and then one window after another, which it paints just as
// ploania.ts would and hands back. See saveHd there.

import { parentPort, workerData } from 'node:worker_threads';
import { paint, type Fields, type View } from './paint.ts';
import { drawTown, farmsOf, fellingOf, groundOf, type Town } from './settle.ts';
import type { Patch } from './terrain.ts';

/** All a painter has to know. Its big arrays are in shared memory, so every painter reads the same ones. */
export interface World {
	fields: Fields;
	ground: Patch;
	town: Town | null;
	/** Whether the land round the cities is left as grass. */
	wild: boolean;
}

/** A window to paint: a view without the things the painter has already. */
export type Window = Pick<View, 'x0' | 'y0' | 'x1' | 'y1' | 'width' | 'height' | 'riverLeast' | 'seed'>;

const { fields, ground, town, wild } = workerData as World;
const built = town ? groundOf(town) : undefined;
const farms = town && !wild ? farmsOf(town) : undefined;
const felled = town ? fellingOf(town) : undefined;

parentPort!.on('message', (window: Window) => {
	const view: View = { ...window, ground };
	const rgb = paint(fields, { ...view, built, farms, felled });
	if (town) drawTown(rgb, view, town);
	// Handed over, not copied.
	parentPort!.postMessage(rgb, [rgb.buffer as ArrayBuffer]);
});
