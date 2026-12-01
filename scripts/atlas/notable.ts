// What stands at the heart of a town besides houses: a market, a mansion
// in its garden, a temple, a walled graveyard with its tomb, a keep, a
// guildhall, an inn round its yard, a park, warehouses, an arena. Each is
// laid out on its own patch of ground from a few simple shapes, facing any
// way, in the colours of the people whose town it is. The last, a hold, is
// no part of a town: it is what stands where a patch is too small for one.

import type { Building, People, Plot } from './settle.ts';

type RGB = [number, number, number];

export type Kind = 'market' | 'mansion' | 'tomb' | 'temple' | 'keep' | 'guildhall' | 'inn' | 'park' | 'stores' | 'arena' | 'hold';

export interface Notable {
	/** How far it reaches from its middle: houses keep that far off. */
	reach: number;
	buildings: Building[];
	plots: Plot[];
}

/** How far each kind reaches, so that room can be found for one before it is laid out. */
export const REACH: Record<Kind, number> = {
	market: 3.1,
	mansion: 3,
	tomb: 2.8,
	temple: 2.8,
	keep: 3.4,
	guildhall: 2.6,
	inn: 2.2,
	park: 3,
	stores: 2.5,
	arena: 3,
	hold: 3.5
};

/** How often each people builds each kind, against the others. */
export const TASTE: Record<string, Partial<Record<Kind, number>>> = {
	common: { mansion: 4, inn: 3, temple: 2, guildhall: 2, tomb: 1.5, park: 1.5, stores: 2, market: 1.5 },
	elven: { park: 4, mansion: 3, temple: 3, tomb: 1, market: 1, guildhall: 1 },
	dragonpeak: { tomb: 3, temple: 3, mansion: 2, stores: 2, market: 1.5, guildhall: 2, inn: 1 },
	'tharuz-khadir': { guildhall: 4, stores: 4, temple: 2, tomb: 2, market: 2, mansion: 2, inn: 2 }
};

export const AWNINGS: RGB[] = [
	[196, 62, 52],
	[228, 196, 92],
	[72, 112, 172],
	[236, 232, 220],
	[96, 150, 92],
	[214, 132, 60]
];
const LAWN: RGB = [118, 156, 86];
const WATER: RGB = [100, 158, 190];

const shade = ([r, g, b]: RGB, by: number): RGB => [r * by, g * by, b * by];

