// A map as an AI can read it: pictures with everything on the map numbered,
// and a key that says in words what each number is and where it stands.
//
// A picture alone tells a reader of pictures little: it sees a pin, and
// can't say which pin. A list of positions alone tells it nothing of the
// ground they are on. So the two are tied together three ways: every region,
// marker and token has a number that is on the picture and in the key, a
// lettered grid is drawn over every picture and the key names the cell each
// thing is in, and the key gives each position as plain numbers as well.
//
// A big map is too much for one picture: whatever reads it is handed some
// 1500 pixels a side, and a map ten times that is a blur. So beside the
// picture of the whole map there are close-ups of its parts, with the same
// numbers and the same grid, for the parts that have something small in them.
//
// A campaign is handed over as all of its maps, each in a folder of its
// own, with a list of the folders in front: see `campaignLegend`.
//
// It is the GM's, like the export of a campaign: it holds what is hidden.
// The pictures are drawn in src/lib/server/legend-draw.ts.

import { boxAround, frameOf } from '../shared/backdrop';
import { feetCount, milesCount, pixelsToFeet } from '../shared/grid';
import {
	markerType,
	type MapSnapshot,
	type Marker,
	type Point,
	type Rect,
	type Token
} from '../shared/types';
import type { Db } from './db';
import { drawPart, SIDE, type Scene } from './legend-draw';
import { getMapSnapshot } from './queries';

/** One of the files a map is handed over as. */
export interface LegendFile {
	name: string;
	bytes: Uint8Array;
}

/** How many cells the grid has along the longer side of a map: a number that halves, thirds and quarters. */
const CELLS = 12;
/** The most close-ups along the longer side of a map. */
const CLOSER = 4;
/** How much of its neighbours a close-up takes in on each side, as a part of itself. */
const OVERLAP = 0.04;
/** A region no more cells of the grid wide and tall than this is small enough to want a close-up. */
const SMALL = 1.5;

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

/** Whether a spot is inside an outline. */
function holds(points: Point[], [x, y]: Point): boolean {
	let inside = false;
	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const a = points[i];
		const b = points[j];
		if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) {
			inside = !inside;
		}
	}
	return inside;
}

const percent = (part: number) => `${(part * 100).toFixed(1)}%`;

/** How a map is laid out for its pictures: its grid, and the parts it is shown closer in. */
interface Layout {
	cols: number;
	rows: number;
	/** How many close-ups there would be across and down. One of each is none: the whole map is close enough. */
	across: number;
	down: number;
}

/**
 * The grid over a map this shape, and how many close-ups its picture is
 * worth: `detail` is the longest side of that picture, in pixels.
 */
export function layoutOf(width: number, height: number, detail: number): Layout {
	const long = Math.max(width, height);
	const short = Math.min(width, height);
	const closer = Math.min(CLOSER, Math.max(1, Math.round(detail / SIDE)));
	const closerShort = Math.max(1, Math.round((closer * short) / long));
	// Every close-up is a whole number of cells, so its edges are lines of the grid.
	const cellsShort = closerShort * Math.max(1, Math.round((CELLS * short) / long / closerShort));
	return width >= height
		? { cols: CELLS, rows: cellsShort, across: closer, down: closerShort }
		: { cols: cellsShort, rows: CELLS, across: closerShort, down: closer };
}

/** The cell of the grid a spot is in: "D7". */
function cellOf(layout: Layout, [x, y]: Point): string {
	const col = Math.min(layout.cols - 1, Math.max(0, Math.floor(x * layout.cols)));
	const row = Math.min(layout.rows - 1, Math.max(0, Math.floor(y * layout.rows)));
	return `${String.fromCharCode(65 + col)}${row + 1}`;
}

/** The cells a box reaches over: "B2 to D4", or the one it is in. */
function cellsOf(layout: Layout, box: Rect): string {
	// A box that ends on a line of the grid is not in the cell beyond it.
	const hair = 1e-9;
	const from = cellOf(layout, [box[0], box[1]]);
	const to = cellOf(layout, [box[2] - hair, box[3] - hair]);
	return from === to ? `cell ${from}` : `cells ${from} to ${to}`;
}

/**
 * A map as an AI can read it: `key.md`, which says what is where, the
 * picture of the whole map, and the close-ups of a big one. `snapshot` is
 * the map as the GM sees it. `folders` says where the other maps of the
 * campaign are, by id, when they are handed over beside this one: the key
 * then says which folder each region leads to.
 */
