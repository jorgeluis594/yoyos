import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ValidationIssue } from "@core/src/features/products/domain/errors";

/** Reasons only the assistant path produces. */
export type AssistantOnlyReason = "UNKNOWN_CATEGORY" | "UNUSED_OPTION_VALUE";
export type AssistantIssueReason = ValidationIssue["reason"] | AssistantOnlyReason;

/**
 * Products' plain projection of `ValidationIssue` with the data the texts of an assistant need: where the issue is (field, variant, option, value)
 * in the assistant's own terms and the numbers a line quotes. Plain data, no messages: the texts belong to the presentation.
 */
export type AssistantWriteIssue = Readonly<{
  reason: AssistantIssueReason;
  field: string;
  /** Position of the variant in the assistant's list, when the issue belongs to one. */
  variantIndex?: number;
  /** The option values of that variant, in option order. */
  variantValues?: readonly string[];
  optionName?: string;
  valueName?: string;
  amountCents?: number;
  limit?: number;
  categoryName?: string;
  /** Position in the photo list the assistant sent, for the issues of one photo. */
  photoIndex?: number;
  /** The store's category names, for `UNKNOWN_CATEGORY`. */
  storeCategories?: readonly string[];
}>;

/** What the assistant sent, to give indexes their names: options in order, variants in order, stored variants by id. */
export type AssistantIssueContext = Readonly<{
  options?: readonly Readonly<{ name: string; values: readonly string[] }>[];
  variants?: readonly Readonly<{ values: readonly string[] }>[];
  variantIndexById?: ReadonlyMap<string, number>;
  /** The category names sent, in order, to name the entry a category issue belongs to. */
  categories?: readonly string[];
}>;

function limitOf(issue: ValidationIssue): number | undefined {
  switch (issue.reason) {
    case "TOO_LONG": return issue.maxLength;
    case "INVALID_PRECISION": return issue.maxDecimals;
    case "INVALID_PRICE": return issue.maximum;
    case "TOO_MANY_PHOTOS": case "TOO_MANY_CATEGORIES": case "CATEGORY_LIMIT_REACHED": case "TOO_MANY_OPTIONS": case "TOO_MANY_VALUES": case "TOO_MANY_VARIANTS":
      return issue.maximum;
    default: return undefined;
  }
}

function amountOf(issue: ValidationIssue): number | undefined {
  /** Tier prices are stored in units of the currency (soles); the issue speaks in integer cents. */
  if (issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE") return Math.round(issue.minimum * 100);
  if (issue.reason === "INVALID_PRICE") return Math.round(issue.minimum * 100);
  return undefined;
}

function locationOf(issue: ValidationIssue, context: AssistantIssueContext): Partial<AssistantWriteIssue> {
  switch (issue.scope) {
    case "option": return { optionName: context.options?.[issue.optionIndex]?.name };
    case "value": return { optionName: context.options?.[issue.optionIndex]?.name, valueName: context.options?.[issue.optionIndex]?.values[issue.valueIndex] };
    case "photo": return { photoIndex: issue.index };
    case "product": return issue.index === undefined || context.categories?.[issue.index] === undefined ? {} : { categoryName: context.categories[issue.index] };
    case "newVariant": return { variantIndex: issue.index, variantValues: context.variants?.[issue.index]?.values };
    case "variant": {
      const index = context.variantIndexById?.get(issue.variantId);
      return index === undefined ? {} : { variantIndex: index, variantValues: context.variants?.[index]?.values };
    }
    default: return {};
  }
}

/** The pure mapping from the form's issues, reading every field the texts need and dropping what is undefined. */
export function toAssistantWriteIssues(issues: readonly ValidationIssue[], context: AssistantIssueContext = {}): readonly AssistantWriteIssue[] {
  return issues.map((issue) => {
    const mapped: AssistantWriteIssue = { reason: issue.reason, field: issue.field, ...locationOf(issue, context), limit: limitOf(issue), amountCents: amountOf(issue) };
    return Object.fromEntries(Object.entries(mapped).filter(([, value]) => value !== undefined)) as AssistantWriteIssue;
  });
}

/** The rejection every assistant product write answers with when its input breaks product rules: each problem, together. */
export type AssistantInvalid = Readonly<{ code: "ASSISTANT_INVALID"; message: string; issues: readonly [AssistantWriteIssue, ...AssistantWriteIssue[]] }>;

export const assistantInvalid = (issues: readonly AssistantWriteIssue[]): Result<never, AssistantInvalid> =>
  err({ code: "ASSISTANT_INVALID", message: "Invalid product", issues: issues as AssistantInvalid["issues"] });
