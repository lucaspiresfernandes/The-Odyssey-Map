import { expect, test } from 'bun:test';
import type { Broadcast } from '../shared/types';
import { dated, galleryChanged } from './bridge';

test('one busy campaign cannot delay another, and gallery changes share one notice', async () => {
	const fetchBefore = globalThis.fetch;
	const a = crypto.randomUUID();
	const b = crypto.randomUUID();
	const deliveries: Broadcast[] = [];
	let finish!: () => void;
	const gate = new Promise<void>((resolve) => { finish = resolve; });
	try {
		globalThis.fetch = (async (_url, init) => {
			const message: Broadcast = JSON.parse(String(init?.body));
			// Delayed gallery notices from earlier tests can reach this global mock.
			if (message.campaignId === a || message.campaignId === b) {
				deliveries.push(message);
				if (message.date === 'first') await gate;
			}
			return new Response('ok');
		}) as typeof fetch;
		const first = dated(a, 'first');
		const last = dated(a, 'last');
		await dated(b, 'other');
		expect(deliveries.map((message) => message.date)).toEqual(['first', 'other']);
		finish();
		await Promise.all([first, last, galleryChanged(a), galleryChanged(b), galleryChanged(a)]);
		expect(deliveries[2].date).toBe('last');
		const notices = deliveries.filter((message) => message.gallery);
		expect(notices.map((message) => message.campaignId).sort()).toEqual([a, b].sort());
	} finally {
		finish();
		globalThis.fetch = fetchBefore;
	}
});
