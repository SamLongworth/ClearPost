// Generates the raster brand files from the supplied SVGs, with no redesign: the favicon SVG (white c on flat
// #23407A, already square and full-bleed) scaled to the Apple touch and manifest sizes, and the white wordmark
// centred on flat #23407A for the social image. Run: npm run marketing:brand
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "..", "public", "brand");
const favicon = readFileSync(join(dir, "clearpost-favicon.svg"));
const wordmark = readFileSync(join(dir, "clearpost-wordmark-white.svg"));

for (const [name, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]]) {
  await sharp(favicon, { density: (size / 48) * 72 }).resize(size, size).flatten({ background: "#23407A" }).png().toFile(join(dir, name));
}

// 1200 x 630, wordmark 560 px wide (viewBox 1000 x 254.52), centred.
const markWidth = 560;
const mark = await sharp(wordmark, { density: 300 }).resize({ width: markWidth }).png().toBuffer();
const { height: markHeight } = await sharp(mark).metadata();
await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#23407A" } })
  .composite([{ input: mark, left: Math.round((1200 - markWidth) / 2), top: Math.round((630 - markHeight) / 2) }])
  .flatten({ background: "#23407A" })
  .png()
  .toFile(join(dir, "clearpost-social-1200x630.png"));
console.log("Wrote apple-touch-icon.png, icon-192.png, icon-512.png, clearpost-social-1200x630.png to public/brand");
