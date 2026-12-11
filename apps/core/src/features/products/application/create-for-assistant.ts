import { err, ok } from "@shared/functional";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import { cleanCategoryName, normalizeCategoryName, categoryLimits } from "@core/src/features/products/domain/category";
import { productNameKey } from "@core/src/features/products/domain/product-name-key";
import { parsePriceAmount } from "@core/src/features/products/domain/price-amount";
import { validateCreate, type RawVariant } from "@core/src/features/products/domain/rules";
import type { RawOption } from "@core/src/features/products/domain/product-structure";
import type { ValidationIssue } from "@core/src/features/products/domain/errors";
import type { ImageId, Product, ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { CreateError, CreateInput } from "@core/src/features/products/application/create";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { toAssistantWriteIssues, type AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";
import { normalizeSku } from "@core/src/features/products/application/find-for-assistant";

/** What an assistant sends to create a product, as plain data. Prices are the raw text or number, parsed here with the products rules. */
export type AssistantCreateRequest = Readonly<{
  name: string;
  description: string | null;
  hidden: boolean;
  currency: Currency;
  categoryNames: readonly string[];
  options: readonly Readonly<{ name: string; values: readonly string[] }>[];
  variants: readonly Readonly<{ values: readonly string[]; price: string | number; stock: number; sku?: string | null; purchasePrice?: string | number | null }>[];
}>;
export type AssistantCreateInput = AssistantCreateRequest & Readonly<{ photoIds: readonly ImageId[] }>;
export type StoreCategory = Readonly<{ id: string; name: string; normalizedName: string }>;
export type AssistantCreated = Readonly<{ product: Product; categories: readonly string[] }>;
export type AssistantInvalid = Readonly<{ code: "ASSISTANT_INVALID"; message: string; issues: readonly [AssistantWriteIssue, ...AssistantWriteIssue[]] }>;
export type AssistantCreateError = AssistantInvalid | ProductReadError | Extract<CreateError, { code: "PRODUCT_ID_CONFLICT" | "ID_CONFLICT" }>;

export type AssistantCreateDependencies = Readonly<{
  /** Every category of the store (at most the company limit). */
  listCategories: () => Promise<Result<readonly StoreCategory[], ProductReadError>>;
  findSkuOwners: (normalizedSkus: readonly string[]) => Promise<Result<ReadonlyMap<string, VariantId>, ProductReadError>>;
  /** The form's create use case, bound by the entry to the caller's transaction. */
  createProduct: (input: CreateInput) => Promise<Result<ProductId, CreateError>>;
  readProduct: (id: ProductId) => Promise<Result<Product | null, ProductReadError>>;
  newId: () => string;
}>;

/** Case, accents and repeated spaces do not tell two spellings apart. */
const matchKey = (text: string) => productNameKey(cleanCategoryName(text));

type Plan = Readonly<{ issues: readonly AssistantWriteIssue[]; options: readonly RawOption[]; variants: readonly RawVariant[]; skippedVariants: ReadonlySet<number> }>;

/** The assistant's names become the ids the form's rules need; whatever cannot be mapped is an issue naming where it is. Pure. */
export function planAssistantCreate(request: AssistantCreateRequest, newId: () => string): Plan {
  const issues: AssistantWriteIssue[] = [];
  const options: RawOption[] = request.options.map((option) => ({ id: newId(), name: option.name, values: option.values.map((name) => ({ id: newId(), name })) }));
  const skipped = new Set<number>();
  const used = options.map(() => new Set<string>());
  const variants = request.variants.map((variant, index): RawVariant => {
    const at = { variantIndex: index, variantValues: variant.values };
    const sale = parsePriceAmount(variant.price);
    if (!sale.success) { issues.push({ reason: sale.error.reason, field: "salePrice", ...at }); skipped.add(index); }
    const purchase = variant.purchasePrice === undefined || variant.purchasePrice === null ? null : parsePriceAmount(variant.purchasePrice);
    if (purchase && !purchase.success) { issues.push({ reason: purchase.error.reason, field: "purchasePrice", ...at }); skipped.add(index); }
    const ids: string[] = [];
    if (variant.values.length !== options.length) { issues.push({ reason: "INVALID_COMBINATION", field: "values", ...at }); skipped.add(index); }
    else variant.values.forEach((name, position) => {
      const found = options[position]!.values.findIndex((value) => matchKey(value.name) === matchKey(name));
      if (found < 0) { issues.push({ reason: "VALUE_NOT_FOUND", field: "values", ...at, optionName: options[position]!.name, valueName: name }); skipped.add(index); return; }
      used[position]!.add(options[position]!.values[found]!.id);
      ids.push(options[position]!.values[found]!.id);
    });
    return { values: ids, salePrice: sale.success ? sale.data / 100 : 1, initialStock: variant.stock,
      ...(variant.sku === undefined ? {} : { sku: variant.sku }), ...(purchase?.success ? { purchasePrice: purchase.data / 100 } : {}) };
  });
  if (skipped.size === 0) options.forEach((option, position) => option.values.forEach((value) => {
    const repeated = option.values.findIndex((other) => matchKey(other.name) === matchKey(value.name)) !== option.values.indexOf(value);
    if (!repeated && !used[position]!.has(value.id)) issues.push({ reason: "UNUSED_OPTION_VALUE", field: "options", optionName: option.name, valueName: value.name });
  }));
  return { issues, options, variants, skippedVariants: skipped };
}

function toIssues(issues: readonly ValidationIssue[], request: AssistantCreateRequest): readonly AssistantWriteIssue[] {
  return toAssistantWriteIssues(issues, { options: request.options, variants: request.variants });
}

/** The store's categories each name resolves to, in the order sent without repeats, and the names that match none. */
function resolveCategories(names: readonly string[], store: readonly StoreCategory[]): Readonly<{ found: readonly StoreCategory[]; issues: readonly AssistantWriteIssue[] }> {
  const found: StoreCategory[] = [];
  const issues: AssistantWriteIssue[] = [];
  for (const name of names) {
    const match = store.find((category) => category.normalizedName === normalizeCategoryName(name));
    if (!match) issues.push({ reason: "UNKNOWN_CATEGORY", field: "categories", categoryName: name, storeCategories: store.map((category) => category.name) });
    else if (!found.includes(match)) found.push(match);
  }
  if (found.length > categoryLimits.perProduct) issues.push({ reason: "TOO_MANY_CATEGORIES", field: "categories", limit: categoryLimits.perProduct });
  return { found, issues };
}

const invalid = (issues: readonly AssistantWriteIssue[]): Result<never, AssistantInvalid> =>
  err({ code: "ASSISTANT_INVALID", message: "Invalid product", issues: issues as AssistantInvalid["issues"] });

/** Every problem that needs no write, together: shape and limits, prices, combinations, unused values, unknown categories and SKUs already used. */
export async function precheckCreateForAssistant(request: AssistantCreateRequest, deps: Pick<AssistantCreateDependencies, "listCategories" | "findSkuOwners" | "newId">): Promise<Result<readonly AssistantWriteIssue[], ProductReadError>> {
  const plan = planAssistantCreate(request, deps.newId);
  const store = await deps.listCategories();
  if (!store.success) return store;
  const categories = resolveCategories(request.categoryNames, store.data);
  const validated = validateCreate({ name: request.name, description: request.description, currency: request.currency, options: plan.options, variants: plan.variants });
  const ruleIssues = toIssues(validated.issues.filter((issue) => !(issue.scope === "newVariant" && plan.skippedVariants.has(issue.index))), request);
  const skus = request.variants.flatMap((variant, index) => typeof variant.sku === "string" && variant.sku.trim() ? [{ index, sku: normalizeSku(variant.sku) }] : []);
  const owners = skus.length ? await deps.findSkuOwners([...new Set(skus.map(({ sku }) => sku))]) : ok(new Map<string, VariantId>());
  if (!owners.success) return owners;
  const taken = skus.filter(({ sku }) => owners.data.has(sku)).map(({ index }): AssistantWriteIssue => ({ reason: "DUPLICATE_SKU", field: "sku", variantIndex: index, variantValues: request.variants[index]!.values }));
  return ok([...plan.issues, ...ruleIssues, ...categories.issues, ...taken]);
}

/** Creates the product inside the caller's transaction with the form's own use case; any rule it refuses is returned as issues. */
export async function createForAssistant(input: AssistantCreateInput, deps: AssistantCreateDependencies): Promise<Result<AssistantCreated, AssistantCreateError>> {
  const plan = planAssistantCreate(input, deps.newId);
  const store = await deps.listCategories();
  if (!store.success) return store;
  const categories = resolveCategories(input.categoryNames, store.data);
  if (plan.issues.length || categories.issues.length) return invalid([...plan.issues, ...categories.issues]);
  const created = await deps.createProduct({
    name: input.name, description: input.description, photoIds: input.photoIds, hidden: input.hidden, currency: input.currency,
    categories: categories.found.map((category) => ({ kind: "existing", id: category.id as never })),
    options: plan.options, variants: plan.variants as CreateInput["variants"],
  });
  if (!created.success) {
    const { error } = created;
    if (error.code === "VALIDATION_ERROR") return invalid(toIssues(error.issues, input));
    if (error.code === "DUPLICATE_SKU") return invalid([{ reason: "DUPLICATE_SKU", field: "sku" }]);
    if (error.code === "DUPLICATE_COMBINATION") return invalid([{ reason: "DUPLICATE_COMBINATION", field: "values" }]);
    return err(error);
  }
  const product = await deps.readProduct(created.data);
  if (!product.success) return product;
  if (!product.data) return err({ code: "INVALID_STORED_DATA", message: "Created product could not be read" });
  return ok({ product: product.data, categories: categories.found.map((category) => category.name) });
}
