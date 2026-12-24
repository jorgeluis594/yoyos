import { orderedRows, removalOf, type EditFailure, type EditorDraft, type EditorOption, type EditorRow } from "@shared/product-variants";
import type { CreateProductError, SaveProductError } from "../infrastructure/product-api";
import { noEditorErrors, type EditorErrors } from "./product-editor-state";
import i18n from "@mobile/i18n";
import type { Currency } from "@shared/money";
import { moneyText } from "./volume-price-texts";
import { heldText } from "./stock-held-text";

/** «tallas», «colores», «mangas»: the option name in lower case, plural enough for the limit message. */
function plural(name: string) {
  const lower = name.trim().toLowerCase();
  return /[aeiouáéíóú]$/.test(lower) ? `${lower}s` : `${lower}es`;
}

const liveOptions = (draft: EditorDraft) => draft.options.filter((option) => !option.marked);
const liveValues = (option: EditorOption) => option.values.filter((value) => !value.marked);
const liveRows = (draft: EditorDraft) => orderedRows(draft).filter((row) => removalOf(draft, row) === null);

/** «Máximo 100 variantes» plus the arithmetic behind it. `added` is the option about to be added, if any. */
export function limitMessage(draft: EditorDraft, projected: number, added?: Readonly<{ name: string; values: number }>): string {
  if (draft.saved) {
    const current = liveRows(draft).length;
    return i18n.t("variantLimitSaved", { projected, current, added: projected - current });
  }
  const parts = [...liveOptions(draft).map((option) => ({ name: option.name, count: liveValues(option).length })), ...(added ? [{ name: added.name, count: added.values }] : [])];
  const product = parts.map((part) => `${part.count} ${plural(part.name)}`).join(" × ");
  return i18n.t("variantLimitNew", { projected, product });
}

/** The text for a rejected editor operation, or null when the operation needs none. */
export function editFailureMessage(failure: EditFailure, context: Readonly<{ draft: EditorDraft; name?: string; added?: Readonly<{ name: string; values: number }> }>): string {
  switch (failure.code) {
    case "TOO_MANY_VARIANTS": return `${i18n.t("variantLimitTitle")}. ${limitMessage(context.draft, failure.projected ?? 0, context.added)}`;
    case "TOO_MANY_VALUES": return i18n.t("tooManyValues", { count: failure.maximum ?? 30 });
    case "TOO_MANY_OPTIONS": return i18n.t("maxOptionsReached");
    case "OPTION_WITHOUT_VALUES": return i18n.t("optionNeedsValue");
    case "VARIANT_HAS_ORDERS_OR_STOCK": return i18n.t("cannotDeleteValue", { name: context.name ?? "", count: failure.blocked ?? 0 });
    case "VALUE_FOR_EXISTING_VARIANTS": return i18n.t("chooseAnotherForExisting", { name: context.name ?? "" });
    case "OPTION_HAS_SEVERAL_VALUES": return i18n.t("leaveOneValue", { name: context.name ?? "" });
    case "LAST_OPTION_VARIANT_INACTIVE": return i18n.t("activateBeforeLastOption");
    case "DUPLICATE_COMBINATION": return i18n.t("duplicateCombinationShort");
    default: return i18n.t("reviewProductData");
  }
}

type Rejection = SaveProductError | CreateProductError;
type Issue = NonNullable<Extract<Rejection, { code: "VALIDATION_ERROR" | "INVALID_INPUT" }>["issues"]>[number];

/** The shape the save request had: live options with live values, and the new rows in request order. */
function requestShape(draft: EditorDraft) {
  const options = liveOptions(draft).filter((option) => liveValues(option).length > 0).map((option) => ({ option, values: liveValues(option) }));
  const created = liveRows(draft).filter((row) => row.id === null);
  return { options, created };
}

/** The marked value that removes this row. */
const markedValueOf = (draft: EditorDraft, row: EditorRow) =>
  draft.options.flatMap((option) => option.values).find((value) => value.marked && Object.values(row.combination).includes(value.id));

/** The marked option that removes this row: its kept value is not the row's. */
const markedOptionOf = (draft: EditorDraft, row: EditorRow) =>
  draft.options.find((option) => option.marked && !(option.valueForExistingVariants === row.combination[option.id] || option.values.find((value) => !value.marked)?.id === row.combination[option.id]));

const hasVolumeSegment = (field: string) => field.split(".").includes("volumePrices");

