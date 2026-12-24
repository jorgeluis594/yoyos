import { createInstance } from "i18next";
import resources from "@core/app/locales";
import type { CreateError } from "@core/src/features/products/application/create";
import type { SaveProductError } from "@core/src/features/products/application/save-product";
import type { InputError } from "@core/src/features/products/presentation/request-input";
import { formatCurrency } from "@core/app/format-currency";
import type { ValidationIssue } from "@core/src/features/products/domain/errors";
import type { VariantStockWhere } from "@shared/contracts/products";
import { heldText } from "@core/src/features/products/presentation/warehouse-held";

const translations = createInstance();
void translations.init({ lng: "es", fallbackLng: "es", resources, initAsync: false, interpolation: { escapeValue: false } });
export type Language = "es" | "pt";

/** The fixed translator the product texts of the server use; React escapes what it renders, so values are not escaped twice. */
export const productText = (language: Language) => translations.getFixedT(language, "translation");

export type FormErrors = Readonly<{ form?: string; photos?: string; categories?: string; changed?: string; inDoubt?: string; name?: string; description?: string; sku?: string; salePrice?: string; purchasePrice?: string; initialStock?: string }>;

/** One rejected part of an editor save, with the text to show next to its option, value or row. */
export type FeedbackIssue = Readonly<{
  scope: "product" | "option" | "value" | "variant" | "newVariant" | "photo";
  field: string; reason: string; message: string;
  optionId?: string; valueId?: string; variantId?: string; index?: number;
  /** Volume prices: the tier a tier issue marks, and the tier a sale price refusal was checked against. */
  tierIndex?: number; minQuantity?: number; minimum?: number;
}>;
export type SaveFeedback = Readonly<{ errors: FormErrors; issues: readonly FeedbackIssue[] }>;

const labelled = ["id", "name", "description", "sku", "salePrice", "purchasePrice", "initialStock", "currency", "photoIds", "variants"] as const;
type Labelled = (typeof labelled)[number];
const isLabelled = (field: string): field is Labelled => labelled.some((candidate) => candidate === field);

function field(issue: ValidationIssue): keyof FormErrors | null {
  if (issue.scope === "photo") return null;
  // A tier issue marks the link, not a form text.
  if ((issue.scope === "variant" || issue.scope === "newVariant") && (issue.field === "volumePrices" || issue.field === "photoId")) return null;
  if (issue.scope === "product" && issue.field === "categories") return "categories";
  if (issue.scope === "product") return issue.reason === "TOO_MANY_PHOTOS" ? "photos" : issue.field === "name" || issue.field === "description" ? issue.field : "form";
  if (issue.scope === "variant" || issue.scope === "newVariant") return issue.field === "sku" || issue.field === "salePrice" || issue.field === "purchasePrice" || issue.field === "initialStock" ? issue.field : "form";
  return "form";
}

