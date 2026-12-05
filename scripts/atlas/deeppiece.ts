// One painter of the Underdark: a thread of its own, given the dark when it
// starts and then one window after another, which it paints and hands
// back. See underdark.ts.

import { parentPort, workerData } from 'node:worker_threads';
import type { Deep } from './deep.ts';
import { paintDeep, type Window } from './deeppaint.ts';

const deep = workerData as Deep;

parentPort!.on('message', (window: Window) => {
	const rgb = paintDeep(deep, window);
	// Handed over, not copied.
	parentPort!.postMessage(rgb, [rgb.buffer as ArrayBuffer]);
});
