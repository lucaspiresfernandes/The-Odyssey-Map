// What an AI can do in a campaign it was let into: the tools of the MCP
// endpoint. See ./mcp.ts for the protocol they are offered over.
//
// The AI acts as the GM. It reads everything the GM sees, what is hidden
// from the players included, and it changes the world the way the GM's own
// browser does. Map and marker changes go through world.ts for history
// and undo. Uploads go through the gallery, outside that history.
//
// What it is given is what shapes the world: the maps and their settings,
// the regions that lead from one to the next, and the markers on them. What
// is left to the GM's own hands is what runs a session, and what can't be
// taken back: tokens and the turn order, drawings, the fog, gallery removal and
// the seats, and deleting a region with the maps behind it.

import { and, eq, isNull } from 'drizzle-orm';
import { dateOf } from './campaigns';
import { within } from './atlas';
import { listGallery } from './gallery';
import { fail } from './inputs';
import { numbersOf, pictureOf } from './legend';
import { preparingIn } from './preparing';
import { uploadPicture } from './upload';
import type { Content, McpTable, Schema, Tool } from './mcp';
import { findable, getMapSnapshot, playersOf } from './queries';
import { maps, markers, regions } from './schema';
import { regionColumns, targetMap, undoable } from './world';
import { SIDE } from './legend-draw';
import { boxAround } from '../shared/backdrop';
import { feetBetween, feetCount, milesBetween, milesCount, pixelsToFeet, travelTime } from '../shared/grid';
import {
	DIAGONALS,
	LIMITS,
	MARKER_TYPES,
	UNITS,
	type Command,
	type Diagonal,
	type GalleryKind,
	type Grid,
	type MapKind,
	type MapSnapshot,
	type Marker,
	type MarkerInput,
	type MarkerType,
	type Point,
	type Rect,
	type Region,
	type StoredEvent,
	type Token,
	type Units
} from '../shared/types';

/** What a client is told when it connects, and hands to its AI before anything else. */
export const INSTRUCTIONS = (campaign: string) =>
	[
		`This is “${campaign}”, a campaign in Wayfinder: the shared map of a tabletop role-playing game. You are helping its game master (GM) shape the world. You act as the GM: you are shown what is hidden from the players, and what you change is on the screens of everyone at the table at once.`,
		'',
		'How the world is laid out:',
		'- A campaign is a tree of maps. A region is an outlined area on a map, and leads to a map of its own, one step further in. Drawing a region makes that map.',
		'- A place with an extent is a region: a kingdom, a city, a forest, a dungeon. A marker is one spot: an inn, a shrine, a quest, a cave mouth. Never mark a city with a marker.',
		'- A map is a world map or a battle map. Markers and regions go on world maps. A battle map is a grid to play a fight on, and you read it only.',
		'- A position is two fractions of the map: x from 0 at its left edge to 1 at its right, y from 0 at its top to 1 at its bottom.',
		'',
		'How to work:',
		'- Start with get_campaign for the maps and their ids, then get_map for what is on one.',
		'- Before placing anything by what the map shows (a coast, a road, a mountain), look at it with view_map. Its picture has a lettered grid to read positions from, and its `area` gives a closer look at a part of a big map.',
		'- hidden: to the players it is not there. locked (a marker): the players see its type and none of what it says. closed (a region): the players see it and can’t step in. When the GM has not said, leave new things in plain sight.',
		'- Use upload_picture or list_pictures to get a gallery file. Use update_region for Atlas artwork, update_map for map backgrounds, create_marker or update_marker for marker pictures. New Atlas artwork starts private.',
		'- To fill empty Atlas entries privately, use assign_region_images with explicit region ids and gallery files. Older clients can use update_region with only the assignment id atlas:<regionId>:<file> for one pair.',
		'- Use the returned `undo` numbers to take changes back. Uploads stay in the gallery even after undoing an assignment.',
		'- Tokens, drawings, the fog and the turn order are the GM’s to work in the app, and so is deleting a region, which takes the maps behind it along for good.'
	].join('\n');

// ------------------------------------------------------- what is said back

const told = (value: unknown): Content[] => [{ type: 'text', text: JSON.stringify(value) }];

/** Five decimal places put a spot within a hundredth of a pixel on any map. */
const fine = (n: number) => Math.round(n * 1e5) / 1e5;

/** A list of players, left out where it names nobody. */
const shared = (seenBy: string[] | undefined) => (seenBy?.length ? { seenBy } : {});

/** A marker as the AI is told of it. A note the players wrote is said to be one, and whose. */
function markerOut(marker: Marker) {
	return {
		id: marker.id,
		...(marker.kind === 'player' ? { note: true, author: marker.authorName } : { type: marker.type }),
		title: marker.title,
		description: marker.description,
		x: fine(marker.x),
		y: fine(marker.y),
		...(marker.kind === 'world'
			? { hidden: marker.hidden, locked: marker.locked ?? false, image: marker.image ?? null }
			: {}),
		...shared(marker.seenBy)
	};
}

