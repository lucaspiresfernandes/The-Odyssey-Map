// The pictures of a map made for an AI to look at: see src/lib/server/legend.ts.
//
// A picture is all of a map or a part of it, with a lettered grid drawn over
// it, every region outlined, and a numbered box beside every marker and
// token. The numbers are what the words handed over with it go by, so
// nothing on the picture has to be read but them.
//
// The letters and digits are drawn as lines of our own, not set in a font:
// a server often has no fonts at all, and would draw nothing where the
// numbers should be.

import sharp, { type OverlayOptions, type Sharp } from 'sharp';
import { boxAround } from '../shared/backdrop';
import { tileLevels, tilesIn } from '../shared/tiles';
import { LIMITS, type Backdrop, type Point, type Rect } from '../shared/types';
import { images } from './image-queue';
import { getStorage } from './storage';
import { readPart, tilesOf, uploadKey } from './tiles';

/**
 * The longest side of a picture, in pixels. What reads pictures makes a
 * bigger one smaller first, and the numbers blurrier with it.
 */
export const SIDE = 1568;
/** The strip along the top and the left that names the columns and rows of the grid. */
const EDGE = 26;

/** What a map with no picture is drawn on. */
const PAPER = '#dccca4';
const INK = '#12151c';
const CHALK = '#fffdf5';

/** A region, as the picture shows it: its outline, and what it is numbered. */
export interface Area {
	label: string;
	points: Point[];
	colour: string;
}

/** A marker or a token: one spot, and what it is numbered. */
export interface Mark {
	label: string;
	at: Point;
	kind: 'marker' | 'token';
	colour: string;
	/** For a token: how far it reaches from its middle, as a part of the map's width. */
	reach?: number;
}

/** A map and what is on it, ready to be drawn. */
export interface Scene {
	/** The shape of the map. Only how wide it is for its height matters. */
	width: number;
	height: number;
	/** The picture under it, and the part of that picture the map shows. Null for plain paper. */
	source: Backdrop | null;
	/** How many columns and rows the grid over it has. */
	cols: number;
	rows: number;
	areas: Area[];
	marks: Mark[];
}

// ---------------------------------------------------------------- letters

// Each on a grid 4 wide and 6 tall, drawn with a round pen.
const GLYPHS: Record<string, string> = {
	'0': 'M1 0H3L4 1V5L3 6H1L0 5V1Z',
	'1': 'M1 1L2 0V6M1 6H3',
	'2': 'M0 1L1 0H3L4 1V2L0 6H4',
	'3': 'M0 0H4L2 2.5H3L4 3.5V5L3 6H1L0 5',
	'4': 'M3 6V0L0 4H4',
	'5': 'M4 0H0V2.5H3L4 3.5V5L3 6H1L0 5',
	'6': 'M4 1L3 0H1L0 1V5L1 6H3L4 5V3.5L3 2.5H1L0 3.5',
	'7': 'M0 0H4L1.5 6',
	'8': 'M1 0H3L4 1V2L3 3H1L0 2V1ZM1 3L0 4V5L1 6H3L4 5V4L3 3',
	'9': 'M0 5L1 6H3L4 5V1L3 0H1L0 1V2.5L1 3.5H3L4 2.5',
	A: 'M0 6V2L2 0L4 2V6M0 4H4',
	B: 'M0 0V6H3L4 5V4L3 3H0M3 3L4 2V1L3 0H0',
	C: 'M4 1L3 0H1L0 1V5L1 6H3L4 5',
	D: 'M0 0V6H2.5L4 4.5V1.5L2.5 0Z',
	E: 'M4 0H0V6H4M0 3H3',
	F: 'M4 0H0V6M0 3H3',
	G: 'M4 1L3 0H1L0 1V5L1 6H3L4 5V3H2',
	H: 'M0 0V6M4 0V6M0 3H4',
	I: 'M1 0H3M2 0V6M1 6H3',
	J: 'M1 0H4M3 0V5L2 6H1L0 5',
	K: 'M0 0V6M4 0L0 3.5M1.3 2.5L4 6',
	L: 'M0 0V6H4',
	R: 'M0 6V0H3L4 1V2L3 3H0M2 3L4 6',
	T: 'M0 0H4M2 0V6'
};

/** The room between two letters, on the same grid. */
const GAP = 1.7;

