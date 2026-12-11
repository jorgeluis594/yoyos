/**
 * The problems a write call can report, as plain data with what each Spanish line needs (the lines are presentation, in
 * `presentation/tools/write-issue-texts.ts`). The capability of each tool maps products' `AssistantWriteIssue` onto this union.
 * Money arrives already formatted (`"S/ 39.999"`); `variant` is the combination as the agent sent it (`"M / Azul"`), `null` for a product without options.
 */
export type WriteIssue =
  | Readonly<{ reason: "REQUIRED"; field: string }>
  | Readonly<{ reason: "TOO_LONG"; field: string; limit: number }>
  | Readonly<{ reason: "INVALID_PRICE"; variant: string | null; amount: string; minimum: string; maximum: string }>
  | Readonly<{ reason: "INVALID_PRECISION"; variant: string | null; amount: string; maxDecimals: number }>
  | Readonly<{ reason: "INVALID_STOCK"; variant: string | null }>
  | Readonly<{ reason: "DUPLICATE_SKU"; sku: string }>
  | Readonly<{ reason: "DUPLICATE_COMBINATION"; variant: string }>
  | Readonly<{ reason: "INVALID_COMBINATION"; variant: string | null }>
  | Readonly<{ reason: "TOO_MANY_VARIANTS"; count: number; limit: number }>
  | Readonly<{ reason: "TOO_MANY_OPTIONS"; limit: number }>
  | Readonly<{ reason: "TOO_MANY_VALUES"; option: string; limit: number }>
  | Readonly<{ reason: "DUPLICATE_OPTION"; option: string }>
  | Readonly<{ reason: "DUPLICATE_VALUE"; option: string; value: string }>
  | Readonly<{ reason: "OPTION_WITHOUT_VALUES"; option: string }>
  | Readonly<{ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE"; variant: string | null; salePrice: string; volumePrice: string }>
  | Readonly<{ reason: "TOO_MANY_PHOTOS"; limit: number; value: string | null }>
  | Readonly<{ reason: "DUPLICATE_PHOTO" }>
  | Readonly<{ reason: "PHOTO_NOT_FOUND"; product: string }>
  | Readonly<{ reason: "TOO_MANY_CATEGORIES"; limit: number }>
  | Readonly<{ reason: "UNKNOWN_CATEGORY"; category: string; storeCategories: readonly string[] }>
  | Readonly<{ reason: "UNUSED_OPTION_VALUE"; option: string; value: string }>
  // Any other product rule: named by its field so the agent can still correct it.
  | Readonly<{ reason: "OTHER"; field: string; variant: string | null }>;

export type WriteIssueReason = WriteIssue["reason"];