function rowMessage(issue: Issue, currency: Currency): string {
  if (issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE") return issue.minQuantity !== undefined && issue.minimum !== undefined
    ? i18n.t("rowSaleBelowTier", { amount: moneyText(issue.minimum, currency, i18n.language), min: issue.minQuantity })
    : i18n.t("volumePricesRefused");
  if (hasVolumeSegment(issue.field)) return i18n.t("volumePricesRefused");
  if (issue.field === "photoId") return i18n.t("variantPhotoNotFound");
  if (issue.field === "sku" || issue.reason === "DUPLICATE_SKU") return i18n.t("skuInUseByVariant");
  if (issue.field === "salePrice") return issue.reason === "INVALID_PRECISION" ? i18n.t("maxTwoDecimals") : i18n.t("missingPrice");
  if (issue.field === "purchasePrice") return issue.reason === "INVALID_PRECISION" ? i18n.t("maxTwoDecimals") : i18n.t("purchasePriceInvalid");
  if (issue.field === "initialStock") return i18n.t("initialStockInvalid");
  if (issue.reason === "DUPLICATE_COMBINATION" || issue.reason === "DUPLICATE_VARIANT") return i18n.t("duplicateCombinationShort");
  return i18n.t("reviewVariant");
}

function valueMessage(issue: Issue, name: string, held: string | null): string {
  if (issue.reason === "VARIANT_HAS_STOCK" && held) return held;
  if (["VALUE_IN_USE", "VARIANT_HAS_ORDERS", "VARIANT_HAS_STOCK"].includes(issue.reason)) return i18n.t("cannotDeleteValueNow", { name });
  if (issue.reason === "DUPLICATE_VALUE") return i18n.t("valueDuplicated", { name });
  if (issue.reason === "TOO_LONG") return i18n.t("maxCharacters", { count: issue.maxLength ?? 30 });
  if (issue.reason === "REQUIRED") return i18n.t("valueRequired");
  return i18n.t("reviewProductData");
}

function optionMessage(issue: Issue, name: string): string {
  if (issue.reason === "DUPLICATE_OPTION") return i18n.t("optionDuplicated", { name });
  if (issue.reason === "TOO_LONG") return i18n.t("maxCharacters", { count: issue.maxLength ?? 30 });
  if (issue.reason === "REQUIRED") return i18n.t("optionNameRequired");
  if (issue.reason === "OPTION_WITHOUT_VALUES") return i18n.t("optionNeedsValue");
  if (issue.reason === "TOO_MANY_VALUES") return i18n.t("tooManyValues", { count: issue.maximum ?? 30 });
  if (issue.reason === "OPTION_HAS_SEVERAL_VALUES") return i18n.t("leaveOneValue", { name });
  if (issue.reason === "LAST_OPTION_VARIANT_INACTIVE") return i18n.t("activateBeforeLastOption");
  return i18n.t("reviewProductData");
}

/** Places each issue of a rejected save on the row, option or value the seller edited. Issues with no home are left to the form. */
export function editorErrorsOf(error: Rejection, draft: EditorDraft, currency: Currency = "PEN"): EditorErrors {
  if (error.code !== "VALIDATION_ERROR" && error.code !== "INVALID_INPUT") return noEditorErrors;
  const { options, created } = requestShape(draft);
  const rows: Record<string, string> = {};
  const optionErrors: Record<string, string> = {};
  const values: Record<string, string> = {};
  const rowFor = (id: string | undefined, index: number | undefined): EditorRow | undefined =>
    id !== undefined ? draft.rows.find((row) => row.id === id) : index !== undefined ? created[index] : undefined;
  // Where the units are that refuse a deletion; core says it only for a client that knows branches.
  const held = error.where ? heldText(i18n.t.bind(i18n), error.where) : null;
  for (const issue of error.issues ?? []) {
    if (issue.scope === "variant" || issue.scope === "newVariant") {
      const row = rowFor(issue.scope === "variant" ? issue.variantId : undefined, issue.scope === "newVariant" ? issue.index : undefined);
      if (!row) continue;
      const removal = removalOf(draft, row);
      const blocked = ["VARIANT_HAS_ORDERS", "VARIANT_HAS_STOCK", "VALUE_IN_USE"].includes(issue.reason);
      // A refused deletion belongs to the value or option the seller marked, where Deshacer is.
      const marked = blocked && removal === "value" ? markedValueOf(draft, row) : undefined;
      const markedOption = blocked && removal === "option" ? markedOptionOf(draft, row) : undefined;
      const units = issue.reason === "VARIANT_HAS_STOCK" ? held : null;
      if (marked) values[marked.id] ??= units ?? i18n.t("cannotDeleteValueNow", { name: marked.name });
      else if (markedOption) optionErrors[markedOption.id] ??= units ?? i18n.t("cannotDeleteValueNow", { name: markedOption.name });
      else rows[row.ref] ??= units ?? rowMessage(issue, currency);
    } else if (issue.scope === "value") {
      const option = options[issue.optionIndex ?? -1];
      const value = option?.values.find((candidate) => candidate.id === issue.valueId) ?? option?.values[issue.valueIndex ?? -1];
      if (value) values[value.id] ??= valueMessage(issue, value.name, held);
    } else if (issue.scope === "option") {
      const option = options.find((candidate) => candidate.option.id === issue.optionId) ?? options[issue.optionIndex ?? -1];
      if (option) optionErrors[option.option.id] ??= optionMessage(issue, option.option.name);
    }
  }
  return { rows, options: optionErrors, values };
}

/** Whether the save was refused because a variant's chosen photo is not in the product: the form is stale, so it offers Recargar producto. */
export function chosenPhotoRefused(error: Rejection): boolean {
  if (error.code !== "VALIDATION_ERROR" && error.code !== "INVALID_INPUT") return false;
  return (error.issues ?? []).some((issue) => (issue.scope === "variant" || issue.scope === "newVariant") && issue.field === "photoId" && issue.reason === "PHOTO_NOT_FOUND");
}

export const rowErrorCount = (errors: EditorErrors) => Object.keys(errors.rows).length;

/** The line above the form after a rejected save: rows first, then the options and values that carry the reason. */
export function errorSummary(errors: EditorErrors): string | null {
  const rows = rowErrorCount(errors);
  if (rows > 0) return i18n.t("reviewMarkedVariants", { count: rows });
  return Object.keys(errors.options).length + Object.keys(errors.values).length > 0 ? i18n.t("reviewOptionsAndValues") : null;
}
