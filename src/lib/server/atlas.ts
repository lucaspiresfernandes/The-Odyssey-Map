import { and, eq, isNull } from 'drizzle-orm';
import { canEnterRegion, canSeeMarker, canSeeRegion, regionForEyes, roleOf, type Who } from '../shared/rules';
import type { AtlasEntry, Point, TablePicture } from '../shared/types';
import type { Db } from './db';
import { maps, markers, regions } from './schema';
import { isConcealed, regionColumns, targetMap } from './world';

/** Shared by the Atlas and the map legend supplied to MCP. */
export function within(points: Point[], [x, y]: Point): boolean {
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

/** A visible region clicked on the map can be read without revealing its artwork. */
export function atlasFor(
	db: Db,
	campaignId: string,
	who: Who,
	clickedId: string | null = null
): AtlasEntry[] {
	const gm = roleOf(who) === 'gm';
	const all = db
		.select({ id: maps.id, name: maps.name, parentId: maps.parentId, fog: maps.fog })
		.from(maps)
		.where(eq(maps.campaignId, campaignId))
		.all();
	const byId = new Map(all.map((map) => [map.id, map]));
	const doors = db
		.select(regionColumns)
		.from(regions)
		.innerJoin(targetMap, eq(targetMap.id, regions.targetMapId))
		.where(eq(targetMap.campaignId, campaignId))
		.orderBy(targetMap.name)
		.all();
	const pins = db
		.select({
			id: markers.id,
			mapId: markers.mapId,
			type: markers.type,
			title: markers.title,
			description: markers.description,
			image: markers.image,
			x: markers.x,
			y: markers.y,
			kind: markers.kind,
			hidden: markers.hidden,
			seenBy: markers.seenBy,
			locked: markers.locked,
		})
		.from(markers)
		.innerJoin(maps, eq(maps.id, markers.mapId))
		.where(
			and(eq(maps.campaignId, campaignId), eq(markers.kind, 'world'), isNull(markers.deletedAt)),
		)
		.orderBy(markers.title)
		.all()
		.filter((pin) => (gm || !pin.locked) && canSeeMarker(who, pin, byId.get(pin.mapId)?.fog));
	const children = Map.groupBy(doors, (door) => door.mapId);
	const places = Map.groupBy(pins, (pin) => pin.mapId);
	const entries: AtlasEntry[] = [];
	function visit(mapId: string, path: string[], openToAll: boolean) {
		const map = byId.get(mapId);
		if (!map || path.length >= 64) return;
		const here = [...path, map.name];
		for (const region of children.get(mapId) ?? []) {
			if (!canSeeRegion(who, region, map.fog)) continue;
			const { id, targetMapId, name, image, description, imageRevealed, closed } =
				regionForEyes(who, region);
			const visible = openToAll && canSeeRegion('player', region, map.fog);
			const enter = canEnterRegion(who, region, map.fog);
			if (gm || image || id === clickedId) {
				// A landmark may be marked at both scales. Prefer its local card.
				const local = enter ? (places.get(targetMapId) ?? []) : [];
				const outer = (places.get(mapId) ?? []).filter(
					(pin) =>
						within(region.points, [pin.x, pin.y]) &&
						!local.some((other) => other.title === pin.title && other.image === pin.image),
				);
				entries.push({
					id,
					mapId,
					targetMapId,
					name,
					image,
					description,
					imageRevealed,
					closed,
					path: here,
					public: visible,
					places: [...local, ...outer].map(({ id, type, title, description, image }) => ({
						id,
						type,
						title,
						description,
						image,
					})),
				});
			}
			if (enter) visit(targetMapId, here, visible && !closed);
		}
	}
	for (const map of all) if (!map.parentId) visit(map.id, [], true);
	return entries;
}

/** A live session only. The GM supplies a region id, never a file or title. */
const showing = new Map<string, TablePicture>();

export function publicPicture(db: Db, campaignId: string, id: string): TablePicture | null {
	const row = db
		.select({ region: regionColumns, fog: maps.fog })
		.from(regions)
		.innerJoin(maps, eq(maps.id, regions.mapId))
		.innerJoin(targetMap, eq(targetMap.id, regions.targetMapId))
		.where(and(eq(maps.campaignId, campaignId), eq(regions.id, id)))
		.get();
	if (!row || !canSeeRegion('player', row.region, row.fog)) return null;
	const { image, imageRevealed, mapId, name } = row.region;
	if (!image || !imageRevealed || isConcealed(db, mapId)) return null;
	return { id, name, image };
}

export function present(campaignId: string, picture: TablePicture | null) {
	if (picture) showing.set(campaignId, picture);
	else showing.delete(campaignId);
}

export function presentation(campaignId: string) {
	return showing.get(campaignId) ?? null;
}

/** A new painting needs a fresh invitation, even if already revealed. */
export function refreshPresentation(db: Db, campaignId: string): TablePicture | null | undefined {
	const old = presentation(campaignId);
	if (!old) return;
	const current = publicPicture(db, campaignId, old.id);
	const next = current?.image === old.image ? current : null;
	if (next?.name === old.name) return;
	present(campaignId, next);
	return next;
}