function regionOut(region: Region) {
	return {
		id: region.id,
		name: region.name,
		/** The map behind it. */
		leadsTo: region.targetMapId,
		kind: region.kind,
		points: region.points.map(([x, y]) => [fine(x), fine(y)]),
		hidden: region.hidden,
		closed: region.closed,
		image: region.image,
		description: region.description,
		imageRevealed: region.imageRevealed,
		...shared(region.seenBy)
	};
}

function tokenOut(token: Token) {
	return {
		id: token.id,
		name: token.name,
		x: fine(token.x),
		y: fine(token.y),
		/** How many cells of the battle map's grid it is across. */
		size: token.size,
		...(token.ownerName ? { owner: token.ownerName } : {}),
		...(token.count !== null && token.count !== undefined ? { count: token.count } : {}),
		...(token.marks?.length ? { marks: token.marks } : {}),
		hidden: token.hidden
	};
}

/** The settings of a map: what update_map changes, and what is in effect where the map says nothing itself. */
function mapOut(snapshot: MapSnapshot) {
	const { map } = snapshot;
	const inEffect = {
		units: map.units ?? snapshot.units,
		diagonal: map.diagonal ?? snapshot.diagonal
	};
	return {
		id: map.id,
		name: map.name,
		kind: map.kind,
		/** The maps on the way here, the first map of the campaign first. */
		path: snapshot.trail.map((crumb) => crumb.name),
		parentId: map.parentId,
		image: map.imageFile,
		/** With no image of its own, a world map shows the part of an outer map's image under its region. */
		borrowsImage: !map.imageFile && snapshot.backdrop !== null,
		fog: map.fog.on,
		units: map.units,
		diagonal: map.diagonal,
		...(map.kind === 'world'
			? {
					miles: map.miles,
					dayMiles: map.dayMiles,
					inEffect: { ...inEffect, milesAcross: snapshot.miles, dayMiles: snapshot.dayMiles }
				}
			: { cellFeet: map.cellFeet, grid: map.grid, sight: map.sight, inEffect })
	};
}

const percent = (part: number) => `${(part * 100).toFixed(1)}%`;

/** A list, left out where there is nothing in it. */
const some = <K extends string>(key: K, list: string[]) =>
	(list.length ? { [key]: list } : {}) as { [P in K]?: string[] };

/**
 * A map and everything on it, each thing with the number it wears on the
 * map's pictures, and with what an AI would otherwise have to work out
 * from the positions, and might get wrong: how far a thing is from the
 * map's edges in the map's own units, how big a region is, which regions a
 * spot lies inside and which markers a region holds.
 *
 * With `view`, only what is in that part of the map: what a picture of it
 * shows. A region is in it when any of the box around it is.
 */
function mapSheet(snapshot: MapSnapshot, view?: Rect) {
	const { map } = snapshot;
	const numbers = numbersOf(snapshot);
	const label = (id: string) => numbers.labels.get(id);
	const units = map.units ?? snapshot.units;

	// How far it is across the map and down it, and how a distance that is
	// a part of one of those is told: in miles on a world map that has a
	// scale, in feet on a battle map. Null where there is nothing to go by.
	const scale =
		map.kind === 'battle'
			? {
					across: pixelsToFeet(map, numbers.width),
					down: pixelsToFeet(map, numbers.height),
					told: (feet: number) => feetCount(Math.round(feet * 10) / 10, units)
				}
			: snapshot.miles !== null
				? {
						across: snapshot.miles,
						down: (snapshot.miles * numbers.height) / numbers.width,
						told: (miles: number) => milesCount(miles, units)
					}
				: null;
	/** Where a spot is, as a distance from the map's left edge and from its top. */
	const at = ([x, y]: Point) =>
		scale
			? { at: `${scale.told(x * scale.across)} from the left edge, ${scale.told(y * scale.down)} from the top` }
			: {};

	const regions = snapshot.regions.map((region) => ({ ...region, label: label(region.id)! }));
	const named = (region: (typeof regions)[number]) => `${region.label} ${region.name}`;
	/** The regions a spot lies inside. */
	const around = (spot: Point) => regions.filter((region) => within(region.points, spot)).map(named);
	const seen = (box: Rect) =>
		!view || (box[0] <= view[2] && box[2] >= view[0] && box[1] <= view[3] && box[3] >= view[1]);
	const spotSeen = ([x, y]: Point) => seen([x, y, x, y]);

	return {
		map: { ...mapOut(snapshot), width: numbers.width, height: numbers.height },
		scale: scale
			? {
					across: scale.told(scale.across),
					down: scale.told(scale.down),
					...(map.kind === 'battle'
						? { cell: feetCount(map.cellFeet, units) }
						: { dayTravel: milesCount(snapshot.dayMiles, units) })
				}
			: null,
		pictureGrid: {
			cols: numbers.cols,
			rows: numbers.rows,
			how: `On the pictures view_map draws, ${numbers.cols} columns lettered from A divide the map’s width evenly and ${numbers.rows} rows numbered from 1 its height. Column A is x from 0 to ${fine(1 / numbers.cols)}, row 1 is y from 0 to ${fine(1 / numbers.rows)}. \`label\` is the number a thing wears there, and \`cell\` the cell it is in.`
		},
		regions: regions
			.filter((region) => seen(boxAround(region.points)))
			.map((region) => {
				const box = boxAround(region.points);
				const middle: Point = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
				// A box that ends on a line of the grid is not in the cell beyond it.
				const hair = 1e-9;
				const from = numbers.cell([box[0], box[1]]);
				const to = numbers.cell([box[2] - hair, box[3] - hair]);
				return {
					label: region.label,
					...regionOut(region),
					cells: from === to ? from : `${from} to ${to}`,
					middle: [fine(middle[0]), fine(middle[1])],
					...at(middle),
					size: scale
						? `${scale.told((box[2] - box[0]) * scale.across)} wide, ${scale.told((box[3] - box[1]) * scale.down)} tall`
						: `${percent(box[2] - box[0])} of the map wide, ${percent(box[3] - box[1])} tall`,
					// The regions it lies wholly inside, and the markers that stand in it.
					...some(
						'inside',
						regions
							.filter((other) => other.id !== region.id && region.points.every((point) => within(other.points, point)))
							.map(named)
					),
					...some(
						'holds',
						snapshot.markers
							.filter((marker) => within(region.points, [marker.x, marker.y]))
							.map((marker) => label(marker.id)!)
					)
				};
			}),
		markers: snapshot.markers
			.filter((marker) => spotSeen([marker.x, marker.y]))
			.map((marker) => ({
				label: label(marker.id),
				...markerOut(marker),
				cell: numbers.cell([marker.x, marker.y]),
				...at([marker.x, marker.y]),
				...some('inside', around([marker.x, marker.y]))
			})),
		...(map.kind === 'battle'
			? {
					tokens: snapshot.tokens
						.filter((token) => spotSeen([token.x, token.y]))
						.map((token) => ({
							label: label(token.id),
							...tokenOut(token),
							across: feetCount(Math.round(token.size * map.cellFeet * 100) / 100, units),
							cell: numbers.cell([token.x, token.y]),
							...at([token.x, token.y])
						}))
				}
			: {})
	};
}

