import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

/**
 * The tags the committed catalog's products carry, as a tagger would have given them: a category of the taxonomy (its ancestors below the vertical
 * are implied) and attribute values, by taxonomy id. Committed as a file so a run never depends on the tagging model. A product without an entry is untagged.
 */
const tagsSchema = z.record(z.string(), z.strictObject({
  category: z.string().regex(/^[a-z]{2}(-\d+)+$/),
  values: z.array(z.string().regex(/^v\d+$/)),
}));
export type CatalogProductTags = z.output<typeof tagsSchema>[string];

export const committedCatalogTags: Readonly<Record<string, CatalogProductTags>> =
  tagsSchema.parse(JSON.parse(readFileSync(resolve(import.meta.dirname, "catalog-tags.json"), "utf8")));

/** Every taxonomy id a tagged product stores: its category, each ancestor below the vertical, and its values. */
export function tagIdsOf(tags: CatalogProductTags): readonly { id: string; kind: "category" | "value" }[] {
  const parts = tags.category.split("-");
  const path = parts.slice(1).map((_, index) => parts.slice(0, index + 2).join("-"));
  return [...path.map((id) => ({ id, kind: "category" as const })), ...tags.values.map((id) => ({ id, kind: "value" as const }))];
}
