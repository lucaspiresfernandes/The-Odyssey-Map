import { expect, test } from 'bun:test';
import { uploadBatch, withItem } from './gallery-upload';
import type { GalleryItem } from '../shared/types';

test('two uploads overlap, a failure leaves the others intact and selection order is preserved', async () => {
	const fetchBefore = globalThis.fetch;
	const names = ['A', 'B', 'bad', 'pending', 'C'];
	const files = names.map((name) => new File(['picture'], name));
	const errors: string[] = [];
	const pending: string[] = [];
	let items: GalleryItem[] = [];
	let progress = 0;
	let active = 0;
	let peak = 0;
	let first!: () => void;
	const slow = new Promise<void>((resolve) => { first = resolve; });
	try {
		globalThis.fetch = (async (_url, init) => {
			const file = (init!.body as FormData).get('file') as File;
			peak = Math.max(peak, ++active);
			if (file.name === 'A') await slow;
			if (file.name === 'C') first();
			active--;
			if (file.name === 'bad') return Response.json({ ok: false, error: 'bad file' });
			if (file.name === 'pending') return Response.json({ ok: true, preparing: { name: 'pending' } });
			return Response.json({ ok: true, item: { id: file.name, name: file.name } });
		}) as typeof fetch;
		const added = await uploadBatch('campaign', files, 'map',
			(item) => { items = withItem(items, item); },
			(item) => pending.push(item.name),
			(message) => errors.push(message),
			() => progress++
		);
		expect(peak).toBe(2);
		expect(progress).toBe(files.length);
		expect(pending).toEqual(['pending']);
		expect(errors).toEqual(['bad file']);
		expect(added.map((item) => item.name)).toEqual(['A', 'B', 'C']);
		expect(withItem(items, added[0])).toEqual(added);
	} finally {
		globalThis.fetch = fetchBefore;
	}
});
