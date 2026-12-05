// What is in the dark besides the peoples who live there: a forge-fort the
// fire drove its smiths out of, and the small signs of life that a cave has
// when nobody is in it. Mushrooms in colonies, beasts at graze on the warm
// stone, webs across the cold passages, bones, burrows, things that glow.
//
// All of it is laid out with dice of its own, after everything else, so
// that adding to it moves no cave, road or house.

import type { RGB, Seat } from './deep.ts';
import type { Works } from './deepworks.ts';

type XY = [number, number];

const shade = ([r, g, b]: RGB, by: number): RGB => [r * by, g * by, b * by];
const pick = <T>(roll: () => number, from: T[]): T => from[Math.floor(roll() * from.length)];

// ------------------------------------------------------------ the forge-fort

const IRON: RGB = [104, 98, 104];
const SOOT: RGB = [58, 52, 54];

/**
 * A forge-fort, given up. It was built beside the fire for the fire's sake,
 * and the fire has since come in: one side of it is under the lake, the
 * wall is down in a dozen places, and most of what had a roof has lost it.
 */
export function forgeRuin(works: Works, site: { x: number; y: number; radius: number; fire: number; open: (x: number, y: number) => number; wet: (x: number, y: number) => boolean }) {
	const { x, y, radius: R, fire, open, wet } = site;
	const roll = works.roll;
	// It faced the fire: its great hall lies across the way the fire came from.
	const c = Math.cos(fire);
	const s = Math.sin(fire);
	const at = (lx: number, ly: number): XY => [x + lx * c - ly * s, y + lx * s + ly * c];
	const free = (px: number, py: number, least = 0.9) => open(px, py) > least && !wet(px, py);
	const box = (px: number, py: number, hl: number, hw: number, turn: number, tall: number, [r, g, b]: RGB, flat = true) =>
		works.blocks.push({ x: px, y: py, hl, hw, c: Math.cos(turn), s: Math.sin(turn), tall, r, g, b, round: false, flat });
	const drum = (px: number, py: number, radius: number, tall: number, [r, g, b]: RGB) => works.blocks.push({ x: px, y: py, hl: radius, hw: radius, c: 1, s: 0, tall, r, g, b, round: true, flat: true });
	const rubble = (px: number, py: number, spread: number, count: number) => {
		for (let k = 0; k < count; k++) {
			const rx = px + (roll() - 0.5) * 2 * spread;
			const ry = py + (roll() - 0.5) * 2 * spread;
			if (!free(rx, ry, 0.4)) continue;
			const size = 0.14 + 0.2 * roll();
			box(rx, ry, size, size * (0.6 + 0.4 * roll()), roll() * Math.PI, 0.16, shade(IRON, 0.75 + 0.5 * roll()));
		}
	};

	// The wall: six sides, each built in lengths, and a good many of the lengths are down.
	const corners: XY[] = [];
	for (let k = 0; k < 6; k++) corners.push([Math.cos((k / 6) * Math.PI * 2 + 0.3) * R * 0.8, Math.sin((k / 6) * Math.PI * 2 + 0.3) * R * 0.8]);
	for (let k = 0; k < 6; k++) {
		const [ax, ay] = corners[k];
		const [bx, by] = corners[(k + 1) % 6];
		const turn = Math.atan2(by - ay, bx - ax) + fire;
		const lengths = 7;
		for (let j = 0; j < lengths; j++) {
			const t = (j + 0.5) / lengths;
			const [px, py] = at(ax + (bx - ax) * t, ay + (by - ay) * t);
			// The side toward the fire went first.
			const toFire = (ax + (bx - ax) * t) / (R * 0.8);
			const stands = roll() < 0.66 - 0.4 * Math.max(0, toFire);
			if (!free(px, py, 0.6)) continue;
			if (stands) box(px, py, Math.hypot(bx - ax, by - ay) / lengths / 2 + 0.05, 0.42, turn, 0.5 + 0.8 * roll(), shade(IRON, 0.9 + 0.2 * roll()));
			else rubble(px, py, 1.3, 3 + Math.floor(roll() * 4));
		}
		const [tx, ty] = at(ax, ay);
		if (!free(tx, ty, 0.6)) continue;
		if (roll() < 0.6) {
			drum(tx, ty, 1.05, 1.7, shade(IRON, 0.95));
			drum(tx, ty, 0.7, 1.9, shade(IRON, 0.7));
		} else rubble(tx, ty, 1.5, 7);
	}

	// The great hall of the forges: walls and no roof, but for one end of it.
	const hall = R * 0.34;
	const deep = R * 0.2;
	const [hx, hy] = at(R * 0.1, 0);
	const across = fire + Math.PI / 2;
	if (free(hx, hy)) {
		works.yards.push({ x: hx, y: hy, hl: hall, hw: deep, c: Math.cos(across), s: Math.sin(across), r: 84, g: 76, b: 76, wall: true });
		const [ex, ey] = at(R * 0.1, -hall * 0.62);
		box(ex, ey, hall * 0.36, deep, across, 1.3, shade(IRON, 0.82), false);
		// The stacks, in a row down its back. Two have come down across the yard.
		for (let k = 0; k < 5; k++) {
			const [px, py] = at(R * 0.1 - deep * 0.55, (k - 2) * hall * 0.4);
			if (!free(px, py)) continue;
			if (k === 1 || k === 3) {
				const fall = across + (roll() - 0.5) * 1.4 + Math.PI / 2;
				box(px - Math.cos(fall) * 1.6, py - Math.sin(fall) * 1.6, 1.9, 0.34, fall, 0.2, SOOT);
				drum(px, py, 0.5, 0.3, shade(SOOT, 0.8));
			} else {
				drum(px, py, 0.56, 2.6, SOOT);
				drum(px, py, 0.3, 2.7, [20, 18, 20]);
			}
		}
		// The hearths, cold.
		for (let k = 0; k < 4; k++) {
			const [px, py] = at(R * 0.1 + deep * 0.3, (k - 1.5) * hall * 0.42);
			if (free(px, py)) box(px, py, 0.7, 0.5, across, 0.3, [44, 40, 42]);
		}
	}

	// Workshops and sleeping halls in ranks behind it, as the Ironthew build them. Few have kept a roof.
	for (let ly = -R * 0.6; ly <= R * 0.6; ly += 2.5) {
		for (let lx = -R * 0.62; lx <= -R * 0.2; lx += 3.6) {
			if (Math.hypot(lx, ly) > R * 0.68) continue;
			const [px, py] = at(lx + (roll() - 0.5) * 0.4, ly);
			if (!free(px, py, 1.2) || roll() < 0.12) continue;
			const fate = roll();
			if (fate < 0.24) box(px, py, 1.45, 0.82, fire, 0.55 + 0.3 * roll(), shade(IRON, 0.85 + 0.25 * roll()), false);
			else if (fate < 0.8) works.yards.push({ x: px, y: py, hl: 1.45, hw: 0.82, c, s, r: 88, g: 80, b: 80, wall: true });
			else rubble(px, py, 1.3, 6);
		}
	}
	// Slag, tipped where it was nearest.
	for (let k = 0; k < 9; k++) {
		const [px, py] = at((roll() - 0.3) * R * 0.9, (roll() - 0.5) * R * 1.3);
		if (!free(px, py, 1.4)) continue;
		drum(px, py, 0.45 + 0.5 * roll(), 0.2, [50, 44, 46]);
	}
	works.seats.push({ x, y, radius: R * 0.82, fields: 0, r: 66, g: 60, b: 62 });
}