/** How wide a word is when its letters are `tall` pixels high. */
function wordWidth(text: string, tall: number): number {
	return ((text.length * 4 + (text.length - 1) * GAP) * tall) / 6;
}

/** A word with its top left corner at `x`, `y`. */
function word(text: string, x: number, y: number, tall: number, colour: string): string {
	const unit = tall / 6;
	const letters = [...text]
		.map(
			(letter, i) =>
				`<path transform="translate(${r(x + i * (4 + GAP) * unit)} ${r(y)}) scale(${r(unit)})" d="${GLYPHS[letter] ?? ''}"/>`
		)
		.join('');
	return `<g fill="none" stroke="${colour}" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">${letters}</g>`;
}

/** Two decimal places are plenty for a pixel. */
const r = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------- the picture

/** How big the picture of a part of a map is, without the strip that names the grid. */
function sizeOf(scene: Scene, view: Rect): { width: number; height: number } {
	const wide = (view[2] - view[0]) * scene.width;
	const tall = (view[3] - view[1]) * scene.height;
	const scale = (SIDE - EDGE) / Math.max(wide, tall);
	return { width: Math.max(1, Math.round(wide * scale)), height: Math.max(1, Math.round(tall * scale)) };
}

/** An image unpacked: its pixels, three bytes to each. */
interface Unpacked {
	data: Buffer;
	width: number;
	height: number;
}

async function unpack(image: Sharp): Promise<Unpacked> {
	const { data, info } = await image
		.flatten({ background: PAPER })
		.removeAlpha()
		.toColourspace('srgb')
		.raw()
		.toBuffer({ resolveWithObject: true });
	return { data, width: info.width, height: info.height };
}

async function bytesOf(key: string): Promise<Uint8Array | null> {
	const kept = await getStorage().get(key);
	return kept ? kept.bytes() : null;
}

/**
 * The part of a map's picture that lies under `view`, made `width` by
 * `height` pixels. A big picture is read from its preview or its tiles,
 * whichever is just sharp enough, so it is never unpacked whole.
 */
async function under(
	source: Backdrop | null, view: Rect, width: number, height: number,
	pieces: Awaited<ReturnType<typeof tilesOf>> | null
): Promise<Buffer> {
	const paper = () =>
		sharp({ create: { width, height, channels: 3, background: PAPER } })
			.raw()
			.toBuffer();
	if (!source) return paper();

	// The part wanted, in pixels of the picture.
	const box = {
		x0: source.x + view[0] * source.w,
		y0: source.y + view[1] * source.h,
		x1: source.x + view[2] * source.w,
		y1: source.y + view[3] * source.h
	};

	// Something that holds the part, where its top left corner is in the
	// picture, and how many of its pixels one pixel of the picture is.
	let held: Unpacked;
	let left = 0;
	let top = 0;
	let per: number;

	const levels = tileLevels(source.width, source.height);
	// How many pixels of the picture go into one of what is being made.
	const shrink = (box.x1 - box.x0) / width;
	const level = Math.max(0, Math.floor(Math.log2(shrink)));
	if (!pieces || level >= levels) {
		// A small picture as it was uploaded, or the preview of a big one.
		const key = pieces ? pieces.preview : uploadKey(source.file);
		const bytes = await bytesOf(key);
		if (!bytes) return paper();
		held = await unpack(sharp(bytes, { limitInputPixels: LIMITS.imageSide ** 2 }).autoOrient());
		per = held.width / source.width;
	} else {
		const tiles = tilesIn(source.width, source.height, level, box);
		if (tiles.length === 0) return paper();
		const by = 2 ** level;
		left = Math.min(...tiles.map((tile) => tile.left));
		top = Math.min(...tiles.map((tile) => tile.top));
		const right = Math.max(...tiles.map((tile) => tile.left + tile.width));
		const bottom = Math.max(...tiles.map((tile) => tile.top + tile.height));
		const laid: OverlayOptions[] = [];
		// Bound outstanding reads, preserving the original tile order.
		for (let i = 0; i < tiles.length; i += 8) {
			const batch = tiles.slice(i, i + 8);
			const data = await Promise.all(batch.map((t) => bytesOf(pieces.tile(t.level, t.x, t.y))));
			for (const [index, tile] of batch.entries()) {
				const bytes = data[index];
				if (bytes) laid.push({
					input: Buffer.from(bytes), left: (tile.left - left) / by, top: (tile.top - top) / by
				});
			}
		}
		held = await unpack(
			sharp({
				create: { width: (right - left) / by, height: (bottom - top) / by, channels: 3, background: PAPER }
			}).composite(laid)
		);
		per = 1 / by;
	}

	const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
	const x0 = within(Math.floor((box.x0 - left) * per), 0, held.width - 1);
	const y0 = within(Math.floor((box.y0 - top) * per), 0, held.height - 1);
	const x1 = within(Math.ceil((box.x1 - left) * per), x0 + 1, held.width);
	const y1 = within(Math.ceil((box.y1 - top) * per), y0 + 1, held.height);
	return sharp(held.data, { raw: { width: held.width, height: held.height, channels: 3 } })
		.extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
		.resize(width, height, { fit: 'fill' })
		.raw()
		.toBuffer();
}