function message(issue: ValidationIssue, language: Language, currency?: string): string {
  const t = translations.getFixedT(language, "translation");
  const generic = () => t("productErrors.invalidValue");
  if (issue.field === "categories") switch (issue.reason) {
    case "REQUIRED": return t("productCategories.nameRequired");
    case "TOO_LONG": return t("productCategories.nameTooLong", { max: issue.maxLength });
    case "TOO_MANY_CATEGORIES": return t("productCategories.productLimit", { max: issue.maximum });
    case "CATEGORY_LIMIT_REACHED": return t("productCategories.companyLimitShort", { max: issue.maximum });
    default: return generic();
  }
  const names = isLabelled(issue.field) ? { label: t(`productErrors.label.${issue.field}`), subject: t(`productErrors.subject.${issue.field}`), field: issue.field } : null;
  switch (issue.reason) {
    case "REQUIRED": return !names ? generic() : names.field === "variants" ? t("productErrors.requiredVariant") : t(["description", "currency", "photoIds"].includes(names.field) ? "productErrors.requiredFeminine" : "productErrors.requiredMasculine", { subject: names.subject });
    case "TOO_LONG": return names ? t("productErrors.tooLong", { subject: names.subject, maxLength: issue.maxLength }) : generic();
    case "INVALID_CURRENCY": return t("productErrors.invalidCurrency");
    case "INVALID_PRICE": return names ? t("productErrors.invalidPrice", { label: names.label, minimum: issue.minimum, maximum: issue.maximum }) : generic();
    case "INVALID_PRECISION": return names ? t("productErrors.invalidPrecision", { label: names.label, maxDecimals: issue.maxDecimals }) : generic();
    case "INVALID_STOCK": return t("productErrors.invalidStock");
    case "INVALID_TOTAL_STOCK": return t("productErrors.invalidTotalStock");
    case "DUPLICATE_SKU": return t("productErrors.skuInUse");
    case "DUPLICATE_COMBINATION": return t("productErrors.duplicateAttributes");
    case "DUPLICATE_VARIANT": return t("productErrors.duplicateVariant");
    case "VARIANT_NOT_FOUND": return t("productErrors.variantNotFound");
    case "ID_CONFLICT": return t("productErrors.idConflict");
    case "TOO_MANY_PHOTOS": return t("productPhotos.tooMany");
    case "PHOTO_NOT_FOUND": case "DUPLICATE_PHOTO": return t("productPhotos.unusablePhoto");
    case "INVALID_TYPE": return names ? t("productErrors.invalidType", { label: names.label }) : generic();
    case "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE": return t("volumePrices.salePriceBelowTier", { minQuantity: issue.minQuantity, amount: currency ? formatCurrency(issue.minimum, currency, language) : issue.minimum.toFixed(2) });
    default: return generic();
  }
}

function inputErrors(error: InputError, language: Language): FormErrors {
  const t = translations.getFixedT(language, "translation");
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.field.replace(/^variants\.\d+\./, "");
    errors[["name", "description", "sku", "salePrice", "purchasePrice", "initialStock"].includes(key) ? key : "form"] =
      issue.reason === "UNKNOWN_FIELD" ? t("productErrors.unknownField") : issue.reason === "INVALID_ID" ? t("productErrors.invalidId") : t("productErrors.invalidValue");
  }
  return errors;
}

function validationErrors(error: { issues: readonly [ValidationIssue, ...ValidationIssue[]] }, language: Language, currency?: string, where?: VariantStockWhere): FormErrors {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = field(issue);
    if (key) errors[key] = issue.reason === "VARIANT_HAS_STOCK" && where ? heldText(translations.getFixedT(language, "translation"), language, where, false) : message(issue, language, currency);
  }
  return errors;
}

function translate(error: CreateError | SaveProductError | InputError, language: Language, currency?: string, where?: VariantStockWhere): FormErrors {
  const t = translations.getFixedT(language, "translation");
  switch (error.code) {
    case "PRODUCT_NOT_FOUND": return { form: t("productErrors.productNotFound") };
    case "DUPLICATE_SKU": return { sku: t("productErrors.skuInUse") };
    case "PRODUCT_ID_CONFLICT": return { form: t("productErrors.idConflict") };
    case "ID_CONFLICT": return { form: t("productErrors.idConflict") };
    case "DUPLICATE_COMBINATION": return { form: t("productErrors.duplicateAttributes") };
    case "PRODUCT_CHANGED": return { changed: t("productEditor.changed") };
    case "VARIANT_HAS_ORDERS": return { form: t("productEditor.deletedBlocked") };
    case "VARIANT_HAS_STOCK": return { form: where ? heldText(t, language, where, false) : t("productEditor.hasStock") };
    case "IMAGE_NOT_FOUND": return { form: t("productErrors.imageNotFound") };
    case "PERSISTENCE_UNAVAILABLE": return { form: t("productErrors.persistenceUnavailable") };
    case "INVALID_STORED_DATA": return { form: t("productErrors.invalidStoredData") };
    case "MALFORMED_JSON": return { form: t("productErrors.malformedJson") };
    case "INVALID_INPUT": return inputErrors(error, language);
    case "VALIDATION_ERROR": return validationErrors(error, language, currency, where);
  }
}

/** `currency` writes the amounts of a sale price refusal in the shop's money format; without it they are plain numbers. */
export function createErrors(error: CreateError | InputError, language: Language = "es", currency?: string): FormErrors {
  return translate(error, language, currency);
}

