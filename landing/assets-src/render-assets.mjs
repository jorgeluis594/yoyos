// Renders the committed icon assets of public/ from the brand SVGs. The Open Graph image is a page, not an SVG:
// see the render command at the top of og-image.html.
// Run from landing/: node assets-src/render-assets.mjs
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const read = (path) => readFileSync(new URL(path, import.meta.url));
const background = "#F7F4EF";

async function squareIcon(size, fill, path) {
  const inner = Math.round(size * fill);
  const mark = await sharp(read("../src/assets/brand/yoyos-isotipo.svg"), { density: 300 })
    .resize({ width: inner, height: inner, fit: "inside" })
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: mark, gravity: "centre" }])
    .png({ compressionLevel: 9 })
    .toFile(new URL(path, import.meta.url).pathname);
}

async function logo512(path) {
  await sharp(read("../src/assets/brand/yoyos-isotipo.svg"), { density: 300 })
    .resize({ width: 512, height: 512, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(new URL(path, import.meta.url).pathname);
}

/** Re-encodes the Chromium capture of og-image.html as a palette PNG, under the 300 KB the page budget allows. */
async function shrinkOgImage(path) {
  const file = new URL(path, import.meta.url).pathname;
  writeFileSync(file, await sharp(readFileSync(file)).png({ compressionLevel: 9, quality: 60, effort: 10 }).toBuffer());
}

await squareIcon(192, 0.7, "../public/icon-192.png");
await squareIcon(512, 0.7, "../public/icon-512.png");
await logo512("../public/logo-512.png");
await shrinkOgImage("../public/og/yoyos-1200x630.png");
