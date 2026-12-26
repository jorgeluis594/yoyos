import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type {
  ImageRef, LinkRefusal, LockCreate, PhotoLinkPorts, RecordWrite, WriteFailure, WriteTransaction,
} from "@core/src/features/assistants/application/product-write-ports";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import { parsePhotoLink, type PhotoLink } from "@core/src/features/assistants/domain/photo-link";
import { originalPhotoUrl } from "@core/src/shared/images/application/photo-address";
import type { ProjectableProduct, ProjectableStorefront } from "@core/src/features/assistants/domain/product-projection";
import { createdAuditChanges, type AuditableCreated } from "@core/src/features/assistants/domain/write-diff-create";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";

export const createProductToolName = "crear_producto";
/** A key is remembered this long (initial value, adjustable). */
export const createKeyTtlMs = 24 * 60 * 60 * 1000;
/** A keyless create identical to one made this long before the call is refused. */
export const twinWindowMs = 60 * 1000;

type Price = string | number;

/** The parsed tool input as plain data; prices are the raw text or number the assistant sent, parsed by the products feature. */
export type CreateProductInput = Readonly<{
  key: string | null;
  name: string;
  description: string | null;
  hidden: boolean;
  categoryNames: readonly string[];
  /** Links in the order sent; the first is the principal photo. */
  photoLinks: readonly string[];
  options: readonly Readonly<{ name: string; values: readonly string[] }>[];
  variants: readonly Readonly<{ values: readonly string[]; price: Price; stock: number; sku?: string; purchasePrice?: Price }>[];
  /** The name of the warehouse of the initial stock, as the agent sent it; without it, the main branch's. */
  warehouse?: string;
}>;
/** What the products feature validates without writing: the input without the key, the photos and the warehouse. */
export type CreateRequest = Omit<CreateProductInput, "key" | "photoLinks" | "warehouse">;

/** A photo link that cannot be used, by its position in the list sent (from 1). */
export type PhotoProblem = Readonly<{ position: number; link: string; reason: LinkRefusal | "repeated" }>;

export type CreateKeyRow = Readonly<{ connectionId: AssistantConnectionId; key: string; fingerprint: string; productId: string; createdAt: Date }>;
export type CreatedProduct = Readonly<{ productId: string; audit: AuditableCreated }>;
/** The created or current product as the answer needs it: the same projectable shapes as Ver producto. */
export type CreateAnswerSource = Readonly<{ product: ProjectableProduct; storefront: ProjectableStorefront }>;

export type CreateInvalid = Readonly<{ code: "INVALID_INPUT"; message: string; issues: readonly WriteIssue[]; photos: readonly PhotoProblem[] }>;
export type CreateByAssistantError =
  | Readonly<{ code: "KEY_REUSED"; message: string; productId: string; productName: string | null }>
  | Readonly<{ code: "TWIN_CREATED"; message: string; productId: string; productName: string }>
  | CreateInvalid
  | WriteFailure
  /** Nothing was written and the replayed product could not be read. */
  | Readonly<{ code: "READ_FAILED"; message: string }>
  /** The product was created but its answer could not be built. */
  | Readonly<{ code: "APPLIED_WITHOUT_ANSWER"; message: string }>;

export type CreateOutcome = Readonly<{ source: CreateAnswerSource; replayed: boolean }>;

