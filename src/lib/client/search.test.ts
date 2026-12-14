import { expect, test } from 'bun:test';
import { byName } from './search.ts';

const shelf = [
	{ id: 1, name: 'The Café' },
	{ id: 2, name: 'Harbor' },
	{ id: 3, name: 'Cafe\u0301 steps' }
];

test('partial names ignore case, accents and surrounding spaces and keep shelf order', () => {
	expect(byName(shelf, '  AfE ')).toEqual([shelf[0], shelf[2]]);
	expect(byName(shelf, 'CAFÉ st')).toEqual([shelf[2]]);
});

test('clearing an unmatched search restores the full shelf', () => {
	expect(byName(shelf, 'wood')).toEqual([]);
	expect(byName(shelf, '  ')).toHaveLength(3);
	expect(byName(shelf, '')).toBe(shelf);
});
