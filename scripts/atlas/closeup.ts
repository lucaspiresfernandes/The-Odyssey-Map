// Draws a close-up: the map of one region of the world, drawn for itself.
// The world's map shows a town as a few hundred roofs; its close-up shows
// the same place with every house, yard and boat, on the same coast.
//
//   bun scripts/atlas/closeup.ts Abros                 the whole of it, into maps/closeups/
//   bun scripts/atlas/closeup.ts Abros --draft         a quarter the size, quick, to look at
//   bun scripts/atlas/closeup.ts Abros --width <n>     how wide the picture is, in pixels (8192)
//   bun scripts/atlas/closeup.ts Abros --jpeg          as a plain JPEG, not a WebP: the only way past 16383 pixels,
//                                                      or past what a WebP of a crowded town can hold
//   bun scripts/atlas/closeup.ts Abros --look <parts>  only parts of it, closer: name:x0,y0,x1,y1 in
//                                                      fractions of the map, several with ; between them
//   bun scripts/atlas/closeup.ts Abros --scale <n>     with --look: pixels to a foot (0.75)
//   bun scripts/atlas/closeup.ts Abros --out <folder>  somewhere other than maps/closeups/
//   bun scripts/atlas/closeup.ts Abros --fresh         read the land from the world again, not reuse it
//
// What stands where is in closeups/<name>.json beside this file: the
// region's box on the world's map, how many miles across it is, and the
// places its markers name. The land itself comes from the world's atlas,
// so the terrain must have been built first (ploania.ts).

import { mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { castShadows, sheet, type Sheet } from './closedraw.ts';
import { buildGround, drawBrooks, paintGround } from './closeground.ts';
import { readLand } from './closeland.ts';
import { buildTown, drawTown, type Plan } from './closetown.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => (flag(name) ? args[args.indexOf(`--${name}`) + 1] : null);
const name = args[0];
if (!name || name.startsWith('--')) {
	console.error('Which region? bun scripts/atlas/closeup.ts <name>');
	process.exit(1);
}
const OUT = value('out') ?? 'maps/closeups';
mkdirSync(OUT, { recursive: true });
const started = Date.now();
const log = (line: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s  ${line}`);

const plan: Plan = await Bun.file(new URL(`./closeups/${name.toLowerCase()}.json`, import.meta.url)).json();
const land = await readLand(plan.name, plan.box, flag('fresh'), log);
const ground = buildGround(land, plan.miles, log, plan.harbour, plan.fields === 'all');
const town = buildTown(ground, plan, log);

/** Draws one window of the place, given in feet, and saves it. */
async function draw(file: string, x0: number, y0: number, wide: number, tall: number, width: number) {
	const sh: Sheet = sheet(x0, y0, wide, tall, width);
	paintGround(ground, sh, town.look);
	drawBrooks(ground, sh);
	drawTown(ground, town, sh);
	castShadows(sh);
	town.after(sh);
	const image = sharp(sh.rgb, { raw: { width: sh.width, height: sh.height, channels: 3 }, limitInputPixels: false });
	// A JPEG is saved plain, not in passes: the app reads a plain one a strip at a time, in next to no memory.
	const packed = file.endsWith('.png') ? image.png() : file.endsWith('.jpg') ? image.jpeg({ quality: 92, chromaSubsampling: '4:4:4', progressive: false }) : image.webp({ quality: 92, effort: 4 });
	await packed.toFile(file);
	log(`${file}  ${sh.width}x${sh.height}`);
}

const looks = value('look');
if (looks) {
	const scale = Number(value('scale')) || 0.75;
	for (const part of looks.split(';')) {
		const [label, box] = part.split(':');
		const [l, t, r, b] = box.split(',').map(Number);
		const wide = (r - l) * ground.wide;
		await draw(`${OUT}/${plan.name} - ${label}.png`, l * ground.wide, t * ground.tall, wide, (b - t) * ground.tall, Math.round(wide * scale));
	}
} else {
	const width = flag('draft') ? 2048 : Number(value('width')) || 8192;
	await draw(`${OUT}/${plan.name}${flag('draft') ? '.draft' : ''}.${flag('jpeg') ? 'jpg' : 'webp'}`, 0, 0, ground.wide, ground.tall, width);
}