/** A map of the campaign as the GM sees it, or a refusal that says where its id is to be had. */
function snapshotOf(table: McpTable, mapId: string): MapSnapshot {
	return (
		getMapSnapshot(table.db, table.campaign.id, mapId, 'gm') ??
		fail('not_found', 'That map does not exist. get_campaign lists the maps with their ids.')
	);
}

/** A region of the campaign, by its id. */
function regionOf(table: McpTable, id: string): Region {
	const region = table.db
		.select(regionColumns)
		.from(regions)
		.innerJoin(maps, eq(maps.id, regions.mapId))
		.innerJoin(targetMap, eq(targetMap.id, regions.targetMapId))
		.where(and(eq(regions.id, id), eq(maps.campaignId, table.campaign.id)))
		.get();
	return region ?? fail('not_found', 'That region does not exist. get_map lists the regions of a map with their ids.');
}

/** What a change is answered with: what it left behind, and the numbers that take it back. */
const changed = (made: StoredEvent[], what: Record<string, unknown>) =>
	told(made.length ? { ...what, undo: undoable(made) } : { ...what, changed: false, note: 'It was like that already.' });

type AtlasAssignment = { id: string; image: string };

/** Only fill empty entries. A retry of the same private assignment is harmless. */
async function assignRegionImages(table: McpTable, assignments: AtlasAssignment[]) {
	const pictures = new Map(listGallery(table.db, table.actor).map((item) => [item.file, item]));
	const seen = new Set<string>();
	const cmds: Command[] = [];
	for (const { id, image } of assignments) {
		if (seen.has(id)) fail('invalid', 'Give each region only once.');
		seen.add(id);
		const region = regionOf(table, id);
		const picture = pictures.get(image);
		if (!picture || !picture.hidden) {
			fail('conflict', `Choose a ready, hidden gallery picture for “${region.name}”.`);
		}
		if (region.imageRevealed || (region.image && region.image !== image)) {
			fail('conflict', `“${region.name}” already has artwork. Use update_region to change it explicitly.`);
		}
		if (!region.image) cmds.push({ t: 'region.update', id, image, imageRevealed: false });
	}
	const made = cmds.length ? await table.perform({ t: 'batch', cmds }) : [];
	return changed(made, {
		assigned: made.length,
		regions: assignments.map(({ id }) => {
			const { name, image, imageRevealed } = regionOf(table, id);
			return { id, name, image, imageRevealed };
		})
	});
}

// -------------------------------------------------- what the tools take

const id = (of: string, from: string): Schema => ({
	type: 'string',
	maxLength: 64,
	description: `The id of ${of}, from ${from}.`
});

const X: Schema = {
	type: 'number',
	minimum: 0,
	maximum: 1,
	description: 'How far across the map: 0 is its left edge, 1 its right.'
};
const Y: Schema = {
	type: 'number',
	minimum: 0,
	maximum: 1,
	description: 'How far down the map: 0 is its top edge, 1 its bottom.'
};
const ENDPOINT: Schema = {
	type: 'object',
	description: 'Give either markerId or both x and y.',
	properties: { markerId: id('a marker on this map', 'get_map'), x: X, y: Y }
};

