import { expect, test } from 'bun:test';
import type { Broadcast } from '../shared/types';
import { dated, galleryChanged } from './bridge';

test('one busy campaign cannot delay another, and gallery changes share one notice', async () => {
	const fetchBefore = globalThis.fetch;
	const deliveries: Broadcast[] = [];
	let finish!: () => void;
	const gate = new Promise<void>((resolve) => { finish = resolve; });
	try {
		globalThis.fetch = (async (_url, init) => {
			const message: Broadcast = JSON.parse(String(init?.body));
			deliveries.push(message);
			if (message.date === 'first') await gate;
			return new Response('ok');
		}) as typeof fetch;
		const first = dated('a', 'first');
		const last = dated('a', 'last');
		await dated('b', 'other');
		expect(deliveries.map((message) => message.date)).toEqual(['first', 'other']);
		finish();
		await Promise.all([first, last, galleryChanged('a'), galleryChanged('a')]);
		expect(deliveries[2].date).toBe('last');
		expect(deliveries.filter((message) => message.gallery)).toHaveLength(1);
	} finally {
		finish();
		globalThis.fetch = fetchBefore;
	}
});
