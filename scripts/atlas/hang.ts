// Puts a folder of map pictures into a campaign: each picture goes into the
// gallery and is laid under the map it is named after.
//
//   bun scripts/atlas/hang.ts "Campaign name" maps/ploania --world Ploania
//
// `--world` names the picture that goes under the campaign's first map,
// which is called after the campaign and not after the world. A picture
// that matches no map is added to the gallery and left there.
//
// It goes through the same modules as the app, so each picture laid is an
// ordinary change the GM can undo. DATA_DIR says which data it works on,
// as it does for the app. Whoever has a map open reloads to see it.

import { readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { actorFor, getMembership } from '#lib/server/campaigns.ts';
import { openDb } from '#lib/server/db.ts';
import { addToGallery, newImageFile } from '#lib/server/gallery.ts';
import { campaigns, maps, users } from '#lib/server/schema.ts';
import { getStorage } from '#lib/server/storage.ts';
import { imageSize, sniffImage, thumbOf, tilesOf, uploadKey } from '#lib/server/tiles.ts';
import { perform } from '#lib/server/world.ts';
import { tileLevels } from '#lib/shared/tiles.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--world');
const worldPicture = at >= 0 ? args.splice(at, 2)[1] : null;
const [campaignName, folder] = args;
if (!campaignName || !folder) {
	console.error('Usage: bun scripts/atlas/hang.ts "Campaign name" <folder> [--world <picture name>]');
	process.exit(1);
}

const db = openDb();
const campaign = db.select().from(campaigns).where(eq(campaigns.name, campaignName)).get();
if (!campaign) {
	console.error(`No campaign is called "${campaignName}".`);
	process.exit(1);
}
const owner = db.select().from(users).where(eq(users.id, campaign.ownerId)).get()!;
const gm = actorFor(
	{ id: owner.id, name: owner.name, isGuest: false },
	getMembership(db, campaign.id, owner.id)!
);
const worldMaps = db
	.select({ id: maps.id, name: maps.name })
	.from(maps)
	.where(eq(maps.campaignId, campaign.id))
	.all();

for (const entry of readdirSync(folder).sort()) {
	const format = extname(entry).slice(1).toLowerCase();
	if (!['png', 'jpg', 'webp', 'avif'].includes(format)) continue;
	const name = basename(entry, extname(entry));
	const bytes = new Uint8Array(await Bun.file(join(folder, entry)).arrayBuffer());
	const size = await imageSize(bytes);
	if (!sniffImage(bytes) || !size) {
		console.log(`${entry}: not an image that can be read, skipped`);
		continue;
	}
	const file = newImageFile(format);
	await getStorage().put(uploadKey(file), bytes);
	if (tileLevels(size.width, size.height) > 0) await tilesOf(file);
	await thumbOf(file);
	addToGallery(db, gm, { kind: 'map', name, file, ...size });

	const mapId =
		name === worldPicture ? campaign.rootMapId : worldMaps.find((m) => m.name === name && m.id !== campaign.rootMapId)?.id;
	if (mapId) {
		perform(db, gm, { t: 'map.update', id: mapId, image: file });
		console.log(`${entry}: laid under ${name === worldPicture ? 'the first map' : `"${name}"`}`);
	} else console.log(`${entry}: in the gallery (no map is called "${name}")`);
}