export function saveErrors(error: SaveProductError | InputError, language: Language = "es", currency?: string, where?: VariantStockWhere): FormErrors {
  return translate(error, language, currency, where);
}

function issueText(issue: ValidationIssue, language: Language, currency?: string, where?: VariantStockWhere): string {
  const t = translations.getFixedT(language, "translation");
  // A chosen photo the product no longer has: the row says so and the seller reloads; choosing again would not help.
  if ((issue.scope === "variant" || issue.scope === "newVariant") && issue.field === "photoId") return t("productEditor.variantPhoto.gone");
  switch (issue.reason) {
    case "DUPLICATE_SKU": return t("productEditor.skuInUse");
    case "REQUIRED": return issue.scope === "variant" || issue.scope === "newVariant" ? (issue.field === "salePrice" ? t("productEditor.priceMissing") : message(issue, language)) : message(issue, language);
    case "INVALID_STOCK": return t("productEditor.stockInvalid");
    case "DUPLICATE_COMBINATION": case "DUPLICATE_VARIANT": return t("productEditor.combinationRepeated");
    case "VARIANT_HAS_ORDERS": return t("productEditor.hasOrders");
    case "VARIANT_HAS_STOCK": return where ? heldText(t, language, where, false) : t("productEditor.hasStock");
    // The table cell says more than the form field: the recovery is in the variant's detail.
    case "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE": return t("volumePrices.tableMark", { minQuantity: issue.minQuantity, amount: currency ? formatCurrency(issue.minimum, currency, language) : issue.minimum.toFixed(2) });
    case "INVALID_PRICE": return (issue.scope === "variant" || issue.scope === "newVariant") && issue.field === "salePrice" ? t("productEditor.priceInvalid") : message(issue, language);
    case "INVALID_PRECISION": case "TOO_LONG": return message(issue, language);
    case "TOO_MANY_VARIANTS": return t("productEditor.tooManyVariants", { count: issue.maximum });
    case "TOO_MANY_PHOTOS": case "PHOTO_NOT_FOUND": case "DUPLICATE_PHOTO": return message(issue, language);
    case "OPTION_WITHOUT_VALUES": return t("productEditor.noValues");
    case "DUPLICATE_VALUE": return t("productEditor.valueInvalid");
    default: return issue.scope === "option" ? t("productEditor.optionInvalid") : issue.scope === "value" ? t("productEditor.valueInvalid") : issue.scope === "product" ? message(issue, language) : t("productEditor.rowInvalid");
  }
}

/** The editor's per-option, per-value and per-row messages of a rejected save; empty for every other failure. */
export function feedbackIssues(error: CreateError | SaveProductError | InputError, language: Language = "es", currency?: string, where?: VariantStockWhere): readonly FeedbackIssue[] {
  if (error.code !== "VALIDATION_ERROR") return [];
  return error.issues.map((issue): FeedbackIssue => ({
    scope: issue.scope, field: issue.field, reason: issue.reason, message: issueText(issue, language, currency, where),
    ...(issue.scope === "option" && issue.optionId ? { optionId: issue.optionId } : {}),
    ...(issue.scope === "value" && issue.valueId ? { valueId: issue.valueId } : {}),
    ...(issue.scope === "variant" ? { variantId: issue.variantId } : {}),
    ...(issue.scope === "newVariant" || issue.scope === "photo" ? { index: issue.index } : {}),
    ...((issue.scope === "variant" || issue.scope === "newVariant") && issue.tierIndex !== undefined ? { tierIndex: issue.tierIndex } : {}),
    ...(issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE" ? { minQuantity: issue.minQuantity, minimum: issue.minimum } : {}),
  }));
}

export const createFeedback = (error: CreateError | InputError, language: Language = "es", currency?: string): SaveFeedback => ({ errors: createErrors(error, language, currency), issues: feedbackIssues(error, language, currency) });
/** `where` names the warehouses that still hold the units of a variant the save would delete. */
export const saveFeedback = (error: SaveProductError | InputError, language: Language = "es", currency?: string, where?: VariantStockWhere): SaveFeedback =>
  ({ errors: saveErrors(error, language, currency, where), issues: feedbackIssues(error, language, currency, where) });
