import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { InvalidWriteInput, RecordWrite, WriteFailure, WriteTransaction } from "@core/src/features/assistants/application/product-write-ports";
import type { AuditWarehouse } from "@core/src/features/assistants/domain/write-audit";
import { diffVariantWrite, type AuditableVariant } from "@core/src/features/assistants/domain/write-diff-variant";

/** The tool name the write log and the audit use. */
export const editVariantTool = "editar_variante";

export type VariantReference =
  | Readonly<{ kind: "combination"; productId: string; /** As the agent sent it; `null` for a product without options. */ combination: string | null }>
  | Readonly<{ kind: "sku"; sku: string }>;
/** What the agent asked to change: prices as sent (text or number, parsed by the products feature), `null` clears the purchase price or the SKU, `stock` is the new total. */
export type VariantChangeRequest = Readonly<{ price?: string | number; purchasePrice?: string | number | null; newSku?: string | null; stock?: number; active?: boolean }>;
/** `warehouse`: the name of the warehouse the new stock count is of, as the agent sent it. */
export type EditVariantRequest = Readonly<{ ref: VariantReference; changes: VariantChangeRequest; warehouse?: string }>;

export type EditedProduct = Readonly<{
  id: string; name: string; currency: string; hidden: boolean; hasOptions: boolean;
  /** Active variants of the product after the call. */
  activeVariantCount: number;
}>;
/** The variant as it was under the product lock and as it ended. */
export type VariantEdited = Readonly<{
  product: EditedProduct; before: AuditableVariant; after: AuditableVariant;
  /** The warehouse the new count was written in, in a store that uses warehouses. */
  warehouse?: AuditWarehouse;
  /** The variant's units in all warehouses, set when `after.stock` is one warehouse's and the answer needs the total. */
  unitsInAllWarehouses?: number;
}>;

export type EditVariantFailure =
  | InvalidWriteInput
  | WriteFailure
  | Readonly<{ code: "PRODUCT_NOT_FOUND" | "VARIANT_NOT_FOUND" | "VARIANT_AMBIGUOUS" | "PRODUCT_WITHOUT_OPTIONS"; message: string }>;

/** What the answer needs of the catalog; `customerLink` follows the rule of Ver producto (published catalog, offered product, store currency). */
export type VariantStorefront = Readonly<{ published: boolean; customerLink: (productId: string, currency: string) => string | null }>;

export type EditVariantDependencies = Readonly<{
  transaction: WriteTransaction;
  recordWrite: RecordWrite;
  /** Finds the variant under the product lock, applies the changes with the product rules and answers it before and after; joins the active transaction. */
  editVariant: (request: EditVariantRequest) => Promise<Result<VariantEdited, EditVariantFailure>>;
  readStorefront: () => Promise<Result<VariantStorefront, Readonly<{ code: string; message: string }>>>;
  clock: () => Date;
  newId: () => string;
}>;

export type EditVariantAnswerSource = Readonly<{
  product: Readonly<{ id: string; name: string; hasOptions: boolean }>;
  before: AuditableVariant;
  after: AuditableVariant;
  /** `false` when the call changed nothing: no audit row was written. */
  changed: boolean;
  customerLink: string | null;
  /** Set when the call deactivated the product's last active variant: where buyers stopped seeing it. */
  lastActiveVariantGone: "sale_and_catalog" | "sale" | null;
  unitsInAllWarehouses?: number;
}>;

export type EditVariantError = EditVariantFailure | Readonly<{ code: "APPLIED_WITHOUT_ANSWER"; message: string }>;

type Applied = Readonly<{ edited: VariantEdited; changed: boolean }>;

const answerLost: EditVariantError = { code: "APPLIED_WITHOUT_ANSWER", message: "The variant was changed but the answer could not be built" };

async function readStorefront(deps: EditVariantDependencies): Promise<VariantStorefront | null> {
  try {
    const read = await deps.readStorefront();
    return read.success ? read.data : null;
  } catch {
    return null;
  }
}

/**
 * Edits one variant for an assistant: the products feature applies the changes under the product lock and answers the variant before and after; when they differ,
 * the audit row is written in the same transaction, and when they do not, nothing is recorded. Only a deactivation needs the catalog after the commit (to word where
 * the product stopped being offered); a failure from there on is `APPLIED_WITHOUT_ANSWER`, never a refusal.
 */
export async function editVariantByAssistant(
  request: EditVariantRequest, access: AssistantAccess, deps: EditVariantDependencies,
): Promise<Result<EditVariantAnswerSource, EditVariantError>> {
  const applied = await deps.transaction(access.companyId, async (): Promise<Result<Applied, EditVariantFailure>> => {
    const edited = await deps.editVariant(request);
    if (!edited.success) return edited;
    const { product, before, after } = edited.data;
    const changes = diffVariantWrite(before, after, edited.data.warehouse);
    if (changes.length === 0) return ok({ edited: edited.data, changed: false });
    const recorded = await deps.recordWrite({
      id: deps.newId(), operation: "edit_variant",
      connection: { id: access.connectionId, oauthClientId: access.oauthClientId, agentName: access.agentName, returnTarget: access.returnTarget, authorizedByUserId: access.authorizedByUserId },
      productId: product.id, variant: { id: before.id, label: before.label, sku: before.sku }, changes, photoSources: [], at: deps.clock(),
    });
    return recorded.success ? ok({ edited: edited.data, changed: true }) : recorded;
  }, { connectionId: access.connectionId, tool: editVariantTool });
  if (!applied.success) return applied;

  const { edited, changed } = applied.data;
  const { product, before, after } = edited;
  const units = edited.unitsInAllWarehouses === undefined ? {} : { unitsInAllWarehouses: edited.unitsInAllWarehouses };
  const source = { product: { id: product.id, name: product.name, hasOptions: product.hasOptions }, before, after, changed, ...units };
  if (!changed) return ok({ ...source, customerLink: null, lastActiveVariantGone: null });

  const lastGone = before.active && !after.active && product.activeVariantCount === 0;
  const storefront = await readStorefront(deps);
  if (storefront === null && lastGone) return err(answerLost);
  const offered = !product.hidden && product.activeVariantCount > 0;
  return ok({
    ...source,
    customerLink: storefront !== null && offered ? storefront.customerLink(product.id, product.currency) : null,
    lastActiveVariantGone: !lastGone || storefront === null ? null : storefront.published && !product.hidden ? "sale_and_catalog" : "sale",
  });
}
