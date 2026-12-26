import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { LinkRefusal, PhotoLinkPorts, RecordWrite, WriteFailure, WriteTransaction } from "@core/src/features/assistants/application/product-write-ports";
import type { WriteAuditEntry } from "@core/src/features/assistants/domain/write-audit";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";
import { resolvePhotoEntries, type KnownPhoto, type PhotoEntryProblem } from "@core/src/features/assistants/domain/photo-entries";
import { originalPhotoUrl } from "@core/src/shared/images/application/photo-address";
import { diffProductWrite, type AuditableProduct } from "@core/src/features/assistants/domain/write-diff-product";

export const editProductToolName = "editar_producto";

/** What the agent sent, as plain data. `price` is the raw text or number: the products feature parses it. */
export type EditProductInput = Readonly<{
  productId: string;
  name?: string;
  /** `null` clears it. */
  description?: string | null;
  price?: string | number;
  categories?: readonly string[];
  inCatalog?: boolean;
  /** `append`: `agregar_fotos`; `replace`: `fotos`. Each entry is the identifier of a photo of the product or a link. */
  photos?: Readonly<{ mode: "append" | "replace"; entries: readonly string[] }>;
}>;

/** The request the products operation receives: names and raw price, photo entries already resolved to stored images. */
export type EditProductRequest = Readonly<{
  productId: string;
  /** The product's current name and currency, for the texts of its issues. */
  productName: string;
  currency: string;
  name?: string;
  description?: string | null;
  price?: string | number;
  categoryNames?: readonly string[];
  hidden?: boolean;
  photos?: Readonly<{ mode: "append" | "replace"; entries: readonly Readonly<{ kind: "existing" | "new"; imageId: string }>[] }>;
}>;
export type EditProductPrecheckRequest = Omit<EditProductRequest, "photos">;

export type EditedProduct = Readonly<{ before: AuditableProduct; after: AuditableProduct; hidLastOffered: boolean }>;
export type StorefrontForWrite = Readonly<{ kind: "published"; customerBase: string }> | Readonly<{ kind: "not_published" }>;

export type EditProductForRead = Readonly<{ name: string; currency: string; photos: readonly KnownPhoto[] }>;
type ProductNotFound = Readonly<{ code: "PRODUCT_NOT_FOUND"; message: string }>;
type ProductIssues = Readonly<{ code: "INVALID_INPUT"; message: string; issues: readonly WriteIssue[] }>;

/** Every problem of a refused edit, together: product rules, and links that cannot be used with their position in the list sent. */
export type EditInvalidInput = ProductIssues & Readonly<{ photoProblems: readonly PhotoEntryProblem[] }>;
export type EditProductError = ProductNotFound | EditInvalidInput | WriteFailure;

export type WriteLog = Readonly<{
  info: (event: string, fields: Readonly<Record<string, unknown>>) => void;
  error: (event: string, fields: Readonly<Record<string, unknown>>) => void;
}>;

export type EditProductDependencies = PhotoLinkPorts & Readonly<{
  transaction: WriteTransaction;
  recordWrite: RecordWrite;
  /** A snapshot read: the product's name and photos (identifier, address, link it was imported from), or `null` when it is not the store's. */
  readForEdit: (productId: string) => Promise<Result<EditProductForRead | null, WriteFailure>>;
  /** Product rules that need no write and no photo. */
  precheckEdit: (request: EditProductPrecheckRequest) => Promise<Result<readonly WriteIssue[], ProductNotFound | WriteFailure>>;
  /** The product's own edit; runs inside the caller's transaction. */
  editProduct: (request: EditProductRequest, userId: AssistantAccess["userId"]) => Promise<Result<EditedProduct, ProductNotFound | ProductIssues | (WriteFailure & Readonly<{ errorCode?: string }>)>>;
  readStorefront: () => Promise<Result<StorefrontForWrite, WriteFailure>>;
  clock: () => Date;
  newId: () => string;
  importDeadlineMs: number;
  log: WriteLog;
}>;

export type PhotoView = Readonly<{ imageId: string; url: string | null }>;
/** What the answer is built from. */
export type EditAnswerSource = Readonly<{
  changed: boolean;
  productId: string;
  before: AuditableProduct;
  after: AuditableProduct;
  /** General photos in order before and after, with their address when it could be built. */
  photosBefore: readonly PhotoView[];
  photosAfter: readonly PhotoView[];
  hidLastOffered: boolean;
  /** `null` when the read failed: no last-visible notice and no customer link. */
  storefront: StorefrontForWrite | null;
}>;