export type CreateProductDependencies = Readonly<{
  photos: PhotoLinkPorts;
  transaction: WriteTransaction;
  recordWrite: RecordWrite;
  lockCreate: LockCreate;
  findCreateKey: (companyId: CompanyId, connectionId: AssistantConnectionId, key: string, since: Date) => Promise<Result<Readonly<{ fingerprint: string; productId: string }> | null, WriteFailure>>;
  /** Joins the transaction: a plain insert after `deleteExpiredKeys`. */
  saveCreateKey: (row: CreateKeyRow) => Promise<Result<null, WriteFailure>>;
  deleteExpiredKeys: (connectionId: AssistantConnectionId, before: Date) => Promise<Result<null, WriteFailure>>;
  findRecentTwin: (companyId: CompanyId, request: Pick<CreateRequest, "name" | "options">, since: Date) => Promise<Result<Readonly<{ productId: string; productName: string }> | null, WriteFailure>>;
  /** The store currency code, read once before the photos and the write so the products rules and the issue texts agree on it. */
  storeCurrency: (companyId: CompanyId) => Promise<Result<string, WriteFailure>>;
  /** Every problem that needs no write, together. */
  precheckCreate: (companyId: CompanyId, request: CreateRequest, currency: string) => Promise<Result<readonly WriteIssue[], WriteFailure>>;
  /** The products rules, authoritative; joins the transaction. May still refuse (a SKU taken meanwhile). */
  createProduct: (request: CreateRequest, photos: readonly ImageRef[], currency: string, userId: AssistantAccess["userId"]) => Promise<Result<CreatedProduct, CreateInvalid | WriteFailure>>;
  /** A snapshot read of the product with the storefront; `null` when it does not exist. */
  readCreated: (access: AssistantAccess, productId: string) => Promise<Result<CreateAnswerSource | null, WriteFailure>>;
  fingerprint: (input: CreateProductInput) => string;
  clock: () => Date;
  newId: () => string;
  importDeadlineMs: number;
}>;

const invalidMessage = "The input breaks product rules";
const unavailable = (code: WriteFailure["code"]): WriteFailure => ({ code, message: code === "IMAGE_STORAGE_UNAVAILABLE" ? "The photos could not be stored" : "The change could not be saved" });

type Inside =
  | Readonly<{ kind: "created"; created: CreatedProduct; auditId: string }>
  | Readonly<{ kind: "replayed"; productId: string }>;

/**
 * Creates a product for an assistant, all or nothing: the key or twin check, the photos by link and the products rules run before any product data
 * is written; the product, its key and its audit row commit together. Images already stored when a call is refused stay without a product (counted in the log).
 */