// ------------------------------------------------------------------ the wild

/** A cave, for what may live in it. */
export interface Den {
	x: number;
	y: number;
	r: number;
	lake: boolean;
}

export interface Wild {
	dens: Den[];
	/** Where people are: nothing wild is put there. */
	seats: Seat[];
	warm: (x: number, y: number) => number;
	wrong: (x: number, y: number) => number;
	fire: (x: number, y: number) => number;
	/** How much a spot is on the way somewhere: what is off the ways is drawn dimmer, as its cave is. */
	known: (x: number, y: number) => number;
	open: (x: number, y: number) => number;
	/** How far into the water a spot is: positive in it. */
	water: (x: number, y: number) => number;
}

// The caps of what grows in the cold, and of what grows in the warm. Never violet: that is the drow's.
const COLD: RGB[] = [
	[206, 204, 192],
	[176, 196, 214],
	[150, 190, 196],
	[222, 214, 180]
];
const WARM: RGB[] = [
	[118, 214, 190],
	[232, 198, 110],
	[150, 222, 150],
	[236, 150, 122],
	[96, 190, 220]
];
const BONE: RGB = [214, 206, 184];
const HIDES: RGB[] = [
	[86, 72, 64],
	[104, 92, 82],
	[70, 66, 70],
	[128, 116, 100]
];

