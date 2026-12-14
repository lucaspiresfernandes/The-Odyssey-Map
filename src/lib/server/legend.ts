// A map as an AI can look at it: a picture with everything on the map
// numbered, and a lettered grid drawn over it.
//
// A picture alone tells a reader of pictures little: it sees a pin, and
// can't say which pin. So every region, marker and token wears a number on
// the picture, and whoever hands the picture over says in words what each
// number is: `view_map` in src/lib/server/mcp-tools.ts does. The grid ties
// the two together the other way: its columns and rows are named along the
// edges, so a spot seen on the picture can be said as a position on the map.
//
// A big map is too much for one picture: whatever reads it is handed some
// 1500 pixels a side, and a map ten times that is a blur. So a picture is
// of all of a map or of any part of it, with the same numbers and the same
// grid either way.
//
// It is the GM's: it shows what is hidden. The pictures are drawn in
// src/lib/server/legend-draw.ts.

import { createHash } from 'node:crypto';
import { frameOf } from '../shared/backdrop';
import { markerType, type MapSnapshot, type Point, type Rect } from '../shared/types';
import { drawPart, type Scene } from './legend-draw';

/** How many cells the grid has along the longer side of a map: a number that halves, thirds and quarters. */
const CELLS = 12;

/** The colours regions are outlined in, turn about: each dark enough for light letters on it. */
const REGION_COLOURS = [
	'#c0392b',
	'#1f6fb2',
	'#1e8449',
	'#8e44ad',
	'#b9770e',
	'#117a8b',
	'#a93279',
	'#4a5a6c'
];

/** The lettered grid over a map: how many columns and rows it has. */
interface Grid {
	cols: number;
	rows: number;
}

/**
 * The grid over a map this shape: twelve cells along its longer side, and
 * along the other as many as make them nearest to square.
 */
export function gridOver(width: number, height: number): Grid {
	const long = Math.max(width, height);
	const short = Math.min(width, height);
	const fewer = Math.max(1, Math.round((CELLS * short) / long));
	return width >= height ? { cols: CELLS, rows: fewer } : { cols: fewer, rows: CELLS };
}

/** The cell of the grid a spot is in: "D7". */
function cellOf(grid: Grid, [x, y]: Point): string {
	const col = Math.min(grid.cols - 1, Math.max(0, Math.floor(x * grid.cols)));
	const row = Math.min(grid.rows - 1, Math.max(0, Math.floor(y * grid.rows)));
	return `${String.fromCharCode(65 + col)}${row + 1}`;
}

/**
 * A map laid out for its pictures: the sheet it is drawn on and the grid
 * over it, everything on it with its number, and all of that as the scene
 * the pictures are drawn from.
 */
function laidOut(snapshot: MapSnapshot) {
	const { map } = snapshot;

	// The shape of the map, and the picture under it: its own, or the part
	// of one from further out that it borrows.
	const own = map.imageFile
		? { file: map.imageFile, width: map.width, height: map.height, x: 0, y: 0, w: map.width, h: map.height }
		: null;
	const source = own ?? snapshot.backdrop;
	const sheet = own || !source ? { width: map.width, height: map.height } : frameOf(source);
	const grid = gridOver(sheet.width, sheet.height);

	// Everything on the map, numbered: regions as R1, R2, markers and notes
	// as 1, 2, tokens as T1, T2.
	const regions = snapshot.regions.map((region, i) => ({ ...region, label: `R${i + 1}` }));
	const markers = snapshot.markers.map((marker, i) => ({ ...marker, label: String(i + 1) }));
	const tokens = snapshot.tokens.map((token, i) => ({ ...token, label: `T${i + 1}` }));

	const scene: Scene = {
		...sheet,
		source,
		cols: grid.cols,
		rows: grid.rows,
		areas: regions.map((region, i) => ({
			label: region.label,
			points: region.points,
			colour: REGION_COLOURS[i % REGION_COLOURS.length]
		})),
		marks: [
			...tokens.map((token) => ({
				label: token.label,
				at: [token.x, token.y] as Point,
				kind: 'token' as const,
				colour: token.outline ?? token.color,
				reach: (token.size * map.grid.size) / 2 / sheet.width
			})),
			...markers.map((marker) => ({
				label: marker.label,
				at: [marker.x, marker.y] as Point,
				kind: 'marker' as const,
				colour: markerType(marker.type).color
			}))
		]
	};
	return { sheet, grid, regions, markers, tokens, scene };
}

/**
 * What the pictures of a map go by, for whoever says in words what is on
 * one: how many columns and rows the lettered grid has, the cell a spot is
 * in, and the number each region, marker and token wears, by its id. The
 * numbers hold for as long as nothing is added to the map or taken off it.
 */
export function numbersOf(snapshot: MapSnapshot) {
	const { sheet, grid, regions, markers, tokens, scene } = laidOut(snapshot);
	return {
		/** The shape of the map as it is drawn, which for one that borrows its picture is the part it borrows. */
		width: sheet.width,
		height: sheet.height,
		/**
		 * How many pixels of an image lie under the map, across and down: all
		 * a picture of it could ever show. Null for a map on plain paper.
		 */
		detail: scene.source ? ([scene.source.w, scene.source.h] as const) : null,
		cols: grid.cols,
		rows: grid.rows,
		cell: (at: Point) => cellOf(grid, at),
		labels: new Map([...regions, ...markers, ...tokens].map((thing) => [thing.id, thing.label]))
	};
}

// Cache only the GM rendering, never the listing or access decisions.
// The immutable source file, crop, geometry and labels all enter the key.
const renders = new Map<string, Promise<Uint8Array>>();
const MAX_RENDERS = 32;

/**
 * A picture of a map: all of it, or the part inside `view`, which is in
 * map space. `snapshot` is the map as the GM sees it.
 */
export function pictureOf(snapshot: MapSnapshot, view: Rect = [0, 0, 1, 1]): Promise<Uint8Array> {
	const { scene } = laidOut(snapshot);
	const key = createHash('sha256')
		.update(JSON.stringify([snapshot.map.campaignId, snapshot.map.id, scene, view]))
		.digest('hex');
	const cached = renders.get(key);
	if (cached) {
		renders.delete(key);
		renders.set(key, cached);
		return cached;
	}
	const result = drawPart(scene, view).catch((err) => {
		if (renders.get(key) === result) renders.delete(key);
		throw err;
	});
	if (renders.size >= MAX_RENDERS) renders.delete(renders.keys().next().value!);
	renders.set(key, result);
	return result;
}