export async function createProductByAssistant(
  input: CreateProductInput, access: AssistantAccess, deps: CreateProductDependencies,
): Promise<Result<CreateOutcome, CreateByAssistantError>> {
  const startedAt = deps.clock();
  const { companyId, connectionId } = access;
  const base = { companyId, connectionId, tool: createProductToolName };
  const request: CreateRequest = {
    name: input.name, description: input.description, hidden: input.hidden, categoryNames: input.categoryNames, options: input.options, variants: input.variants,
  };
  const since = new Date(startedAt.getTime() - createKeyTtlMs);
  const elapsed = () => deps.clock().getTime() - startedAt.getTime();
  const fingerprint = deps.fingerprint(input);

  const conflict = (productId: string, event: "assistant_create_key_conflict" | "assistant_create_twin_refused", knownName: string | null, orphanedImages = 0): Result<never, CreateByAssistantError> => {
    log.info({ event, companyId, connectionId, productId }, event);
    const errorCode = event === "assistant_create_key_conflict" ? "KEY_REUSED" : "TWIN_CREATED";
    log.info({ event: "assistant_product_write_rejected", ...base, errorCode, reasons: [], issueCount: 0, refusedLinks: 0, orphanedImages }, "assistant_product_write_rejected");
    return errorCode === "KEY_REUSED"
      ? err({ code: "KEY_REUSED", message: "The key was used with other data", productId, productName: knownName })
      : err({ code: "TWIN_CREATED", message: "An identical product was just created", productId, productName: knownName ?? input.name });
  };
  /** The refusal that names the existing product also names it by its current name, read outside the transaction. */
  const named = async <T>(result: Result<T, CreateByAssistantError>): Promise<Result<T, CreateByAssistantError>> => {
    if (result.success || result.error.code !== "KEY_REUSED" || result.error.productName !== null) return result;
    return err({ ...result.error, productName: await nameOf(result.error.productId) });
  };
  async function nameOf(productId: string): Promise<string | null> {
    try {
      const read = await deps.readCreated(access, productId);
      return read.success && read.data ? read.data.product.name : null;
    } catch {
      return null;
    }
  }
  const replay = async (productId: string): Promise<Result<CreateOutcome, CreateByAssistantError>> => {
    log.info({ event: "assistant_create_key_replayed", companyId, connectionId, productId }, "assistant_create_key_replayed");
    log.info({ event: "assistant_product_written", ...base, productId, variantId: null, auditId: null, changedFields: [], photosAdded: 0, photosRemoved: 0, replayed: true, durationMs: elapsed() }, "assistant_product_written");
    const read = await readAnswer(productId);
    return read.success ? ok({ source: read.data, replayed: true }) : err({ code: "READ_FAILED", message: "The product could not be read" });
  };
  async function readAnswer(productId: string): Promise<Result<CreateAnswerSource, WriteFailure>> {
    try {
      const read = await deps.readCreated(access, productId);
      if (!read.success) return read;
      return read.data === null ? err(unavailable("PERSISTENCE_UNAVAILABLE")) : ok(read.data);
    } catch {
      return err(unavailable("PERSISTENCE_UNAVAILABLE"));
    }
  }

  // 1 and 2: a key already used, or a keyless twin of the last 60 seconds.
  if (input.key !== null) {
    const found = await deps.findCreateKey(companyId, connectionId, input.key, since);
    if (!found.success) return found;
    if (found.data) return found.data.fingerprint === fingerprint ? replay(found.data.productId) : named(conflict(found.data.productId, "assistant_create_key_conflict", null));
  } else {
    const twin = await deps.findRecentTwin(companyId, request, new Date(startedAt.getTime() - twinWindowMs));
    if (!twin.success) return twin;
    if (twin.data) return conflict(twin.data.productId, "assistant_create_twin_refused", twin.data.productName);
  }

  // 3: links that cannot be used or repeat an earlier one are never downloaded.
  const problems: PhotoProblem[] = [];
  const toImport: { position: number; link: PhotoLink }[] = [];
  const seen = new Set<string>();
  input.photoLinks.forEach((text, index) => {
    const position = index + 1;
    // A sized address copied from the store is imported and recorded as its original, so a later edit recognizes it.
    const parsed = parsePhotoLink(originalPhotoUrl(text.trim()));
    if (!parsed.success) { problems.push({ position, link: text.trim(), reason: parsed.error.code === "NOT_HTTPS" ? "not_https" : "unreachable" }); return; }
    if (seen.has(parsed.data)) { problems.push({ position, link: parsed.data, reason: "repeated" }); return; }
    seen.add(parsed.data);
    toImport.push({ position, link: parsed.data });
  });

  const currency = await deps.storeCurrency(companyId);
  if (!currency.success) return currency;

  // 4: the products precheck and the downloads run together inside one window.
  const deadline = new Date(startedAt.getTime() + deps.importDeadlineMs);
  const [prechecked, outcomes] = await Promise.all([
    deps.precheckCreate(companyId, request, currency.data),
    toImport.length === 0 ? Promise.resolve([]) : deps.photos.importLinks(toImport.map(({ link }) => link), deadline),
  ]);
  const images: ImageRef[] = [];
  const storageFailures: WriteFailure[] = [];
  outcomes.forEach((outcome, index) => {
    const position = toImport[index]!.position;
    if (outcome.kind === "imported") images.push(outcome.image);
    else if (outcome.kind === "refused") problems.push({ position, link: outcome.link, reason: outcome.reason });
    else storageFailures.push(outcome.error);
  });
  const stored = images.length;
  if (!prechecked.success) return prechecked;

  // 5: every problem together; nothing is written.
  const rejected = (issues: readonly WriteIssue[], photoProblems: readonly PhotoProblem[], errorCode: string, orphanedImages: number): Result<never, CreateByAssistantError> => {
    log.info({
      event: "assistant_product_write_rejected", ...base, errorCode, reasons: [...new Set([...issues.map((issue) => issue.reason), ...photoProblems.map((problem) => problem.reason)])],
      issueCount: issues.length, refusedLinks: photoProblems.length, orphanedImages,
    }, "assistant_product_write_rejected");
    return err({ code: "INVALID_INPUT", message: invalidMessage, issues, photos: [...photoProblems].sort((a, b) => a.position - b.position) });
  };
  if (prechecked.data.length > 0 || problems.length > 0) return rejected(prechecked.data, problems, "INVALID_INPUT", stored);
  if (storageFailures.length > 0) {
    const failure = storageFailures[0]!;
    log.error({ event: "assistant_product_write_failed", ...base, stage: "import", errorCode: failure.code, orphanedImages: stored, durationMs: elapsed() }, "assistant_product_write_failed");
    return err(failure);
  }

  // 6: the write.
  const committed = await deps.transaction<Inside, CreateByAssistantError>(companyId, async () => {
    const locked = await deps.lockCreate(connectionId, { key: input.key, name: input.name.replace(/\s+/g, " ") });
    if (!locked.success) return locked;
    if (input.key !== null) {
      const found = await deps.findCreateKey(companyId, connectionId, input.key, since);
      if (!found.success) return found;
      if (found.data) return found.data.fingerprint === fingerprint ? ok({ kind: "replayed", productId: found.data.productId }) : conflict(found.data.productId, "assistant_create_key_conflict", null, images.length);
    } else {
      const twin = await deps.findRecentTwin(companyId, request, new Date(startedAt.getTime() - twinWindowMs));
      if (!twin.success) return twin;
      if (twin.data) return conflict(twin.data.productId, "assistant_create_twin_refused", twin.data.productName, images.length);
    }
    const created = await deps.createProduct(request, images, currency.data, access.userId);
    if (!created.success) return created;
    const at = deps.clock();
    const expired = await deps.deleteExpiredKeys(connectionId, since);
    if (!expired.success) return expired;
    if (input.key !== null) {
      const saved = await deps.saveCreateKey({ connectionId, key: input.key, fingerprint, productId: created.data.productId, createdAt: at });
      if (!saved.success) return saved;
    }
    const auditId = deps.newId();
    const recorded = await deps.recordWrite({
      id: auditId, operation: "create_product",
      connection: { id: connectionId, oauthClientId: access.oauthClientId, agentName: access.agentName, returnTarget: access.returnTarget, authorizedByUserId: access.authorizedByUserId },
      productId: created.data.productId, variant: null, changes: createdAuditChanges(created.data.audit),
      photoSources: images.map((image) => ({ imageId: image.imageId, link: image.sourceUrl })), at,
    });
    if (!recorded.success) return recorded;
    return ok({ kind: "created", created: created.data, auditId });
  }, { connectionId, tool: createProductToolName });
  if (!committed.success) {
    const error = committed.error;
    if (error.code === "INVALID_INPUT") return rejected(error.issues, error.photos, "INVALID_INPUT", stored);
    return named(err(error));
  }

  // 7 and 8: after the commit.
  if (committed.data.kind === "replayed") return replay(committed.data.productId);
  const { created, auditId } = committed.data;
  log.info({
    event: "assistant_product_written", ...base, productId: created.productId, variantId: null, auditId, changedFields: createdAuditChanges(created.audit).map((change) => change.field),
    photosAdded: images.length, photosRemoved: 0, replayed: false, durationMs: elapsed(),
  }, "assistant_product_written");
  const read = await readAnswer(created.productId);
  if (!read.success) {
    log.error({ event: "assistant_product_answer_failed", ...base, productId: created.productId, errorCode: read.error.code }, "assistant_product_answer_failed");
    return err({ code: "APPLIED_WITHOUT_ANSWER", message: "The product was created but its answer could not be built" });
  }
  return ok({ source: read.data, replayed: false });
}
