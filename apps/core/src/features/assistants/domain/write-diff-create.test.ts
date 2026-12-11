import { expect, test } from "vitest";
import { createdAuditChanges } from "@core/src/features/assistants/domain/write-diff-create";

test("records name, variant count, categories, visibility and photos with no previous value", () => {
  const changes = createdAuditChanges({ name: "Blusa lino", variantCount: 6, categories: ["Blusas"], hidden: false, photoIds: ["a", "b", "c"] });
  expect(changes).toEqual([
    { field: "name", before: null, after: "Blusa lino" },
    { field: "variant_count", before: null, after: 6 },
    { field: "categories", before: null, after: ["Blusas"] },
    { field: "hidden", before: null, after: false },
    { field: "general_photos", before: null, after: ["a", "b", "c"] },
  ]);
});

test("never returns an empty list, even for a product without categories or photos", () => {
  expect(createdAuditChanges({ name: "Polo", variantCount: 1, categories: [], hidden: true, photoIds: [] })).toHaveLength(5);
});