export function notable(kind: Kind, x: number, y: number, turn: number, who: People, roll: () => number): Notable {
	const c = Math.cos(turn);
	const s = Math.sin(turn);
	const buildings: Building[] = [];
	const plots: Plot[] = [];
	const pick = (from: RGB[]) => from[Math.floor(roll() * from.length)];
	const rich = () => pick(who.rich);
	const paved = shade(who.lane, 0.97);

	// Everything below is placed in the notable's own frame: lx along it, ly across it.
	const at = (lx: number, ly: number): [number, number] => [x + lx * c - ly * s, y + lx * s + ly * c];
	/** A building with a ridged roof, or a flat one. `across` turns it a quarter round. */
	const box = (lx: number, ly: number, hl: number, hw: number, tall: number, [r, g, b]: RGB, flat = false, across = false) => {
		const [bx, by] = at(lx, ly);
		buildings.push({ x: bx, y: by, hl, hw, c: across ? -s : c, s: across ? c : s, tall, r, g, b, round: false, flat });
	};
	const drum = (lx: number, ly: number, radius: number, tall: number, [r, g, b]: RGB, flat = false) => {
		const [bx, by] = at(lx, ly);
		buildings.push({ x: bx, y: by, hl: radius, hw: radius, c: 1, s: 0, tall, r, g, b, round: true, flat });
	};
	const ground = (lx: number, ly: number, hl: number, hw: number, [r, g, b]: RGB, wall = false) => {
		const [px, py] = at(lx, ly);
		plots.push({ x: px, y: py, hl, hw, c, s, r, g, b, wall });
	};
	const tree = (lx: number, ly: number, dark = false) => {
		const tone = 0.85 + 0.3 * roll();
		drum(lx, ly, 0.26 + 0.16 * roll(), 0.5, dark ? [50 * tone, 82 * tone, 56 * tone] : [70 * tone, 112 * tone, 60 * tone]);
	};

	switch (kind) {
		case 'market': {
			// Rows of stalls under bright awnings, round a fountain.
			ground(0, 0, 2.6, 1.9, paved);
			for (const ly of [-1.15, 0, 1.15]) {
				for (let lx = -2; lx <= 2.01; lx += 0.8) {
					if ((ly === 0 && Math.abs(lx) < 0.6) || roll() < 0.12) continue;
					box(lx + (roll() - 0.5) * 0.15, ly + (roll() - 0.5) * 0.2, 0.27, 0.19, 0.14, pick(AWNINGS), true);
				}
			}
			drum(0, 0, 0.42, 0.12, who.stone, true);
			drum(0, 0, 0.25, 0, WATER, true);
			break;
		}
		case 'mansion': {
			// A house with two wings, in a walled garden.
			const roof = rich();
			ground(0, 0, 2.3, 1.9, LAWN, true);
			box(0, -0.75, 1.35, 0.5, 0.8, roof);
			box(-1, 0.2, 0.55, 0.42, 0.7, roof, false, true);
			box(1, 0.2, 0.55, 0.42, 0.7, roof, false, true);
			ground(0, 0.75, 0.16, 0.9, paved);
			for (let k = 0, n = 5 + Math.floor(roll() * 4); k < n; k++) {
				const lx = (roll() - 0.5) * 4;
				if (Math.abs(lx) < 0.35) continue;
				tree(lx, 0.95 + roll() * 0.65);
			}
			break;
		}
		case 'tomb': {
			// A domed tomb on its plinth, and the graves around it, behind a wall.
			ground(0, 0, 2.1, 1.7, [126, 140, 104], true);
			box(-0.95, 0, 0.72, 0.72, 0.35, who.stone, true);
			drum(-0.95, 0, 0.5, 0.9, shade(who.stone, 1.16));
			for (let lx = 0.25; lx <= 1.8; lx += 0.4) {
				for (let ly = -1.25; ly <= 1.26; ly += 0.42) {
					if (roll() < 0.25) continue;
					box(lx, ly, 0.12, 0.07, 0.08, [206, 204, 196], true);
				}
			}
			tree(-1.7, -1.3, true);
			tree(-1.7, 1.3, true);
			if (roll() < 0.6) tree(-0.1, -1.35, true);
			break;
		}
		case 'temple': {
			// A long nave crossed near one end, a tower at the other, a round apse.
			const roof = who.hall;
			ground(0, 0, 2.5, 1.5, paved);
			box(0, 0, 1.6, 0.5, 1, roof);
			box(0.6, 0, 1.05, 0.44, 1, roof, false, true);
			drum(1.6, 0, 0.5, 0.9, shade(roof, 0.92));
			if (who.round > 0.5) drum(-1.95, 0, 0.45, 2.2, shade(who.stone, 1.05));
			else box(-1.95, 0, 0.42, 0.42, 2.2, who.stone, true);
			break;
		}
		case 'keep': {
			// A square keep in a walled yard, a tower at each corner.
			const stone = shade(who.stone, 0.8);
			ground(0, 0, 2.3, 2.3, shade(who.stone, 0.92), true);
			box(0.3, -0.3, 0.95, 0.95, 1.9, stone, true);
			box(0.3, -0.3, 0.6, 0.6, 2.1, shade(stone, 1.12), true);
			box(-1.3, 1.1, 0.75, 0.36, 0.6, rich());
			box(0, 2.3, 0.5, 0.3, 1.2, stone, true);
			for (const [lx, ly] of [
				[-2.3, -2.3],
				[2.3, -2.3],
				[-2.3, 2.3],
				[2.3, 2.3]
			]) {
				drum(lx, ly, 0.44, 1.5, stone, true);
			}
			break;
		}
		case 'guildhall': {
			// A big hall with an annex and a clock tower.
			const roof = rich();
			ground(0, 0, 2.1, 1.5, paved);
			box(0, -0.3, 1.7, 0.66, 1, roof);
			box(-0.95, 0.75, 0.6, 0.4, 0.7, roof, false, true);
			box(1.25, 0.75, 0.38, 0.38, 1.7, who.stone, true);
			break;
		}
		case 'inn': {
			// Four ranges round a yard, with a gap for the gate.
			const roof = pick(who.roofs);
			ground(0, 0, 1.2, 1, paved);
			box(0, -1.05, 1.55, 0.36, 0.55, roof);
			box(-0.85, 1.05, 0.7, 0.36, 0.55, roof);
			box(0.95, 1.05, 0.6, 0.36, 0.55, roof);
			box(-1.2, 0, 0.7, 0.35, 0.55, roof, false, true);
			box(1.2, 0, 0.7, 0.35, 0.55, roof, false, true);
			break;
		}
		case 'park': {
			// Lawn, a pond, a path across, trees.
			ground(0, 0, 2.4, 1.9, LAWN);
			ground(0, 0, 2.4, 0.13, paved);
			const side = roll() < 0.5 ? -1 : 1;
			drum(0.9 * side, -0.95, 0.62, 0, WATER, true);
			for (let k = 0, n = 10 + Math.floor(roll() * 5); k < n; k++) {
				const lx = (roll() - 0.5) * 4.4;
				const ly = (roll() - 0.5) * 3.4;
				if (Math.abs(ly) < 0.4 || Math.hypot(lx - 0.9 * side, ly + 0.95) < 0.95) continue;
				tree(lx, ly);
			}
			break;
		}
		case 'stores': {
			// Long warehouses side by side.
			ground(0, 0, 2, 1.6, paved);
			for (const ly of [-1.05, 0, 1.05]) {
				const tone = 0.88 + 0.24 * roll();
				box((roll() - 0.5) * 0.3, ly, 1.5 + roll() * 0.25, 0.4, 0.6, [112 * tone, 86 * tone, 64 * tone]);
			}
			break;
		}
		case 'arena': {
			// Tiers of seats round a ring of sand.
			drum(0, 0, 2.7, 1.1, who.stone, true);
			drum(0, 0, 2.15, 0.7, shade(who.stone, 1.1), true);
			drum(0, 0, 1.55, 0, [216, 198, 152], true);
			break;
		}
		case 'hold': {
			// Not a town's sight but a place of its own, and one building: the biggest there is.
			// A great square keep with a round tower at each corner, a taller tower rising from
			// the back of it, a roofed hall before that, and the gatehouse out in front.
			const stone = shade(who.stone, 0.8);
			const roof = rich();
			box(0, 0, 2.3, 2.3, 1.9, stone, true);
			box(0, 0, 1.9, 1.9, 2, shade(stone, 1.12), true);
			box(0, 2.5, 0.62, 0.45, 2.2, shade(stone, 0.92), true);
			box(0, 0.95, 1.25, 0.5, 2.4, roof);
			box(0, -0.7, 1, 1, 3.2, stone, true);
			box(0, -0.7, 0.7, 0.7, 3.4, roof);
			for (const [lx, ly] of [
				[-2.3, -2.3],
				[2.3, -2.3],
				[-2.3, 2.3],
				[2.3, 2.3]
			]) {
				drum(lx, ly, 0.78, 2.6, stone, true);
				drum(lx, ly, 0.56, 2.8, roof);
			}
			break;
		}
	}
	return { reach: REACH[kind], buildings, plots };
}
