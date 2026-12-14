import { expect, test } from 'bun:test';
import { ImageQueue } from './image-queue';

test('two small jobs overlap, a third waits, and a large job gets the queue to itself', async () => {
	const queue = new ImageQueue(100);
	const started: string[] = [];
	function job(name: string, bytes: number) {
		let finish!: () => void;
		const gate = new Promise<void>((resolve) => { finish = resolve; });
		const done = queue.run('test', bytes, () => {
			started.push(name);
			return gate;
		});
		return { done, finish };
	}
	const a = job('a', 20);
	const b = job('b', 30);
	const c = job('c', 10);
	const big = job('big', 60);
	const tail = job('tail', 10);
	await Promise.resolve();
	expect(started).toEqual(['a', 'b']);
	a.finish();
	await a.done;
	expect(started).toEqual(['a', 'b', 'c']);
	b.finish();
	await b.done;
	expect(started).toHaveLength(3);
	c.finish();
	await c.done;
	expect(started).toEqual(['a', 'b', 'c', 'big']);
	big.finish();
	await big.done;
	expect(started.at(-1)).toBe('tail');
	tail.finish();
	await tail.done;
});

test('oversize and failed operations leave the full budget available', async () => {
	const queue = new ImageQueue(100);
	await expect(queue.run('test', 101, async () => 1)).rejects.toThrow('budget');
	await expect(queue.run('test', 100, async () => { throw new Error('bad'); })).rejects.toThrow('bad');
	expect(await queue.run('test', 100, async () => 42)).toBe(42);
});