type Endpoint = { markerId?: string; x?: number; y?: number };

function pointOf(snapshot: MapSnapshot, { markerId, x, y }: Endpoint, end: string): Point {
	if (markerId === undefined && x !== undefined && y !== undefined) return [x, y];
	if (markerId !== undefined && x === undefined && y === undefined) {
		const marker = snapshot.markers.find((marker) => marker.id === markerId);
		if (!marker) fail('not_found', `The marker for ${end} is not on this map. get_map lists its markers.`);
		return [marker.x, marker.y];
	}
	fail('invalid', `For ${end}, give either markerId or both x and y.`);
}

const SEEN_BY: Schema = {
	type: 'array',
	maxItems: LIMITS.seenBy,
	items: { type: 'string', maxLength: 64 },
	description:
		'The players it is shown to though it is hidden, by their ids from get_campaign: a secret between them and the GM. It only holds while `hidden` is true.'
};
const POINTS: Schema = {
	type: 'array',
	minItems: 3,
	maxItems: LIMITS.regionPoints,
	items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', minimum: 0, maximum: 1 } },
	description:
		'The corners of its outline, in order around it, each as [x, y]. At least three. Follow the shape of the place: a coast, a wall, the edge of a wood.'
};

/** What a world marker is made of, for making one and for changing one. */
const MARKER_FIELDS: Record<string, Schema> = {
	type: {
		type: 'string',
		enum: MARKER_TYPES.map((type) => type.id),
		description: `What kind of spot it is, which picks its icon: ${MARKER_TYPES.map((type) => `${type.id} (${type.label})`).join(', ')}.`
	},
	title: { type: 'string', maxLength: LIMITS.title, description: 'Its name, shown on its card.' },
	description: {
		type: 'string',
		maxLength: LIMITS.description,
		description: 'What its card says under the title, for the players to read. Plain text; line breaks are kept.'
	},
	x: X,
	y: Y,
	image: {
		type: 'string',
		nullable: true,
		maxLength: 80,
		description: 'World marker card picture. Use a ready file of either kind from upload_picture or list_pictures. Null removes it.'
	},
	hidden: {
		type: 'boolean',
		description: 'Hidden from the players: to them it is not on the map. False puts it in plain sight.'
	},
	locked: {
		type: 'boolean',
		description:
			'Locked: the players see where it is and its type, and none of what it says, until it is unlocked.'
	},
	seenBy: SEEN_BY
};

type MarkerFields = Partial<Omit<MarkerInput, 'type'>> & { type?: MarkerType };

// ---------------------------------------------------------------- the tools