// ------------------------------------------------------- what is drawn over

/** A box on the picture, in its pixels. */
interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

const overlaps = (a: Box, b: Box, room = 2) =>
	a.x < b.x + b.w + room && b.x < a.x + a.w + room && a.y < b.y + b.h + room && b.y < a.y + a.h + room;

/** How tall the letters in a numbered box are, and how much box there is around them. */
const TALL = 13;
const PAD = 4.5;
/** How far a dot reaches from the spot it marks. */
const DOT = 5.5;

/** Where around a spot a numbered box may go: up and to the right first, then round, then further off. */
const SIDES: Point[] = [
	[1, -1],
	[1, 1],
	[-1, 1],
	[-1, -1],
	[0, -1],
	[1, 0],
	[0, 1],
	[-1, 0]
];
const AWAY = [0, 10, 22, 36, 52, 70, 92, 118];

/** A stretch of a line across the map: where it starts and where it ends. */
type Stretch = [number, number];

/** The stretches of the line across the map at `y` that lie inside an outline. */
function stretchesAt(points: Point[], y: number): Stretch[] {
	const crossings: number[] = [];
	for (let i = 0; i < points.length; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		if (a[1] > y !== b[1] > y) crossings.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
	}
	crossings.sort((a, b) => a - b);
	const stretches: Stretch[] = [];
	for (let i = 0; i + 1 < crossings.length; i += 2) stretches.push([crossings[i], crossings[i + 1]]);
	return stretches;
}

/** What is left of some stretches once others are taken out of them. */
function without(stretches: Stretch[], taken: Stretch[]): Stretch[] {
	let left = stretches;
	for (const [from, to] of taken) {
		left = left.flatMap(([a, b]): Stretch[] => {
			if (to <= a || from >= b) return [[a, b]];
			return [
				...(from > a ? [[a, from] as Stretch] : []),
				...(to < b ? [[to, b] as Stretch] : [])
			];
		});
	}
	return left;
}

/**
 * A spot inside a region and inside the part of the map being drawn, for
 * its number to go: the middle of the widest stretch of it along a line
 * across. A stretch that is inside one of the `inner` regions as well is
 * passed over while there is another, so the number of a region with a
 * smaller one in it stands clear of that one. Null when none of the region
 * is in the picture.
 */
function spotInside(points: Point[], inner: Point[][], view: Rect): Point | null {
	const box = boxAround(points);
	const top = Math.max(box[1], view[1]);
	const bottom = Math.min(box[3], view[3]);
	if (!(top < bottom)) return null;
	const widest = (clear: boolean): Point | null => {
		let best: { at: Point; wide: number } | null = null;
		for (const part of [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92]) {
			const y = top + (bottom - top) * part;
			let stretches = without(stretchesAt(points, y), [
				[-Infinity, view[0]],
				[view[2], Infinity]
			]);
			if (clear) for (const other of inner) stretches = without(stretches, stretchesAt(other, y));
			for (const [from, to] of stretches) {
				if (!best || to - from > best.wide) best = { at: [(from + to) / 2, y], wide: to - from };
			}
		}
		return best && best.wide > 0 ? best.at : null;
	};
	return widest(true) ?? widest(false);
}

