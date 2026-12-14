import {
	LIMITS, type GalleryAddition, type GalleryItem, type GalleryKind, type PreparingItem
} from '../shared/types';

/** Two in flight. Finish the batch even when a file fails, and return only
 * its own additions in the order the user selected them. */
export async function uploadBatch(
	campaignId: string,
	files: File[],
	kind: GalleryKind,
	onitem: (item: GalleryItem) => void,
	onpending: (item: PreparingItem) => void,
	onerror: (message: string) => void,
	progress?: () => void
): Promise<GalleryItem[]> {
	const limit = kind === 'map' ? LIMITS.imageBytes : LIMITS.tokenImageBytes;
	const added: GalleryItem[] = [];
	const pending = files.entries();
	async function worker() {
		for (const [index, file] of pending) {
			try {
				if (file.size > limit) {
					const what = kind === 'map' ? 'Map images' : 'Token pictures';
					throw new Error(`${what} can be up to ${limit / 1024 ** 2} MB. “${file.name}” is bigger.`);
				}
				const body = new FormData();
				body.set('kind', kind);
				body.set('file', file);
				const response = await fetch(`/c/${campaignId}/gallery?delta=1`, { method: 'POST', body });
				const result = await response.json().catch(() => null) as GalleryAddition | null;
				if (!result?.ok) throw new Error(result?.error || `“${file.name}” couldn't be added.`);
				if ('item' in result) {
					added[index] = result.item;
					onitem(result.item);
				} else {
					onpending(result.preparing);
				}
			} catch (err) {
				onerror((err as Error).message);
			} finally {
				progress?.();
			}
		}
	}
	await Promise.all([worker(), worker()]);
	return added.filter(Boolean);
}

export function withItem(items: GalleryItem[], item: GalleryItem) {
	if (items.some((existing) => existing.id === item.id)) return items;
	return [...items, item].sort((a, b) => a.name.localeCompare(b.name));
}
