import sharp from 'sharp';
import { LIMITS } from '../shared/types';
import { recordTime } from './performance';

// Sharp's setting is process-wide. Keep it steady across overlapping jobs.
sharp.concurrency(2);
// A cached header read can keep the original locked after deletion on Windows.
if (process.platform === 'win32') sharp.cache(false);

interface Waiting {
	bytes: number;
	start: () => void;
}

/** FIFO so a stream of thumbnails cannot starve a large map. */
export class ImageQueue {
	private waiting: Waiting[] = [];
	private running = 0;
	private used = 0;

	constructor(private budget: number) {}

	private pump() {
		while (this.running < 2 && this.waiting.length) {
			const next = this.waiting[0];
			if (this.used + next.bytes > this.budget) break;
			this.waiting.shift();
			this.used += next.bytes;
			this.running++;
			next.start();
		}
	}

	async run<T>(operation: string, estimate: number, work: () => Promise<T>): Promise<T> {
		if (!Number.isFinite(estimate) || estimate <= 0 || estimate > this.budget) {
			throw new Error('Image exceeds the processing budget.');
		}
		// A job needing more than half the budget runs alone.
		const bytes = estimate > this.budget / 2 ? this.budget : Math.ceil(estimate);
		const queued = performance.now();
		await new Promise<void>((start) => {
			this.waiting.push({ bytes, start });
			this.pump();
		});
		const began = performance.now();
		let failed = true;
		try {
			const result = await work();
			failed = false;
			return result;
		} finally {
			this.running--;
			this.used -= bytes;
			this.pump();
			recordTime(operation, began, failed, began - queued, estimate);
		}
	}
}

export const images = new ImageQueue(LIMITS.imageMemory);
