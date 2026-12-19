import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { z } from "zod";

/** The pinned release of the public product taxonomy (MIT). Changing it changes the taxonomy version and `products:tag` retags the catalog. */
export const taxonomyRelease = "v2026-11";
const language = "es";

/** Verticals no social seller sells (and the empty «Sin categoría»), by id: vehicles and parts, business and industrial, software, gift cards, bundles, religious and ceremonial, mature. */
export const excludedVerticals: readonly string[] = ["vp", "bi", "so", "gc", "bu", "rc", "ma", "na"];

const idOf = (gid: string) => gid.slice(gid.lastIndexOf("/") + 1);
const numberOf = (gid: string) => Number(idOf(gid));

const sourceCategoriesSchema = z.object({
  version: z.string(),
  verticals: z.array(z.object({
    prefix: z.string(),
    categories: z.array(z.object({ id: z.string(), name: z.string().min(1), parent_id: z.string().nullable(), attributes: z.array(z.object({ id: z.string() })) })),
  })),
});
const sourceAttributesSchema = z.object({
  attributes: z.array(z.object({ id: z.string(), name: z.string().min(1), values: z.array(z.object({ id: z.string(), name: z.string().min(1) })) })),
});

/** The committed file: attribute ids and value ids are the numbers of the source (`a<n>` and `v<n>` in the app), a category is `[id, name, attribute set]`. */
export type TaxonomyFile = Readonly<{
  version: string;
  release: string;
  excludedVerticals: readonly string[];
  attributes: readonly (readonly [number, string, readonly (readonly [number, string])[]])[];
  /** Each set lists indexes into `attributes`; many categories share one. */
  attributeSets: readonly (readonly number[])[];
  /** Parents come before their children; the parent of `aa-1-2` is `aa-1`, and a vertical (`aa`) has none. */
  categories: readonly (readonly [string, string, number])[];
}>;

/** Builds the Spanish subset from the release's `categories.es.json` and `attributes.es.json`. Fails on a missing label, a broken parent or a dangling attribute, never at runtime. */
export function buildTaxonomyFile(categoriesSource: unknown, attributesSource: unknown, release: string): TaxonomyFile {
  const source = sourceCategoriesSchema.parse(categoriesSource);
  const attributeSource = sourceAttributesSchema.parse(attributesSource);
  const attributesById = new Map(attributeSource.attributes.map((attribute) => [numberOf(attribute.id), attribute]));
  const excluded = new Set(excludedVerticals);
  const attributeIndex = new Map<number, number>();
  const attributes: [number, string, [number, string][]][] = [];
  const attributeSets: number[][] = [];
  const setIndex = new Map<string, number>();
  const categories: [string, string, number][] = [];
  for (const vertical of source.verticals) {
    if (excluded.has(vertical.prefix)) continue;
    const ids = new Set(vertical.categories.map((category) => idOf(category.id)));
    for (const category of vertical.categories) {
      const id = idOf(category.id);
      const parent = category.parent_id === null ? null : idOf(category.parent_id);
      if ((parent === null) !== !id.includes("-") || (parent !== null && (!ids.has(parent) || id.slice(0, id.lastIndexOf("-")) !== parent))) throw new Error(`Category ${id} has a parent that is not its prefix`);
      const members: number[] = [];
      for (const reference of category.attributes) {
        const attribute = attributesById.get(numberOf(reference.id));
        if (!attribute) throw new Error(`Category ${id} lists the unknown attribute ${reference.id}`);
        if (!attribute.values.length) continue;
        let index = attributeIndex.get(numberOf(attribute.id));
        if (index === undefined) {
          index = attributes.length;
          attributeIndex.set(numberOf(attribute.id), index);
          attributes.push([numberOf(attribute.id), attribute.name, attribute.values.map((value): [number, string] => [numberOf(value.id), value.name])]);
        }
        members.push(index);
      }
      const key = [...new Set(members)].sort((left, right) => left - right).join(",");
      let set = setIndex.get(key);
      if (set === undefined) {
        set = attributeSets.length;
        setIndex.set(key, set);
        attributeSets.push(key ? key.split(",").map(Number) : []);
      }
      categories.push([id, category.name, set]);
    }
  }
  categories.sort((left, right) => left[0].split("-").length - right[0].split("-").length || (left[0] < right[0] ? -1 : 1));
  return { version: source.version, release, excludedVerticals, attributes, attributeSets, categories };
}

const releaseUrl = (file: string) => `https://github.com/Shopify/product-taxonomy/releases/download/${taxonomyRelease}/${file}.${language}.json.gz`;
const licenseUrl = `https://raw.githubusercontent.com/Shopify/product-taxonomy/${taxonomyRelease}/LICENSE`;

async function download(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Unable to download ${url}: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  const folder = join(dirname(fileURLToPath(import.meta.url)), "../src/features/products/infrastructure/product-tagging");
  const [categories, attributes, license] = await Promise.all([download(releaseUrl("categories")), download(releaseUrl("attributes")), download(licenseUrl)]);
  const file = buildTaxonomyFile(JSON.parse(gunzipSync(categories).toString("utf8")), JSON.parse(gunzipSync(attributes).toString("utf8")), taxonomyRelease);
  const text = JSON.stringify(file);
  writeFileSync(join(folder, `taxonomy-es.${file.version}.json`), text);
  writeFileSync(join(folder, "LICENSE-taxonomy"), license);
  console.log(`Wrote taxonomy ${file.version}: ${file.categories.length} categories, ${file.attributes.length} attributes, sha256 ${createHash("sha256").update(text).digest("hex").slice(0, 12)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
