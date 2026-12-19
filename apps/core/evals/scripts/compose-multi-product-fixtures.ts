// Composes the multi-product screenshot fixtures from the catalog photos, with no model call: a table with several products, and two products circled.
// Run from apps/core: node evals/scripts/compose-multi-product-fixtures.ts
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";

const images = resolve(import.meta.dirname, "../fixtures/images");
const catalog = (name: string) => readFileSync(resolve(images, "catalog", `${name}.jpg`));
const CELL = 360, GAP = 12;

/** The products in a grid on a light table, left to right and top to bottom. */
async function table(names: readonly string[], columns: number): Promise<Buffer> {
  const rows = Math.ceil(names.length / columns);
  const tiles = await Promise.all(names.map(async (name, index) => ({
    input: await sharp(catalog(name)).resize(CELL, CELL, { fit: "cover" }).toBuffer(),
    left: GAP + (index % columns) * (CELL + GAP), top: GAP + Math.floor(index / columns) * (CELL + GAP),
  })));
  return sharp({ create: { width: GAP + columns * (CELL + GAP), height: GAP + rows * (CELL + GAP), channels: 3, background: "#e9e4dc" } })
    .composite(tiles).jpeg({ quality: 88 }).toBuffer();
}

/** Two products side by side, each circled in red as a customer marks them. */
async function circled(left: string, right: string): Promise<Buffer> {
  const size = 480;
  const ring = Buffer.from(`<svg width="${size}" height="${size}"><ellipse cx="${size / 2}" cy="${size / 2}" rx="${size / 2 - 10}" ry="${size / 2 - 10}" fill="none" stroke="#e11d2e" stroke-width="10"/></svg>`);
  const tile = async (name: string, offset: number) => [
    { input: await sharp(catalog(name)).resize(size, size, { fit: "cover" }).toBuffer(), left: offset, top: 0 }, { input: ring, left: offset, top: 0 }];
  return sharp({ create: { width: size * 2 + GAP * 3, height: size + GAP * 2, channels: 3, background: "#ffffff" } })
    .composite([...await tile(left, GAP), ...await tile(right, size + GAP * 2)].map((layer) => ({ ...layer, top: GAP }))).jpeg({ quality: 88 }).toBuffer();
}

const out = (name: string, bytes: Buffer) => writeFileSync(resolve(images, "customer", name), bytes);
out("mesa-varias-prendas-verde.jpg", await table(["polo-basico", "polo-oversize", "polo-rayas", "gorra-trucker", "polera-capucha", "chompa-tejida"], 3));
out("mesa-varias-prendas-sin-indicacion.jpg", await table(["gorra-snapback", "polo-premium", "polera-cuello-redondo", "correa-cuero", "polo-oversize", "polo-basico"], 3));
out("dos-prendas-marcadas.jpg", await circled("polo-rayas", "gorra-trucker"));
