import type { AuditChange } from "@core/src/features/assistants/domain/write-audit";

/** What the audit needs of a product just created, mapped by composition from the products feature's own type. */
export type AuditableCreated = Readonly<{
  name: string;
  variantCount: number;
  categories: readonly string[];
  hidden: boolean;
  /** Ids of the general photos in order, the first being the principal. */
  photoIds: readonly string[];
}>;

/** The changes a creation records: everything the call set, each with `before: null`. Never empty. */
export function createdAuditChanges(created: AuditableCreated): readonly AuditChange[] {
  return [
    { field: "name", before: null, after: created.name },
    { field: "variant_count", before: null, after: created.variantCount },
    { field: "categories", before: null, after: [...created.categories] },
    { field: "hidden", before: null, after: created.hidden },
    { field: "general_photos", before: null, after: [...created.photoIds] },
  ];
}