export async function legendOf(
	snapshot: MapSnapshot,
	campaign: { name: string; date: string },
	folders: ReadonlyMap<string, string> = new Map()
): Promise<LegendFile[]> {
	const { map } = snapshot;

	// The shape of the map, and the picture under it: its own, or the part
	// of one from further out that it borrows.
	const own = map.imageFile
		? { file: map.imageFile, width: map.width, height: map.height, x: 0, y: 0, w: map.width, h: map.height }
		: null;
	const source = own ?? snapshot.backdrop;
	const sheet = own || !source ? { width: map.width, height: map.height } : frameOf(source);
	const layout = layoutOf(sheet.width, sheet.height, source ? Math.max(source.w, source.h) : 0);

	// Everything on the map, numbered: regions as R1, R2, markers and notes
	// as 1, 2, tokens as T1, T2.
	const regions = snapshot.regions.map((region, i) => ({ ...region, label: `R${i + 1}` }));
	const markers = snapshot.markers.map((marker, i) => ({ ...marker, label: String(i + 1) }));
	const tokens = snapshot.tokens.map((token, i) => ({ ...token, label: `T${i + 1}` }));

	const scene: Scene = {
		...sheet,
		source,
		cols: layout.cols,
		rows: layout.rows,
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

	// The close-ups: the parts of the map that have a marker or a token in
	// them, or a region that is small on the picture of the whole map. A
	// big region is plain enough there.
	const closeUps: { name: string; says: string; view: Rect }[] = [];
	if (layout.across * layout.down > 1) {
		const spots = scene.marks.map((mark) => mark.at);
		const small = regions
			.map((region) => boxAround(region.points))
			.filter(
				(box) =>
					(box[2] - box[0]) * layout.cols <= SMALL && (box[3] - box[1]) * layout.rows <= SMALL
			);
		const perCol = layout.cols / layout.across;
		const perRow = layout.rows / layout.down;
		for (let j = 0; j < layout.down; j++) {
			for (let i = 0; i < layout.across; i++) {
				const part: Rect = [i / layout.across, j / layout.down, (i + 1) / layout.across, (j + 1) / layout.down];
				const busy =
					spots.some(([x, y]) => x >= part[0] && x <= part[2] && y >= part[1] && y <= part[3]) ||
					small.some((box) => box[0] < part[2] && box[2] > part[0] && box[1] < part[3] && box[3] > part[1]);
				if (!busy) continue;
				const col = (n: number) => String.fromCharCode(65 + n);
				const first = `${col(i * perCol)}${j * perRow + 1}`;
				const last = `${col((i + 1) * perCol - 1)}${(j + 1) * perRow}`;
				const wide = OVERLAP * (part[2] - part[0]);
				const tall = OVERLAP * (part[3] - part[1]);
				closeUps.push({
					name: `closeup-${first}-${last}.jpg`,
					says:
						`columns ${col(i * perCol)} to ${col((i + 1) * perCol - 1)}, ` +
						`rows ${j * perRow + 1} to ${(j + 1) * perRow}, and a little of what lies around them`,
					view: [
						Math.max(0, part[0] - wide),
						Math.max(0, part[1] - tall),
						Math.min(1, part[2] + wide),
						Math.min(1, part[3] + tall)
					]
				});
			}
		}
	}

	// ------------------------------------------------------------ the key

	const units = map.units ?? snapshot.units;
	// How far it is across the map and down it, and how a distance that is a
	// part of one of those is told: in miles on a world map that has a
	// scale, in feet on a battle map. Null where there is nothing to go by.
	const scale =
		map.kind === 'battle'
			? {
					across: pixelsToFeet(map, sheet.width),
					down: pixelsToFeet(map, sheet.height),
					told: (feet: number) => feetCount(Math.round(feet * 10) / 10, units)
				}
			: snapshot.miles !== null
				? {
						across: snapshot.miles,
						down: (snapshot.miles * sheet.height) / sheet.width,
						told: (miles: number) => milesCount(miles, units)
					}
				: null;

	const where = ([x, y]: Point) => {
		const parts = `${percent(x)} across, ${percent(y)} down`;
		return scale
			? `${parts} (${scale.told(x * scale.across)} from the left edge, ${scale.told(y * scale.down)} from the top)`
			: parts;
	};
	const regionsAround = (at: Point) =>
		regions.filter((region) => holds(region.points, at)).map((region) => `${region.label} “${region.name}”`);
	const secret = (thing: { hidden: boolean }) => (thing.hidden ? ['hidden from the players'] : []);
	/** What a card says under its title, set in under the line it belongs to. */
	const quoted = (text: string) =>
		text.trim()
			? text
					.trim()
					.split(/\r?\n/)
					.map((line) => `    > ${line}`)
					.join('\n') + '\n'
			: '';

	const lines: string[] = [];
	const say = (...text: string[]) => lines.push(...text);

	say(`# ${map.name}: a key to the map`, '');
	say(
		[
			`This describes the ${map.kind === 'battle' ? 'battle map' : 'map'} “${map.name}” of the campaign “${campaign.name}”, ` +
				`taken out of The Odyssey Map on ${new Date().toISOString().slice(0, 10)}.`,
			snapshot.trail.length > 1
				? `The way to it, from the first map of the campaign: ${snapshot.trail.map((crumb) => crumb.name).join(' › ')}.`
				: 'It is the first map of the campaign.',
			...(campaign.date ? [`The date in the world is “${campaign.date}”.`] : [])
		].join(' '),
		''
	);

	say('## How to read the pictures', '');
	say(
		closeUps.length
			? '- `overview.jpg` is the whole map. The `closeup` pictures are parts of it shown bigger, each named after the cells in its top left and bottom right corners. A thing has the same number on every picture it is in.'
			: '- `overview.jpg` is the whole map.',
		`- The same grid is drawn over every picture, and named along the top and the left edge: columns A to ${String.fromCharCode(64 + layout.cols)} from left to right, rows 1 to ${layout.rows} from top to bottom. “D7” is the cell in column D and row 7.`,
		'- A number in a light box is a marker: one spot on the map. A line runs from the box to a dot, and the dot is the spot.',
		'- An R and a number in a coloured box is a region: the area inside the outline of that colour. A region is a place with a map of its own.'
	);
	if (tokens.length) {
		say('- A T and a number in a dark box is a token: a piece standing on the map, in the ring the line runs to.');
	}
	say(
		'- A position is told from the top left corner of the map: how far across to the right, and how far down, in hundredths of the map’s width and of its height.' +
			(scale ? ' The distances beside it are worked out from those.' : '')
	);
	if (scale && map.kind === 'battle') {
		say(
			`- The map is ${scale.told(scale.across)} from its left edge to its right and ${scale.told(scale.down)} from top to bottom. One square of the table’s own grid, which is not the lettered one, is ${feetCount(map.cellFeet, units)}.`
		);
	} else if (scale) {
		say(
			`- The map is ${scale.told(scale.across)} from its left edge to its right and ${scale.told(scale.down)} from top to bottom. A day’s travel covers ${milesCount(snapshot.dayMiles, units)}.`
		);
	} else {
		say('- No scale has been set for this map, so no distances are given.');
	}
	say('- What is marked “hidden from the players” is known to the GM alone.', '');

	say('## Pictures', '', '- `overview.jpg`: the whole map.');
	for (const closeUp of closeUps) say(`- \`${closeUp.name}\`: ${closeUp.says}.`);
	say('');

	if (regions.length) {
		say(`## Regions (${regions.length})`, '');
		for (const region of regions) {
			const box = boxAround(region.points);
			const middle: Point = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
			const inside = markers.filter((marker) => holds(region.points, [marker.x, marker.y]));
			const around = regions.filter(
				(other) => other.id !== region.id && region.points.every((point) => holds(other.points, point))
			);
			const folder = folders.get(region.targetMapId);
			const facts = [
				`leads to a ${region.kind === 'battle' ? 'battle map' : 'map'} of its own` +
					(folder ? `, in the folder \`${folder}\`` : ''),
				cellsOf(layout, box),
				`its middle at ${where(middle)}`,
				...(scale
					? [`about ${scale.told((box[2] - box[0]) * scale.across)} wide and ${scale.told((box[3] - box[1]) * scale.down)} tall`]
					: [`${percent(box[2] - box[0])} of the map wide and ${percent(box[3] - box[1])} tall`]),
				...around.map((other) => `inside ${other.label} “${other.name}”`),
				...(inside.length
					? [`holds ${inside.length === 1 ? 'marker' : 'markers'} ${inside.map((marker) => marker.label).join(', ')}`]
					: []),
				...secret(region),
				...(region.closed ? ['closed to the players for now'] : [])
			];
			say(`- **${region.label}. ${region.name}**: ${facts.join('; ')}.`);
		}
		say('');
	}

	const pinLine = (marker: Marker & { label: string }) => {
		const at: Point = [marker.x, marker.y];
		const facts = [
			marker.kind === 'player' ? `a note written by ${marker.authorName}` : markerType(marker.type).label,
			`cell ${cellOf(layout, at)}`,
			where(at),
			...regionsAround(at).map((name) => `inside ${name}`),
			...secret(marker),
			...(marker.locked ? ['locked: the players see a question mark here, and none of this'] : [])
		];
		return `- **${marker.label}. ${marker.title}**: ${facts.join('; ')}.\n${quoted(marker.description)}`.trimEnd();
	};
	const world = markers.filter((marker) => marker.kind === 'world');
	const notes = markers.filter((marker) => marker.kind === 'player');
	if (world.length) {
		say(`## Markers (${world.length})`, '', ...world.map(pinLine), '');
	}
	if (notes.length) {
		say(`## Notes the players wrote on the map (${notes.length})`, '', ...notes.map(pinLine), '');
	}

	if (tokens.length) {
		say(`## Tokens (${tokens.length})`, '');
		const tokenLine = (token: Token & { label: string }) => {
			const at: Point = [token.x, token.y];
			const facts = [
				`${feetCount(Math.round(token.size * map.cellFeet * 100) / 100, units)} across`,
				`cell ${cellOf(layout, at)}`,
				where(at),
				...(token.ownerName ? [`${token.ownerName}’s`] : []),
				...(token.count !== null ? [`carries the number ${token.count}`] : []),
				...(token.marks.includes('down') ? ['crossed out: it is down'] : []),
				...secret(token)
			];
			return `- **${token.label}. ${token.name}**: ${facts.join('; ')}.`;
		};
		say(...tokens.map(tokenLine), '');
	}

	if (!regions.length && !markers.length && !tokens.length) {
		say('Nothing has been put on this map yet: no regions, no markers, no tokens.', '');
	}

	const files: LegendFile[] = [{ name: 'key.md', bytes: new TextEncoder().encode(lines.join('\n')) }];
	files.push({ name: 'overview.jpg', bytes: await drawPart(scene, [0, 0, 1, 1]) });
	// One at a time: each is a few dozen megabytes while it is being drawn.
	for (const closeUp of closeUps) {
		files.push({ name: closeUp.name, bytes: await drawPart(scene, closeUp.view) });
	}
	return files;
}

/** A name any system will take for a file or a folder, made from the name of a thing. */
export function plainName(name: string, otherwise: string): string {
	const plain = name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
	// Short enough that a folder and a file in it fit the name an archive allows.
	return plain.slice(0, 40).replace(/-+$/, '') || otherwise;
}

/**
 * A whole campaign as an AI can read it: every map of it in a folder of its
 * own, as `legendOf` hands one over, behind `maps.md`, which says which
 * folder is which map and how the maps lead into each other.
 *
 * The files come one map at a time, each drawn when it is asked for, so a
 * campaign of many maps is never in memory whole.
 */
export async function* campaignLegend(
	db: Db,
	campaign: { id: string; name: string; date: string; rootMapId: string }
): AsyncGenerator<LegendFile> {
	// The maps as the GM sees them, from the first one inwards: each map
	// before the maps its regions lead to.
	const chapters: { snapshot: MapSnapshot; folder: string; depth: number; hidden: boolean }[] = [];
	const seen = new Set<string>();
	const walk = (mapId: string, depth: number, hidden: boolean) => {
		if (seen.has(mapId)) return;
		seen.add(mapId);
		const snapshot = getMapSnapshot(db, campaign.id, mapId, 'gm');
		if (!snapshot) return;
		const count = String(chapters.length + 1).padStart(2, '0');
		chapters.push({ snapshot, folder: `${count}-${plainName(snapshot.map.name, 'map')}`, depth, hidden });
		for (const region of snapshot.regions) walk(region.targetMapId, depth + 1, hidden || region.hidden);
	};
	walk(campaign.rootMapId, 0, false);
	const folders = new Map(chapters.map((chapter) => [chapter.snapshot.map.id, chapter.folder]));

	const lines = [
		`# ${campaign.name}: its maps`,
		'',
		`This is the campaign “${campaign.name}”, taken out of The Odyssey Map on ${new Date().toISOString().slice(0, 10)}.` +
			(campaign.date ? ` The date in the world is “${campaign.date}”.` : ''),
		'',
		'Every map of the campaign has a folder of its own here. In each, `key.md` says how to read the pictures beside it, and what everything on that map is and where it stands.',
		'',
		`## The maps (${chapters.length})`,
		'',
		'A map set in under another is reached through a region of that one.',
		'',
		...chapters.map(({ snapshot, folder, depth, hidden }) => {
			const facts = [
				...(depth === 0 ? ['the first map of the campaign'] : []),
				...(snapshot.map.kind === 'battle' ? ['a battle map'] : []),
				...(hidden ? ['hidden from the players'] : [])
			];
			return `${'  '.repeat(depth)}- \`${folder}/\`: ${[snapshot.map.name, ...facts].join(', ')}`;
		}),
		''
	];
	yield { name: 'maps.md', bytes: new TextEncoder().encode(lines.join('\n')) };

	for (const { snapshot, folder } of chapters) {
		for (const file of await legendOf(snapshot, campaign, folders)) {
			yield { name: `${folder}/${file.name}`, bytes: file.bytes };
		}
	}
}
