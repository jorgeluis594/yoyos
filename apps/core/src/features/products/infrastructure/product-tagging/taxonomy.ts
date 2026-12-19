import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Taxonomy, TaxonomyAttribute, TaxonomyId, TaxonomyNode } from "@core/src/features/products/domain/product-tags";

const taxonomyFileSchema = z.strictObject({
  version: z.string().min(1),
  release: z.string().min(1),
  excludedVerticals: z.array(z.string()),
  attributes: z.array(z.tuple([z.number().int().positive(), z.string().min(1), z.array(z.tuple([z.number().int().positive(), z.string().min(1)])).min(1)])),
  attributeSets: z.array(z.array(z.number().int().min(0))),
  categories: z.array(z.tuple([z.string().regex(/^[a-z]{2}(-\d+)*$/), z.string().min(1), z.number().int().min(0)])).min(1),
});

/** Builds the taxonomy from the committed file's content; any unknown parent, attribute or set is a startup failure, never a silent skip. */
export function parseTaxonomy(content: unknown): Taxonomy {
  const parsed = taxonomyFileSchema.parse(content);
  const attributes = new Map<TaxonomyId, TaxonomyAttribute>();
  const valueAttribute = new Map<TaxonomyId, TaxonomyId>();
  const attributeIds = parsed.attributes.map(([number, label, values]): TaxonomyId => {
    const id = `a${number}` as TaxonomyId;
    const options = values.map(([valueNumber, valueLabel]) => ({ id: `v${valueNumber}` as TaxonomyId, label: valueLabel }));
    for (const option of options) valueAttribute.set(option.id, id);
    attributes.set(id, { id, label, values: options });
    return id;
  });
  const setIds = parsed.attributeSets.map((set) => set.map((index) => {
    const id = attributeIds[index];
    if (!id) throw new Error(`Taxonomy attribute set points to the unknown attribute ${index}`);
    return id;
  }));
  const children = new Map<TaxonomyId, TaxonomyId[]>();
  const nodes = new Map<TaxonomyId, TaxonomyNode>();
  for (const [raw, label, set] of parsed.categories) {
    const id = raw as TaxonomyId;
    const parent = raw.includes("-") ? raw.slice(0, raw.lastIndexOf("-")) as TaxonomyId : null;
    const parentNode = parent ? nodes.get(parent) : null;
    if (parent && !parentNode) throw new Error(`Taxonomy category ${raw} comes before its parent`);
    const attributesOf = setIds[set];
    if (!attributesOf) throw new Error(`Taxonomy category ${raw} points to the unknown attribute set ${set}`);
    nodes.set(id, { id, label, path: [...parentNode?.path ?? [], id], parent, children: [], attributes: attributesOf });
    if (parent) children.set(parent, [...children.get(parent) ?? [], id]);
  }
  for (const [parent, ids] of children) nodes.set(parent, { ...nodes.get(parent)!, children: ids });
  return { version: parsed.version, nodes, attributes, valueAttribute };
}

const taxonomyFile = "taxonomy-es.2026-11.json";

/**
 * The file the build script writes, read from disk (as the label PDF reads its fonts) to keep its 6 MB out of the type checker. Next to this module
 * when it runs from source (the worker and the scripts); from the app folder when a bundle runs, where this module's own URL is the bundle's.
 */
function taxonomyPath(): string {
  const beside = fileURLToPath(new URL(`./${taxonomyFile}`, import.meta.url));
  return existsSync(beside) ? beside : join(process.cwd(), "src/features/products/infrastructure/product-tagging", taxonomyFile);
}

let loaded: Taxonomy | null = null;

/** The committed taxonomy, parsed once on first use; the worker calls it at startup so a broken file fails there, and the web process, which never reads tags, never loads it. */
export function loadTaxonomy(): Taxonomy {
  loaded ??= parseTaxonomy(JSON.parse(readFileSync(taxonomyPath(), "utf8")));
  return loaded;
}
