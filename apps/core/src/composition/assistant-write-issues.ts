import type { Display } from "@core/src/features/assistants/domain/order-projection";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";
import type { AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";

/**
 * Maps products' plain `AssistantWriteIssue` onto the assistants' `WriteIssue`, the data the Spanish lines need. It binds the two features (composition), holds
 * no rule of any one tool and is shared by the three write capabilities.
 */
export type WriteIssueContext = Readonly<{
  /** The store currency code, to word amounts. */
  currency: string;
  display: Display;
  /** The combination of the variant at this position of what the agent sent, as it wrote it (`"M / Azul"`); `null` for a product without options or an unknown variant. */
  variantLabelOf: (variantIndex: number | undefined) => string | null;
  /** The price text the agent sent for the field of this issue, when the issue belongs to a variant it sent. */
  rawAmountOf: (issue: AssistantWriteIssue) => string | undefined;
  /** The SKU the agent sent for the variant of this issue. */
  skuOf?: (issue: AssistantWriteIssue) => string | undefined;
  /** How many variants the agent sent, for the «Serían N variantes» line. */
  variantCount?: number;
  /** Input names that replace the defaults of `spanishFieldNames` for this tool (the variant tool calls its SKU input `nuevo_sku`). */
  fieldNames?: Readonly<Record<string, string>>;
}>;

/** The input names the agent knows for the fields of the products rules, in Spanish. */
export const spanishFieldNames: Readonly<Record<string, string>> = {
  name: "nombre", description: "descripcion", photoIds: "fotos", options: "opciones", variants: "variantes", categories: "categorias", values: "valores",
  salePrice: "precio", purchasePrice: "precio_compra", sku: "sku", initialStock: "stock", stock: "stock", volumePrices: "precios por volumen", currency: "moneda",
};

const maxPriceUnits = 999_999_999.99;

/** The currency's symbol as the store writes it («S/»), taken from the display so the two never disagree. */
const symbolOf = (context: WriteIssueContext) => context.display.money({ amount: 0, currency: context.currency }).replace(/[\d.,\s]+$/, "").trim();

function fieldOf(issue: AssistantWriteIssue, context: WriteIssueContext): string {
  const fieldName = (field: string) => context.fieldNames?.[field] ?? spanishFieldNames[field] ?? field;
  if (issue.valueName !== undefined && issue.optionName !== undefined) return `valor ${issue.valueName} de ${issue.optionName}`;
  if (issue.optionName !== undefined) return `nombre de la opción ${issue.optionName}`;
  return fieldName(issue.field);
}

/** One `WriteIssue` for each issue, in the same order. Anything without a line of its own becomes `OTHER`, naming its field so the agent can still correct it. */
export function toWriteIssues(issues: readonly AssistantWriteIssue[], context: WriteIssueContext): WriteIssue[] {
  const { display, currency } = context;
  const money = (units: number) => display.money({ amount: units, currency });
  const symbol = symbolOf(context);
  return issues.map((issue): WriteIssue => {
    const variant = context.variantLabelOf(issue.variantIndex);
    const other = (): WriteIssue => ({ reason: "OTHER", field: fieldOf(issue, context), variant });
    const raw = context.rawAmountOf(issue);
    const amount = raw === undefined ? undefined : `${symbol} ${raw}`.trim();
    switch (issue.reason) {
      case "REQUIRED": return { reason: "REQUIRED", field: fieldOf(issue, context) };
      case "TOO_LONG": return issue.limit === undefined ? other() : { reason: "TOO_LONG", field: fieldOf(issue, context), limit: issue.limit };
      case "INVALID_PRICE": {
        const minimum = issue.amountCents === undefined ? (issue.field === "purchasePrice" ? 0 : 0.01) : issue.amountCents / 100;
        return { reason: "INVALID_PRICE", variant, amount: amount ?? money(minimum), minimum: money(minimum), maximum: money(issue.limit ?? maxPriceUnits) };
      }
      case "INVALID_PRECISION": return { reason: "INVALID_PRECISION", variant, amount: amount ?? "", maxDecimals: issue.limit ?? 2 };
      case "INVALID_STOCK":
      case "INVALID_TOTAL_STOCK": return { reason: "INVALID_STOCK", variant };
      case "DUPLICATE_SKU": {
        const sku = context.skuOf?.(issue);
        return sku === undefined ? other() : { reason: "DUPLICATE_SKU", sku };
      }
      case "DUPLICATE_VARIANT":
      case "DUPLICATE_COMBINATION": return variant === null ? other() : { reason: "DUPLICATE_COMBINATION", variant };
      case "INVALID_COMBINATION":
      case "VALUE_NOT_FOUND": return { reason: "INVALID_COMBINATION", variant };
      case "TOO_MANY_VARIANTS":
        return issue.limit === undefined || context.variantCount === undefined ? other() : { reason: "TOO_MANY_VARIANTS", count: context.variantCount, limit: issue.limit };
      case "TOO_MANY_OPTIONS": return issue.limit === undefined ? other() : { reason: "TOO_MANY_OPTIONS", limit: issue.limit };
      case "TOO_MANY_VALUES":
        return issue.limit === undefined || issue.optionName === undefined ? other() : { reason: "TOO_MANY_VALUES", option: issue.optionName, limit: issue.limit };
      case "DUPLICATE_OPTION": return issue.optionName === undefined ? other() : { reason: "DUPLICATE_OPTION", option: issue.optionName };
      case "DUPLICATE_VALUE":
        return issue.optionName === undefined || issue.valueName === undefined ? other() : { reason: "DUPLICATE_VALUE", option: issue.optionName, value: issue.valueName };
      case "OPTION_WITHOUT_VALUES": return issue.optionName === undefined ? other() : { reason: "OPTION_WITHOUT_VALUES", option: issue.optionName };
      case "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE":
        return issue.amountCents === undefined ? other() : { reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", variant, salePrice: amount ?? "", volumePrice: money(issue.amountCents / 100) };
      case "TOO_MANY_PHOTOS": return issue.limit === undefined ? other() : { reason: "TOO_MANY_PHOTOS", limit: issue.limit, value: null };
      case "DUPLICATE_PHOTO": return { reason: "DUPLICATE_PHOTO" };
      case "TOO_MANY_CATEGORIES": return issue.limit === undefined ? other() : { reason: "TOO_MANY_CATEGORIES", limit: issue.limit };
      case "UNKNOWN_CATEGORY":
        return issue.categoryName === undefined ? other() : { reason: "UNKNOWN_CATEGORY", category: issue.categoryName, storeCategories: issue.storeCategories ?? [] };
      case "UNUSED_OPTION_VALUE":
        return issue.optionName === undefined || issue.valueName === undefined ? other() : { reason: "UNUSED_OPTION_VALUE", option: issue.optionName, value: issue.valueName };
      default: return other();
    }
  });
}
