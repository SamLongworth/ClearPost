// Turns an SVG page into a believable scan or photo: rotation, blur, noise, contrast, JPEG artefacts.
import sharp from "sharp";
import { createRng } from "./rng.ts";
import type { ScanOpts } from "./cases.ts";

export async function scanPage(svg: string, o: ScanOpts, seed: number, format: "jpeg" | "png"): Promise<Buffer> {
  const rng = createRng(seed);
  let img = sharp(Buffer.from(svg), { density: 150 }).flatten({ background: "#ffffff" });
  if (o.gray) img = img.grayscale();
  if (o.blur > 0) img = img.blur(o.blur);
  img = img.linear(o.contrast, (1 - o.contrast) * 128 * o.brightness);
  img = img.modulate({ brightness: o.brightness });
  const rotated = await img.rotate(o.angle, { background: o.paper }).raw().toBuffer({ resolveWithObject: true });
  const { data, info } = rotated;
  const ch = info.channels;
  // Paper tint and grain, applied to the raw pixels so results are deterministic.
  const out = Buffer.from(data);
  for (let i = 0; i < out.length; i += ch) {
    const n = (rng.next() - 0.5) * 2 * o.noise;
    for (let k = 0; k < Math.min(ch, 3); k++) out[i + k] = Math.max(0, Math.min(255, out[i + k] + n));
  }
  const pipeline = sharp(out, { raw: { width: info.width, height: info.height, channels: ch } });
  return format === "jpeg" ? pipeline.jpeg({ quality: o.jpegQuality, mozjpeg: false }).toBuffer() : pipeline.png({ compressionLevel: 9 }).toBuffer();
}