export const TOOLS: Tool[] = [
	{
		name: 'get_campaign',
		title: 'Read the campaign',
		does: 'reads',
		description:
			'The campaign at a glance: its name, the date in its world, every map with its id and how the maps lead into each other, and its players. Start here: the other tools take the map ids this gives.',
		input: { type: 'object', properties: {} },
		async run(table) {
			const { db, campaign } = table;
			const all = db
				.select({ id: maps.id, name: maps.name, kind: maps.kind })
				.from(maps)
				.where(eq(maps.campaignId, campaign.id))
				.all();
			const doors = db
				.select({
					mapId: regions.mapId,
					targetMapId: regions.targetMapId,
					hidden: regions.hidden,
					closed: regions.closed
				})
				.from(regions)
				.innerJoin(maps, eq(maps.id, regions.mapId))
				.where(eq(maps.campaignId, campaign.id))
				.orderBy(regions.createdAt)
				.all();
			const pins = db
				.select({ mapId: markers.mapId })
				.from(markers)
				.innerJoin(maps, eq(maps.id, markers.mapId))
				.where(and(eq(maps.campaignId, campaign.id), isNull(markers.deletedAt)))
				.all();
			const byId = new Map(all.map((map) => [map.id, map]));

			// From the first map inwards: each map before the maps its regions lead to.
			const listed: Record<string, unknown>[] = [];
			const walk = (mapId: string, path: string[], shut: { hidden: boolean; closed: boolean }) => {
				const map = byId.get(mapId);
				if (!map || listed.length > all.length) return;
				const inside = doors.filter((door) => door.mapId === mapId);
				listed.push({
					id: map.id,
					name: map.name,
					kind: map.kind,
					/** The maps on the way to it. Empty for the first map of the campaign. */
					path,
					markers: pins.filter((pin) => pin.mapId === mapId).length,
					regions: inside.length,
					...(shut.hidden ? { hiddenFromPlayers: true } : {}),
					...(shut.closed ? { closedToPlayers: true } : {})
				});
				for (const door of inside) {
					walk(door.targetMapId, [...path, map.name], {
						hidden: shut.hidden || door.hidden,
						closed: shut.closed || door.closed
					});
				}
			};
			walk(campaign.rootMapId, [], { hidden: false, closed: false });

			return told({
				campaign: { name: campaign.name, date: dateOf(db, campaign.id) || null },
				maps: listed,
				players: playersOf(db, campaign.id)
			});
		}
	},

	{
		name: 'get_map',
		title: 'Read a map',
		does: 'reads',
		description:
			'One map in words: its settings and scale, and every region, marker and note on it with its id, where it stands and what it says. On a battle map, its tokens as well. It says what is worked out from the positions too, so you need not: `at` is how far a thing is from the map’s left and top edges in the map’s units, `inside` the regions a marker or a region lies in, `holds` the markers in a region, `size` how big a region is. `scale` is null on a world map no scale was set for, and then no distances are given. It includes what is hidden from the players, marked as such. Use view_map instead when you need to see the ground.',
		input: {
			type: 'object',
			required: ['mapId'],
			properties: { mapId: id('the map', 'get_campaign') }
		},
		async run(table, args: { mapId: string }) {
			return told(mapSheet(snapshotOf(table, args.mapId)));
		}
	},

	{
		name: 'view_map',
		title: 'Look at a map',
		does: 'reads',
		description:
			'A picture of a map, to see its ground: coasts, roads, rivers, where there is room. A lettered grid is drawn over it, every region is outlined, and every marker and token wears a number. With it comes what get_map says, where `label` is that number and `cell` the grid cell. Give `area` for a closer look at a part: a big map is a blur when shown whole, so look closer before placing anything exactly, and the answer says when there is more detail to be had. With `area`, only what is in the picture is listed. Read a position off the grid, not off the pixels: the picture has a margin for the grid’s names.',
		input: {
			type: 'object',
			required: ['mapId'],
			properties: {
				mapId: id('the map', 'get_campaign'),
				area: {
					type: 'array',
					minItems: 4,
					maxItems: 4,
					items: { type: 'number', minimum: 0, maximum: 1 },
					description:
						'The part of the map to show, as [left, top, right, bottom] in the same fractions as x and y. Left out, the whole map is shown.'
				}
			}
		},
		async run(table, args: { mapId: string; area?: number[] }) {
			const snapshot = snapshotOf(table, args.mapId);
			const view = (args.area ?? [0, 0, 1, 1]) as Rect;
			// A hundredth of the map each way is as close as a look gets.
			if (view[2] - view[0] < 0.01 || view[3] - view[1] < 0.01) {
				fail('invalid', '`area` is [left, top, right, bottom]: right must be more than left and bottom more than top, by at least 0.01.');
			}
			const picture = await pictureOf(snapshot, view);
			// How much of what the map's image has in it this picture shows: its
			// longest side is `SIDE` pixels, whatever lies under it.
			const { detail } = numbersOf(snapshot);
			const under = detail
				? Math.max((view[2] - view[0]) * detail[0], (view[3] - view[1]) * detail[1])
				: 0;
			const sharp = under > SIDE ? SIDE / under : 1;
			return [
				{ type: 'image', data: Buffer.from(picture).toString('base64'), mimeType: 'image/jpeg' },
				...told({
					shown: { left: view[0], top: view[1], right: view[2], bottom: view[3] },
					// Said while there is much more to see: a big map shown whole is a blur.
					...(sharp < 0.7
						? {
								detail: `This part of the map’s image is ${Math.round(under)} pixels on its longer side, shown here at ${Math.round(sharp * 100)}% of that. Give a smaller \`area\` to see more: one half as wide is twice as sharp.`
							}
						: {}),
					// Only what is in the picture: the rest of the map is get_map's to tell.
					...mapSheet(snapshot, args.area ? view : undefined)
				})
			];
		}
	},

	{
		name: 'measure_distance',
		title: 'Measure a distance',
		does: 'reads',
		description:
			'Measure between two spots on one map. Give each as {markerId} or {x, y}. On a world map with a scale, returns straight-line distance and estimated travel time. On a battle map, uses the grid and its diagonal rule. Distances use the map’s units.',
		input: {
			type: 'object',
			required: ['mapId', 'from', 'to'],
			properties: { mapId: id('the map', 'get_campaign'), from: ENDPOINT, to: ENDPOINT }
		},
		async run(table, args: { mapId: string; from: Endpoint; to: Endpoint }) {
			const snapshot = snapshotOf(table, args.mapId);
			const { map, miles, dayMiles } = snapshot;
			const from = pointOf(snapshot, args.from, 'from');
			const to = pointOf(snapshot, args.to, 'to');
			const units = map.units ?? snapshot.units;
			if (map.kind === 'battle') {
				const feet = feetBetween(map, from, to, map.diagonal ?? snapshot.diagonal);
				return told({ distance: feetCount(feet, units), feet });
			}
			if (miles === null) fail('invalid', 'This map has no scale. Ask the GM how many miles across it is.');
			const far = milesBetween(numbersOf(snapshot), miles, from, to);
			return told({ distance: milesCount(far, units), miles: far, travelTime: travelTime(far, dayMiles) || null });
		}
	},

	{
		name: 'search',
		title: 'Search the campaign',
		does: 'reads',
		description:
			'Finds maps, markers, notes and tokens across the whole campaign by a few letters of their name, or of what a marker says. Answers with where each is: the map it is on, and the maps on the way there.',
		input: {
			type: 'object',
			required: ['query'],
			properties: {
				query: { type: 'string', maxLength: 100, description: 'What to look for. Upper and lower case are the same.' }
			}
		},
		async run(table, args: { query: string }) {
			const query = args.query.trim().toLowerCase();
			if (!query) fail('invalid', '`query` can’t be empty.');
			const found = findable(table.db, table.campaign.id, 'gm').filter(
				(entry) => entry.name.toLowerCase().includes(query) || entry.text?.toLowerCase().includes(query)
			);
			const MOST = 50;
			return told({
				found: found.slice(0, MOST).map((entry) => ({
					kind: entry.kind,
					id: entry.id,
					mapId: entry.mapId,
					name: entry.name,
					...(entry.text ? { says: entry.text } : {}),
					...(entry.kind === 'map' || entry.kind === 'marker' ? { type: entry.type } : {}),
					/** The maps on the way to it, the first map of the campaign first. */
					path: entry.path,
					...(entry.hidden ? { hiddenFromPlayers: true } : {})
				})),
				...(found.length > MOST ? { note: `${found.length} were found, and these are the first ${MOST}. Ask for something narrower.` } : {})
			});
		}
	},

	{
		name: 'list_pictures',
		title: 'List the gallery',
		does: 'reads',
		description:
			'Use a file from pictures for Atlas artwork, a world marker or a map (map kind only). Hidden describes the gallery listing. Check preparing for queued uploads and errors.',
		input: { type: 'object', properties: {} },
		async run(table) {
			return told({
				preparing: preparingIn(table.campaign.id),
				pictures: listGallery(table.db, table.actor).map((picture) => ({
					file: picture.file,
					name: picture.name,
					hidden: picture.hidden,
					kind: picture.kind,
					width: picture.width,
					height: picture.height
				}))
			});
		}
	},

	{
		name: 'upload_picture',
		title: 'Upload a gallery picture',
		does: 'adds',
		description:
			'Adds a PNG, JPEG, WebP, GIF or AVIF to the campaign gallery, hidden from players. If ready is false, check list_pictures until the file appears in pictures. Pass file as image to update_region, update_map, create_marker or update_marker. Gallery uploads cannot be undone.',
		input: {
			type: 'object',
			required: ['name', 'data'],
			properties: {
				name: { type: 'string', maxLength: 255, description: 'Original filename, used for the gallery name.' },
				data: {
					type: 'string',
					maxLength: 4 * Math.ceil(LIMITS.imageBytes / 3),
					description: 'Standard base64 image bytes with padding, without a data URL prefix.'
				},
				kind: {
					type: 'string',
					enum: ['map', 'token'],
					description: 'Defaults to map for full-resolution maps and marker art. Token pictures are resized and can also go on markers.'
				}
			}
		},
		async run(table, { name, data, kind = 'map' }: { name: string; data: string; kind?: GalleryKind }) {
			let bytes: Uint8Array;
			try {
				bytes = Uint8Array.fromBase64(data, { lastChunkHandling: 'strict' });
			} catch {
				fail('invalid', 'Send the image as standard base64 with padding.');
			}
			return told(await uploadPicture(table.db, table.actor, kind, name, bytes));
		}
	},

	{
		name: 'create_marker',
		title: 'Place a marker',
		does: 'adds',
		description:
			'Puts a new marker on a world map: one spot with a title and a card that says what is there. For a place with an extent, a town or a wood, use create_region instead. It is in plain sight of the players unless `hidden` or `locked` says otherwise.',
		input: {
			type: 'object',
			required: ['mapId', 'title', 'x', 'y'],
			properties: { mapId: id('the world map it goes on', 'get_campaign'), ...MARKER_FIELDS }
		},
		async run(table, args: { mapId: string } & MarkerFields) {
			const made = await table.perform({ t: 'marker.create', kind: 'world', ...args });
			return changed(made, { marker: markerOut(made[0].after as Marker) });
		}
	},

	{
		name: 'update_marker',
		title: 'Change a marker',
		does: 'changes',
		description:
			'Changes a marker: its title, what its card says, its type, where it stands, or who sees it. Give only what is to change. Moving it is giving a new x and y. It also rewords a note the players wrote, which has no type and can’t be hidden or locked.',
		input: {
			type: 'object',
			required: ['id'],
			properties: { id: id('the marker', 'get_map'), ...MARKER_FIELDS }
		},
		async run(table, args: { id: string } & MarkerFields) {
			const { id, ...changes } = args;
			if (!Object.keys(changes).length) fail('invalid', 'Say what to change about the marker.');
			const made = await table.perform({ t: 'marker.update', id, changes });
			if (!made.length) return changed(made, { id });
			return changed(made, { marker: markerOut(made[0].after as Marker) });
		}
	},

	{
		name: 'delete_marker',
		title: 'Remove a marker',
		does: 'changes',
		description: 'Takes a marker, or a note, off its map. The undo tool puts it back.',
		input: {
			type: 'object',
			required: ['id'],
			properties: { id: id('the marker', 'get_map') }
		},
		async run(table, args: { id: string }) {
			const made = await table.perform({ t: 'marker.delete', id: args.id });
			const gone = made[0].before as Marker;
			return changed(made, { deleted: { id: gone.id, title: gone.title } });
		}
	},

	{
		name: 'create_region',
		title: 'Draw a region',
		does: 'adds',
		description:
			'Outlines an area on a world map and makes the map behind it, which the region is named after: a kingdom on the continent, a city in the kingdom, a district in the city. `leadsTo` in the answer is the id of that new map, ready for markers and regions of its own. Until it is given an image, the new map shows the part of this map’s image under the region, so draw the outline snugly around the place. `kind` battle makes a battle map behind it instead: a grid for a fight, and the end of the way in.',
		input: {
			type: 'object',
			required: ['mapId', 'name', 'points'],
			properties: {
				mapId: id('the world map it is drawn on', 'get_campaign'),
				name: { type: 'string', maxLength: LIMITS.name, description: 'What the place is called.' },
				points: POINTS,
				kind: {
					type: 'string',
					enum: ['world', 'battle'],
					description: 'The kind of map behind it: world unless said otherwise. It can’t be changed afterwards.'
				},
				hidden: {
					type: 'boolean',
					description: 'Hidden from the players: the region, its map, and every map further in are not there to them.'
				},
				closed: {
					type: 'boolean',
					description: 'Closed: the players see the region and its name, and can’t step into its map yet.'
				}
			}
		},
		async run(
			table,
			args: { mapId: string; name: string; points: Point[]; kind?: MapKind; hidden?: boolean; closed?: boolean }
		) {
			const made = await table.perform({ t: 'region.create', ...args });
			const drawn = made.find((event) => event.entity === 'region')!;
			return changed(made, { region: regionOut(drawn.after as Region) });
		}
	},

	{
		name: 'assign_region_images',
		title: 'Assign private Atlas artwork',
		does: 'changes',
		description:
			'Fill empty Atlas entries with hidden gallery pictures in one undoable batch. Give explicit region ids and ready gallery files. Repeating a private match is safe. Any conflict rejects the entire batch. Leaves captions, region visibility and map access unchanged.',
		input: {
			type: 'object',
			required: ['assignments'],
			properties: {
				assignments: {
					type: 'array',
					minItems: 1,
					maxItems: LIMITS.batch,
					items: {
						type: 'object',
						required: ['id', 'image'],
						properties: {
							id: id('the region', 'get_map'),
							image: { type: 'string', maxLength: 80, description: 'A hidden picture’s file from list_pictures.' }
						}
					}
				}
			}
		},
		async run(table, args: { assignments: AtlasAssignment[] }) {
			return assignRegionImages(table, args.assignments);
		}
	},

	{
		name: 'update_region',
		title: 'Change a region',
		does: 'changes',
		description:
			'Changes a region’s Atlas painting, caption, name, outline, visibility or map access. The name also names its map. Atlas artwork is separate from the map background. For clients missing assign_region_images, an id of atlas:<regionId>:<file> alone fills one empty entry privately. Reshaping a region whose map borrows its background slides the picture under existing markers.',
		input: {
			type: 'object',
			required: ['id'],
			properties: {
				id: id('the region', 'get_map'),
				name: { type: 'string', maxLength: LIMITS.name, description: 'What the place is called.' },
				points: POINTS,
				hidden: {
					type: 'boolean',
					description: 'Hidden from the players, with its map and every map further in. False reveals it.'
				},
				closed: {
					type: 'boolean',
					description: 'Closed: the players see it and can’t step in. False opens it.'
				},
				image: { type: 'string', nullable: true, maxLength: 80, description: 'Atlas painting from the gallery by file name, or null to remove. A new painting starts private.' },
				description: { type: 'string', maxLength: LIMITS.regionDescription, description: 'Short Atlas caption.' },
				imageRevealed: { type: 'boolean', description: 'Show the painting and caption to those who see the region, even when closed. Does not open its map.' },
				seenBy: SEEN_BY
			}
		},
		async run(
			table,
			args: Omit<Extract<Command, { t: 'region.update' }>, 't'> & { name?: string }
		) {
			const { id, name, ...shape } = args;
			// Older clients only forward fields from their cached tool schema. Normal
			// region ids are alphanumeric, so an assignment id cannot name a region.
			if (id.startsWith('atlas:')) {
				const pair = /^atlas:([A-Za-z0-9]+):([^:]+)$/.exec(id);
				if (!pair || name !== undefined || Object.keys(shape).length) {
					fail('invalid', 'Give only the Atlas assignment id atlas:<regionId>:<file>.');
				}
				return assignRegionImages(table, [{ id: pair[1], image: pair[2] }]);
			}
			const before = regionOf(table, id);
			const cmds: Command[] = [];
			// A region is called what its map is called.
			if (name !== undefined) cmds.push({ t: 'map.update', id: before.targetMapId, name });
			if (Object.keys(shape).length) cmds.push({ t: 'region.update', id, ...shape });
			if (!cmds.length) fail('invalid', 'Say what to change about the region.');
			const made = await table.perform({ t: 'batch', cmds });
			return changed(made, { region: regionOut(regionOf(table, id)) });
		}
	},

	{
		name: 'update_map',
		title: 'Change a map’s settings',
		does: 'changes',
		description:
			'Changes the settings of a map: its name, the image under it, and its scale. Give only what is to change. On a world map the scale is `miles` across and `dayMiles` for a day’s travel. On a battle map it is `cellFeet` for one cell and the `grid` over the image. `miles`, `dayMiles`, `units` and `diagonal` are said once on the outermost map and every map inside goes by them: null on an inner map means “as the maps further out have it”. The first map of the campaign is named after the campaign to begin with.',
		input: {
			type: 'object',
			required: ['id'],
			properties: {
				id: id('the map', 'get_campaign'),
				name: {
					type: 'string',
					maxLength: LIMITS.name,
					description: 'What the map is called. The region that leads to it is called the same.'
				},
				image: {
					type: 'string',
					maxLength: 80,
					description: 'A ready map file from upload_picture or list_pictures. The map takes its shape.'
				},
				miles: {
					type: 'number',
					nullable: true,
					minimum: LIMITS.milesMin,
					maximum: LIMITS.milesMax,
					description: 'World maps: how many miles it is from the left edge to the right. Always in miles, whatever `units` says.'
				},
				dayMiles: {
					type: 'number',
					nullable: true,
					minimum: LIMITS.dayMilesMin,
					maximum: LIMITS.dayMilesMax,
					description: 'World maps: how many miles a day’s travel covers here. 24 where no map says.'
				},
				units: {
					type: 'string',
					nullable: true,
					enum: UNITS,
					description: 'What distances are shown in: imperial is feet and miles, metric metres and kilometres.'
				},
				diagonal: {
					type: 'string',
					nullable: true,
					enum: DIAGONALS,
					description:
						'How a diagonal step is counted on battle maps: one (as one cell), alternate (every second one as two), true (as the crow flies).'
				},
				cellFeet: {
					type: 'number',
					minimum: LIMITS.cellFeetMin,
					maximum: LIMITS.cellFeetMax,
					description: 'Battle maps: how many feet one cell of the grid stands for.'
				},
				grid: {
					type: 'object',
					description: 'Battle maps: the grid over the image. Give only what is to change.',
					properties: {
						size: {
							type: 'number',
							minimum: LIMITS.gridMin,
							maximum: LIMITS.gridMax,
							description: 'The side of one cell, in pixels of the map image.'
						},
						x: { type: 'number', description: 'How far the grid is shifted right, in pixels.' },
						y: { type: 'number', description: 'How far the grid is shifted down, in pixels.' },
						shown: { type: 'boolean', description: 'Whether the lines are drawn. An image often brings its own.' }
					}
				},
				sight: {
					type: 'number',
					nullable: true,
					minimum: LIMITS.sightMin,
					maximum: LIMITS.sightMax,
					description:
						'Battle maps: how many feet a player’s token sees, which makes the fog follow the tokens. Null turns that off.'
				}
			}
		},
		async run(
			table,
			args: {
				id: string;
				name?: string;
				image?: string;
				miles?: number | null;
				dayMiles?: number | null;
				units?: Units | null;
				diagonal?: Diagonal | null;
				cellFeet?: number;
				grid?: Partial<Grid>;
				sight?: number | null;
			}
		) {
			if (Object.keys(args).length < 2) fail('invalid', 'Say what to change about the map.');
			const made = await table.perform({ t: 'map.update', ...args });
			return changed(made, { map: mapOut(snapshotOf(table, args.id)) });
		}
	},

	{
		name: 'set_date',
		title: 'Set the date in the world',
		does: 'changes',
		description:
			'Says what date it is in the campaign’s world, in the words of the setting’s own calendar: “15th of Mirtul, 1492 DR”. Everyone at the table sees it. An empty date clears it. There is no undo for this one: get_campaign tells the date as it is, to write back.',
		input: {
			type: 'object',
			required: ['date'],
			properties: { date: { type: 'string', maxLength: LIMITS.date, description: 'The date, on one line.' } }
		},
		async run(table, args: { date: string }) {
			return told({ date: (await table.setDate(args.date)) || null });
		}
	},

	{
		name: 'undo',
		title: 'Take changes back',
		does: 'changes',
		description:
			'Takes back changes made with the other tools, by the `undo` numbers they answered with: several at once to take back a whole piece of work. Undoing a new region deletes it, and its map, only while that map is still empty, and such a region can’t be brought back. The answer has `undo` numbers of its own: undoing those does again what was undone.',
		input: {
			type: 'object',
			required: ['changes'],
			properties: {
				changes: {
					type: 'array',
					minItems: 1,
					maxItems: LIMITS.batch,
					items: { type: 'integer', minimum: 1 },
					description: 'The `undo` numbers of the changes to take back, in any order.'
				}
			}
		},
		async run(table, args: { changes: number[] }) {
			// The last change first, so each finds things as it left them.
			const seqs = [...new Set(args.changes)].sort((a, b) => b - a);
			const made = await table.perform({
				t: 'batch',
				cmds: seqs.map((seq) => ({ t: 'history.revert', seq }))
			});
			return changed(made, { undone: seqs.length });
		}
	}
];
