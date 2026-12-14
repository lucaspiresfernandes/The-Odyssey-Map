/** Lower-cased, and without accents: "Cafe" finds "Café". */
export const plain = (text: string) =>
	text
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase();

/** Keep the shelf's order and the original items, including any being prepared. */
export function byName<T extends { name: string }>(items: T[], query: string): T[] {
	const wanted = plain(query.trim());
	return wanted ? items.filter((item) => plain(item.name).includes(wanted)) : items;
}