const message = "The product could not be edited";
const unwrapProduct = (issues: readonly WriteIssue[], name: string): WriteIssue[] =>
  issues.map((issue) => (issue.reason === "PHOTO_NOT_FOUND" ? { ...issue, product: name } : issue));

/** The position of a refused link in the list the agent sent. */
function refusalProblems(links: readonly Readonly<{ link: PhotoLink; position: number }>[], reasons: ReadonlyMap<string, LinkRefusal>): PhotoEntryProblem[] {
  return links.flatMap(({ link, position }) => {
    const reason = reasons.get(link);
    return reason === undefined ? [] : [{ position, link, reason }];
  });
}

/**
 * Edits one product for an assistant. Reads the product, resolves the photo entries, runs the product's rules and the link downloads together,
 * and only then opens the one transaction that edits the product and records the audit. A call is applied whole or not at all.
 */
export async function editProductByAssistant(input: EditProductInput, access: AssistantAccess, deps: EditProductDependencies): Promise<Result<EditAnswerSource, EditProductError>> {
  const startedAt = deps.clock();
  const tool = editProductToolName;
  const context = { companyId: access.companyId, connectionId: access.connectionId, tool };
  const rejected = (error: EditProductError, orphanedImages: number, refusedLinks = 0) => {
    const issues = error.code === "INVALID_INPUT" ? error.issues : [];
    deps.log.info("assistant_product_write_rejected", {
      ...context, errorCode: error.code, reasons: [...new Set(issues.map((issue) => issue.reason))],
      issueCount: issues.length + (error.code === "INVALID_INPUT" ? error.photoProblems.length : 0), refusedLinks, orphanedImages,
    });
    return err(error);
  };

  // The one error event of a failed edit written by this use case; the transaction and the audit insert log their own failures once.
  const failed = (stage: "import" | "transaction", errorCode: string, orphanedImages: number) => {
    deps.log.error("assistant_product_write_failed", { ...context, stage, errorCode, orphanedImages, durationMs: deps.clock().getTime() - startedAt.getTime() });
  };

  const read = await deps.readForEdit(input.productId);
  if (!read.success) { failed("transaction", read.error.code, 0); return err(read.error); }
  if (read.data === null) return rejected({ code: "PRODUCT_NOT_FOUND", message: "Product does not exist" }, 0);
  const current = read.data;

  const resolved = input.photos === undefined ? undefined : resolvePhotoEntries(input.photos.entries.map(originalPhotoUrl), current.photos);
  const newLinks = resolved?.newLinks ?? [];
  const precheckRequest: EditProductPrecheckRequest = {
    productId: input.productId, productName: current.name, currency: current.currency,
    ...input.name === undefined ? {} : { name: input.name },
    ...input.description === undefined ? {} : { description: input.description },
    ...input.price === undefined ? {} : { price: input.price },
    ...input.categories === undefined ? {} : { categoryNames: input.categories },
    ...input.inCatalog === undefined ? {} : { hidden: !input.inCatalog },
  };
  const [prechecked, outcomes] = await Promise.all([
    deps.precheckEdit(precheckRequest),
    newLinks.length === 0 ? Promise.resolve([]) : deps.importLinks(newLinks.map(({ link }) => link), new Date(startedAt.getTime() + deps.importDeadlineMs)),
  ]);
  const imported = outcomes.flatMap((outcome) => (outcome.kind === "imported" ? [outcome] : []));
  if (!prechecked.success) {
    if (prechecked.error.code === "PRODUCT_NOT_FOUND") return rejected(prechecked.error, imported.length);
    failed("transaction", prechecked.error.code, imported.length);
    return err(prechecked.error);
  }

  const failedImport = outcomes.find((outcome) => outcome.kind === "failed");
  if (failedImport?.kind === "failed") {
    failed("import", failedImport.error.code, imported.length);
    return err(failedImport.error);
  }
  const refusals = new Map<string, LinkRefusal>(outcomes.flatMap((outcome) => (outcome.kind === "refused" ? [[outcome.link, outcome.reason] as const] : [])));
  const photoProblems = [...resolved?.problems ?? [], ...refusalProblems(newLinks, refusals)].sort((a, b) => a.position - b.position);
  const issues = [...unwrapProduct(resolved?.issues ?? [], current.name), ...prechecked.data];
  if (issues.length > 0 || photoProblems.length > 0) {
    return rejected({ code: "INVALID_INPUT", message, issues, photoProblems }, imported.length, refusals.size);
  }

  const imageOf = new Map(imported.map((outcome) => [outcome.link as string, outcome.image] as const));
  const photos = resolved === undefined || input.photos === undefined ? undefined : {
    mode: input.photos.mode,
    entries: resolved.entries.map((entry) => (entry.kind === "existing"
      ? { kind: "existing" as const, imageId: entry.imageId }
      : { kind: "new" as const, imageId: imageOf.get(entry.link)?.imageId ?? "" })),
  };
  const request: EditProductRequest = { ...precheckRequest, ...photos === undefined ? {} : { photos } };
  const photoSources = imported.map((outcome) => ({ imageId: outcome.image.imageId, link: outcome.link as string }));

  let editFailureCause: string | null = null;
  const applied = await deps.transaction(access.companyId as CompanyId, async (): Promise<Result<Readonly<{ edited: EditedProduct; auditId: string | null; changedFields: readonly string[] }>, ProductNotFound | ProductIssues | WriteFailure>> => {
    const edited = await deps.editProduct(request, access.userId);
    if (!edited.success) {
      if (edited.error.code !== "PRODUCT_NOT_FOUND" && edited.error.code !== "INVALID_INPUT") {
        editFailureCause = "errorCode" in edited.error && edited.error.errorCode ? edited.error.errorCode : edited.error.code;
        return err({ code: edited.error.code, message: edited.error.message });
      }
      return edited;
    }
    const changes = diffProductWrite(edited.data.before, edited.data.after);
    if (changes.length === 0) return ok({ edited: edited.data, auditId: null, changedFields: [] });
    const entry: WriteAuditEntry = {
      id: deps.newId(), operation: "edit_product",
      connection: { id: access.connectionId, oauthClientId: access.oauthClientId, agentName: access.agentName, returnTarget: access.returnTarget, authorizedByUserId: access.authorizedByUserId },
      productId: input.productId, variant: null, changes, photoSources, at: deps.clock(),
    };
    const recorded = await deps.recordWrite(entry);
    if (!recorded.success) return recorded;
    return ok({ edited: edited.data, auditId: entry.id, changedFields: changes.map((change) => change.field) });
  }, { connectionId: access.connectionId, tool });
  if (!applied.success) {
    const { error } = applied;
    if (error.code === "PRODUCT_NOT_FOUND") return rejected(error, imported.length);
    if (error.code === "INVALID_INPUT") return rejected({ code: "INVALID_INPUT", message: error.message, issues: unwrapProduct(error.issues, current.name), photoProblems: [] }, imported.length);
    if (editFailureCause !== null) failed("transaction", editFailureCause, imported.length);
    return err(error);
  }

  const { edited, auditId, changedFields } = applied.data;
  const durationMs = deps.clock().getTime() - startedAt.getTime();
  if (auditId === null) deps.log.info("assistant_product_write_unchanged", { ...context, productId: input.productId, variantId: null });
  else {
    const kept = new Set(edited.after.photoIds);
    deps.log.info("assistant_product_written", {
      ...context, productId: input.productId, variantId: null, auditId, changedFields, replayed: false, durationMs,
      photosAdded: edited.after.photoIds.filter((id) => !edited.before.photoIds.includes(id)).length, photosRemoved: edited.before.photoIds.filter((id) => !kept.has(id)).length,
    });
  }

  const urls = new Map<string, string | null>([...current.photos.map((photo) => [photo.imageId, photo.url] as const), ...imported.map((outcome) => [outcome.image.imageId, outcome.image.url] as const)]);
  const viewOf = (ids: readonly string[]): PhotoView[] => ids.map((imageId) => ({ imageId, url: urls.get(imageId) ?? null }));
  const storefront = await readStorefrontOrNull(deps);
  return ok({
    changed: auditId !== null, productId: input.productId, before: edited.before, after: edited.after,
    photosBefore: viewOf(edited.before.photoIds), photosAfter: viewOf(edited.after.photoIds), hidLastOffered: edited.hidLastOffered, storefront,
  });
}

/** A failed or thrown storefront read only costs the last-visible notice and the customer link: the write is already applied. */
async function readStorefrontOrNull(deps: EditProductDependencies): Promise<StorefrontForWrite | null> {
  try {
    const read = await deps.readStorefront();
    return read.success ? read.data : null;
  } catch {
    return null;
  }
}