export function scatterLife(works: Works, wild: Wild): { tally: Record<string, number>; first: Record<string, XY> } {
	const roll = works.roll;
	const tally: Record<string, number> = { colonies: 0, herds: 0, webs: 0, glows: 0, burrows: 0, bones: 0, carcasses: 0, shoals: 0 };
	/** Where the first of each sort is, for whoever wants to go and look at it. */
	const first: Record<string, XY> = {};
	const count = (what: string, at: XY) => {
		tally[what]++;
		first[what] ??= at;
	};
	const dry = (x: number, y: number, least: number) => wild.open(x, y) > least && wild.water(x, y) < -0.7;
	const lit = (x: number, y: number) => 0.6 + 0.4 * wild.known(x, y);
	/** Somewhere in a cave off its middle, where a road would run, with room round it. */
	const spot = (den: Den, least: number): XY | null => {
		for (let tries = 0; tries < 7; tries++) {
			const turn = roll() * Math.PI * 2;
			const out = (0.3 + 0.55 * roll()) * den.r;
			const x = den.x + Math.cos(turn) * out;
			const y = den.y + Math.sin(turn) * out;
			if (dry(x, y, least)) return [x, y];
		}
		return null;
	};
	const drum = (x: number, y: number, radius: number, tall: number, [r, g, b]: RGB, flat = false) => works.blocks.push({ x, y, hl: radius, hw: radius, c: 1, s: 0, tall, r, g, b, round: true, flat });
	const box = (x: number, y: number, hl: number, hw: number, turn: number, tall: number, [r, g, b]: RGB, flat = true) =>
		works.blocks.push({ x, y, hl, hw, c: Math.cos(turn), s: Math.sin(turn), tall, r, g, b, round: false, flat });

	let carcasses = 0;
	for (const den of wild.dens) {
		if (wild.fire(den.x, den.y) > 0.28) continue;
		if (wild.seats.some((seat) => Math.hypot(seat.x - den.x, seat.y - den.y) < (seat.cavern ?? seat.radius) + den.r + 6)) continue;
		const heat = wild.warm(den.x, den.y);
		const bad = wild.wrong(den.x, den.y);

		if (den.lake) {
			if (bad > 0.3) continue;
			// A shoal of blind fish, which shine; and on warm water, rafts of floating fungus.
			if (roll() < 0.55) {
				const turn = roll() * Math.PI * 2;
				const cx = den.x + Math.cos(turn) * den.r * 0.3 * roll();
				const cy = den.y + Math.sin(turn) * den.r * 0.3 * roll();
				const bend = roll() * Math.PI * 2;
				let any = false;
				for (let k = 0, count = 9 + Math.floor(roll() * 14); k < count; k++) {
					const along = (k / count - 0.5) * Math.min(9, den.r * 0.7);
					const x = cx + Math.cos(bend + along * 0.12) * along + (roll() - 0.5) * 1.2;
					const y = cy + Math.sin(bend + along * 0.12) * along + (roll() - 0.5) * 1.2;
					if (wild.water(x, y) < 1.2) continue;
					works.lights.push({ x, y, reach: 0.6 + 0.4 * roll(), r: 170, g: 232, b: 240, power: 1.5 * lit(x, y) });
					any = true;
				}
				if (any) count('shoals', [cx, cy]);
			}
			if (heat > 0.25) {
				for (let k = 0, count = 6 + Math.floor(roll() * den.r); k < count; k++) {
					const turn = roll() * Math.PI * 2;
					const out = Math.sqrt(roll()) * den.r * 0.8;
					const x = den.x + Math.cos(turn) * out;
					const y = den.y + Math.sin(turn) * out;
					if (wild.water(x, y) < 0.9) continue;
					drum(x, y, 0.26 + 0.42 * roll(), 0, shade([74, 150, 124], (0.8 + 0.4 * roll()) * lit(x, y)), true);
				}
			}
			continue;
		}

		// Where the stone is wrong nothing wholesome grows, and what wandered in is still there.
		if (bad > 0.35) {
			if (roll() < 0.3) {
				const at = spot(den, 0.9);
				if (at) {
					for (let k = 0, count = 6 + Math.floor(roll() * 10); k < count; k++) {
						const x = at[0] + (roll() - 0.5) * 3.4;
						const y = at[1] + (roll() - 0.5) * 3.4;
						if (dry(x, y, 0.4)) box(x, y, 0.2 + 0.36 * roll(), 0.07, roll() * Math.PI, 0.08, shade(BONE, (0.75 + 0.3 * roll()) * lit(x, y)));
					}
					count('bones', at);
				}
			}
			continue;
		}

		// Mushrooms, in colonies: everywhere, but more of them and bigger on the warm stone.
		for (let n = 0, colonies = roll() < 0.62 + 0.25 * heat ? 1 + Math.floor(roll() * (1.4 + den.r / 7)) : 0; n < colonies; n++) {
			const at = spot(den, 1.1);
			if (!at) continue;
			const warm = heat > 0.3 && roll() < 0.85;
			const tone = pick(roll, warm ? WARM : COLD);
			const spread = 2 + 3 * roll() + (warm ? 1 : 0);
			const dim = lit(at[0], at[1]);
			let grown = 0;
			for (let k = 0, caps = 6 + Math.floor(roll() * (warm ? 20 : 14)); k < caps; k++) {
				// Thick in the middle of the colony and thinning outward, with a few great ones among them.
				const turn = roll() * Math.PI * 2;
				const out = spread * roll() * roll() * 1.6;
				const x = at[0] + Math.cos(turn) * out;
				const y = at[1] + Math.sin(turn) * out;
				if (!dry(x, y, 0.5)) continue;
				const great = roll() < (warm ? 0.12 : 0.05);
				const size = great ? 1.05 + 0.85 * roll() : 0.3 + 0.48 * roll();
				const cap = shade(tone, (0.78 + 0.34 * roll()) * dim);
				drum(x, y, size, size * 1.3, cap);
				// The boss of the cap, paler.
				if (size > 0.5) drum(x, y, size * 0.36, size * 1.4, shade(cap, 1.22));
				grown++;
			}
			if (!grown) continue;
			works.lights.push({ x: at[0], y: at[1], reach: spread * 1.6 + 2, r: tone[0], g: tone[1], b: tone[2], power: (warm ? 0.3 : 0.22) * dim });
			count('colonies', at);
		}

		// Beasts at graze where there is moss to graze: a herd keeps together and faces one way.
		if (heat > 0.22 && den.r > 8 && roll() < 0.3) {
			const at = spot(den, 2);
			if (at) {
				const facing = roll() * Math.PI * 2;
				const hide = pick(roll, HIDES);
				for (let k = 0, count = 5 + Math.floor(roll() * 12); k < count; k++) {
					const x = at[0] + (roll() - 0.5) * 9;
					const y = at[1] + (roll() - 0.5) * 9;
					if (!dry(x, y, 0.8)) continue;
					const turn = facing + (roll() - 0.5) * 1.1;
					const size = 0.5 + 0.3 * roll();
					const coat = shade(hide, (0.85 + 0.3 * roll()) * lit(x, y));
					box(x, y, size, size * 0.52, turn, 0.3, coat, false);
					// The head, at the end it is walking toward.
					drum(x + Math.cos(turn) * size * 1.1, y + Math.sin(turn) * size * 1.1, size * 0.34, 0.25, shade(coat, 0.8), true);
				}
				count('herds', at);
			}
		}

		// Webs, where it is cold and something has to catch what passes: slung from a wall.
		if (heat < 0.4 && roll() < 0.13) {
			for (let tries = 0; tries < 8; tries++) {
				const turn = roll() * Math.PI * 2;
				const x = den.x + Math.cos(turn) * den.r * (0.6 + 0.4 * roll());
				const y = den.y + Math.sin(turn) * den.r * (0.6 + 0.4 * roll());
				const room = wild.open(x, y);
				if (room < 1 || room > 3.2 || wild.water(x, y) > -0.7) continue;
				const reach = 2.4 + 2.2 * roll();
				const spokes = 9 + Math.floor(roll() * 4);
				const twist = roll() * Math.PI;
				const tone = 0.7 + 0.3 * wild.known(x, y);
				const thread = (pts: number[]) => works.ways.push({ points: new Float32Array(pts), half: 0.045, r: 222 * tone, g: 226 * tone, b: 236 * tone, solid: 0.5 });
				for (let k = 0; k < spokes; k++) {
					const a = twist + (k / spokes) * Math.PI * 2;
					thread([x, y, x + Math.cos(a) * reach, y + Math.sin(a) * reach]);
				}
				for (const ring of [0.3, 0.55, 0.8]) {
					const pts: number[] = [];
					for (let k = 0; k <= spokes; k++) {
						const a = twist + (k / spokes) * Math.PI * 2;
						pts.push(x + Math.cos(a) * reach * ring, y + Math.sin(a) * reach * ring);
					}
					thread(pts);
				}
				// What it has caught, wrapped.
				for (let k = 0, count = 1 + Math.floor(roll() * 4); k < count; k++) {
					const a = roll() * Math.PI * 2;
					const out = reach * (0.2 + 0.6 * roll());
					if (dry(x + Math.cos(a) * out, y + Math.sin(a) * out, 0.3)) drum(x + Math.cos(a) * out, y + Math.sin(a) * out, 0.16 + 0.12 * roll(), 0.2, shade([226, 226, 230], tone));
				}
				count('webs', [x, y]);
				break;
			}
		}

		// Glow-worms on the roofs of the cold caves: a drift of small lights, like a piece of sky.
		if (heat < 0.3 && den.r > 6.5 && roll() < 0.24) {
			const at = spot(den, 1.2);
			if (at) {
				const bend = roll() * Math.PI * 2;
				const dim = lit(at[0], at[1]);
				for (let k = 0, count = 24 + Math.floor(roll() * 40); k < count; k++) {
					const along = (roll() - 0.5) * Math.min(14, den.r * 1.2);
					const off = (roll() - 0.5) * (roll() - 0.5) * 6;
					const x = at[0] + Math.cos(bend) * along - Math.sin(bend) * off;
					const y = at[1] + Math.sin(bend) * along + Math.cos(bend) * off;
					if (wild.open(x, y) < 0.3) continue;
					works.lights.push({ x, y, reach: 0.45 + 0.4 * roll(), r: 150, g: 226, b: 255, power: (1.1 + 0.8 * roll()) * dim });
				}
				count('glows', at);
			}
		}

		// Burrows: the mouths of them, each with what was dug out of it lying round.
		if (roll() < 0.09) {
			const at = spot(den, 1.6);
			if (at) {
				for (let k = 0, count = 3 + Math.floor(roll() * 6); k < count; k++) {
					const x = at[0] + (roll() - 0.5) * 5;
					const y = at[1] + (roll() - 0.5) * 5;
					if (!dry(x, y, 1)) continue;
					const size = 0.4 + 0.36 * roll();
					const dim = lit(x, y);
					drum(x + 0.12, y + 0.1, size * 1.55, 0, shade([134, 126, 118], dim), true);
					drum(x, y, size, 0, [20, 20, 24], true);
				}
				count('burrows', at);
			}
		}

		// Bones, where something ate; and in a few great caves, the whole of something that died there.
		if (den.r > 17 && carcasses < 9 && roll() < 0.1) {
			const at = spot(den, 3.5);
			if (at) {
				const dim = lit(at[0], at[1]);
				const long = 12 + 10 * roll();
				let turn = roll() * Math.PI * 2;
				const curl = (roll() - 0.5) * 0.18;
				let [x, y] = at;
				const joints = Math.round(long / 0.8);
				for (let k = 0; k < joints; k++) {
					const t = k / joints;
					if (!dry(x, y, 0.6)) break;
					drum(x, y, 0.3 - 0.14 * t, 0.2, shade(BONE, dim), true);
					// Ribs, down the first half of it, longest behind the shoulders.
					if (k > 2 && t < 0.5 && k % 2 === 0) {
						const rib = 1.9 * Math.sin((t / 0.5) * Math.PI) + 0.5;
						for (const side of [-1, 1]) {
							const lean = turn + side * (Math.PI / 2 - 0.35);
							box(x + Math.cos(lean) * rib * 0.5, y + Math.sin(lean) * rib * 0.5, rib * 0.5, 0.085, lean, 0.3, shade(BONE, 0.95 * dim));
						}
					}
					turn += curl + (roll() - 0.5) * 0.12;
					x += Math.cos(turn) * 0.8;
					y += Math.sin(turn) * 0.8;
				}
				// The skull, at the end it began from.
				const back = turn - curl * joints + Math.PI;
				box(at[0] + Math.cos(back) * 1.3, at[1] + Math.sin(back) * 1.3, 1.25, 0.72, back, 0.5, shade(BONE, 1.05 * dim), false);
				carcasses++;
				count('carcasses', at);
			}
		} else if (roll() < 0.07) {
			const at = spot(den, 1);
			if (at) {
				for (let k = 0, count = 5 + Math.floor(roll() * 9); k < count; k++) {
					const x = at[0] + (roll() - 0.5) * 2.8;
					const y = at[1] + (roll() - 0.5) * 2.8;
					if (dry(x, y, 0.4)) box(x, y, 0.3 + 0.4 * roll(), 0.09, roll() * Math.PI, 0.08, shade(BONE, (0.8 + 0.25 * roll()) * lit(x, y)));
				}
				count('bones', at);
			}
		}
	}
	return { tally, first };
}