/** Everything drawn over the picture of a part of a map, as an SVG the size of the whole picture. */
function overlay(scene: Scene, view: Rect, width: number, height: number): string {
	const px = (x: number) => EDGE + ((x - view[0]) / (view[2] - view[0])) * width;
	const py = (y: number) => EDGE + ((y - view[1]) / (view[3] - view[1])) * height;
	const inView = ([x, y]: Point) => x >= view[0] && x <= view[2] && y >= view[1] && y <= view[3];
	const sheet: Box = { x: EDGE, y: EDGE, w: width, h: height };

	const under: string[] = [];
	const over: string[] = [];
	const edge: string[] = [];

	// The regions: a wash of colour inside, and an outline that shows on any ground.
	for (const area of scene.areas) {
		const path = `M${area.points.map(([x, y]) => `${r(px(x))} ${r(py(y))}`).join('L')}Z`;
		under.push(
			`<path d="${path}" fill="${area.colour}" fill-opacity="0.1" stroke="${CHALK}" stroke-opacity="0.8" stroke-width="5.5" stroke-linejoin="round"/>`,
			`<path d="${path}" fill="none" stroke="${area.colour}" stroke-width="2.8" stroke-linejoin="round"/>`
		);
	}

	// The grid, and what its columns and rows are called along the edges.
	const lines = (count: number, from: number, to: number, at: (part: number) => number, across: boolean) => {
		for (let i = 0; i <= count; i++) {
			const part = i / count;
			if (i > 0 && i < count && part > from && part < to) {
				const spot = r(at(part));
				const d = across
					? `M${spot} ${EDGE}V${EDGE + height}`
					: `M${EDGE} ${spot}H${EDGE + width}`;
				under.push(
					`<path d="${d}" stroke="${INK}" stroke-opacity="0.35" stroke-width="2.4"/>`,
					`<path d="${d}" stroke="${CHALK}" stroke-opacity="0.7" stroke-width="1"/>`
				);
			}
			if (i === count) break;
			// The name of a column or a row goes in the middle of as much of it as shows.
			const start = Math.max(part, from);
			const end = Math.min((i + 1) / count, to);
			if (at(end) - at(start) < 24) continue;
			const name = across ? String.fromCharCode(65 + i) : String(i + 1);
			const middle = (at(start) + at(end)) / 2;
			const tall = 12;
			edge.push(
				across
					? word(name, middle - wordWidth(name, tall) / 2, (EDGE - tall) / 2, tall, CHALK)
					: word(name, (EDGE - wordWidth(name, tall)) / 2, middle - tall / 2, tall, CHALK)
			);
		}
	};
	lines(scene.cols, view[0], view[2], px, true);
	lines(scene.rows, view[1], view[3], py, false);

	// Where each numbered box goes. No box covers another, nor the dot of any spot.
	const boxes: Box[] = [];
	const dots = scene.marks.filter((mark) => inView(mark.at)).map((mark) => ({ x: px(mark.at[0]), y: py(mark.at[1]) }));
	const free = (box: Box) =>
		box.x >= sheet.x &&
		box.y >= sheet.y &&
		box.x + box.w <= sheet.x + sheet.w &&
		box.y + box.h <= sheet.y + sheet.h &&
		!boxes.some((other) => overlaps(box, other)) &&
		!dots.some(
			(dot) =>
				dot.x > box.x - DOT && dot.x < box.x + box.w + DOT && dot.y > box.y - DOT && dot.y < box.y + box.h + DOT
		);
	/** A box for `label` at the spot `x`, `y`: over it when `onSpot`, beside it otherwise. */
	const place = (label: string, x: number, y: number, onSpot: boolean): Box => {
		const w = wordWidth(label, TALL) + PAD * 2;
		const h = TALL + PAD * 2;
		const tries: Box[] = [];
		if (onSpot) tries.push({ x: x - w / 2, y: y - h / 2, w, h });
		for (const away of AWAY) {
			for (const [sx, sy] of SIDES) {
				const off = DOT + 3 + away;
				tries.push({ x: x + sx * (w / 2 + off) - w / 2, y: y + sy * (h / 2 + off) - h / 2, w, h });
			}
		}
		// With no room anywhere near, it goes where it was first tried, kept on the picture.
		const box = tries.find(free) ?? {
			...tries[0],
			x: Math.min(sheet.x + sheet.w - w, Math.max(sheet.x, tries[0].x)),
			y: Math.min(sheet.y + sheet.h - h, Math.max(sheet.y, tries[0].y))
		};
		boxes.push(box);
		return box;
	};
	const numbered = (label: string, box: Box, fill: string, ink: string, line: string) =>
		`<rect x="${r(box.x)}" y="${r(box.y)}" width="${r(box.w)}" height="${r(box.h)}" rx="4" fill="${fill}" stroke="${line}" stroke-width="1.5"/>` +
		word(label, box.x + PAD, box.y + PAD, TALL, ink);

	/** How much of the map the box around an outline covers. */
	const cover = (points: Point[]) => {
		const box = boxAround(points);
		return (box[2] - box[0]) * (box[3] - box[1]);
	};
	for (const area of scene.areas) {
		const inner = scene.areas
			.filter((other) => other !== area && cover(other.points) < cover(area.points))
			.map((other) => other.points);
		const spot = spotInside(area.points, inner, view);
		if (!spot) continue;
		over.push(numbered(area.label, place(area.label, px(spot[0]), py(spot[1]), true), area.colour, CHALK, CHALK));
	}

	for (const mark of scene.marks) {
		if (!inView(mark.at)) continue;
		const x = px(mark.at[0]);
		const y = py(mark.at[1]);
		if (mark.kind === 'token' && mark.reach) {
			// The ring a token stands in, as big as the token.
			const reach = r((mark.reach / (view[2] - view[0])) * width);
			under.push(
				`<circle cx="${r(x)}" cy="${r(y)}" r="${reach}" fill="none" stroke="${CHALK}" stroke-opacity="0.85" stroke-width="5"/>`,
				`<circle cx="${r(x)}" cy="${r(y)}" r="${reach}" fill="none" stroke="${mark.colour}" stroke-width="2.6"/>`
			);
		}
		const box = place(mark.label, x, y, false);
		const to = `${r(box.x + box.w / 2)} ${r(box.y + box.h / 2)}`;
		under.push(
			`<path d="M${r(x)} ${r(y)}L${to}" stroke="${CHALK}" stroke-width="4" stroke-linecap="round"/>`,
			`<path d="M${r(x)} ${r(y)}L${to}" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>`,
			`<circle cx="${r(x)}" cy="${r(y)}" r="${DOT}" fill="${CHALK}"/>`,
			`<circle cx="${r(x)}" cy="${r(y)}" r="${DOT - 1.5}" fill="${mark.colour}" stroke="${INK}" stroke-width="1.4"/>`
		);
		over.push(
			mark.kind === 'token'
				? numbered(mark.label, box, INK, CHALK, CHALK)
				: numbered(mark.label, box, CHALK, INK, INK)
		);
	}

	const full = { w: EDGE + width, h: EDGE + height };
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="${full.w}" height="${full.h}" viewBox="0 0 ${full.w} ${full.h}">` +
		`<defs><clipPath id="sheet"><rect x="${EDGE}" y="${EDGE}" width="${width}" height="${height}"/></clipPath></defs>` +
		`<g clip-path="url(#sheet)">${under.join('')}</g>` +
		over.join('') +
		edge.join('') +
		`</svg>`
	);
}

/**
 * The picture of the part of a map inside `view`, which is in map space:
 * a JPEG, its longest side `SIDE` pixels.
 */
export async function drawPart(scene: Scene, view: Rect): Promise<Uint8Array> {
	// A cold map has to finish its own queued build before we take a slot.
	const source = scene.source;
	const pieces = source && tileLevels(source.width, source.height) > 0
		? await tilesOf(source.file) : null;
	// Confirm the cached level still has its directory. A rebuild must also
	// happen outside the render slot, just like the first build.
	if (source && pieces) await readPart(source.file, pieces.preview);
	return images.run('image.render', 1024 ** 3, () => render(scene, view, pieces));
}

async function render(scene: Scene, view: Rect, pieces: Awaited<ReturnType<typeof tilesOf>> | null) {
	const { width, height } = sizeOf(scene, view);
	const ground = await under(scene.source, view, width, height, pieces);
	return sharp({
		create: { width: EDGE + width, height: EDGE + height, channels: 3, background: INK }
	})
		.composite([
			{ input: ground, raw: { width, height, channels: 3 }, left: EDGE, top: EDGE },
			{ input: Buffer.from(overlay(scene, view, width, height)), left: 0, top: 0 }
		])
		// Colour is kept as finely as light, so a thin coloured line stays one.
		.jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
		.toBuffer();
}
