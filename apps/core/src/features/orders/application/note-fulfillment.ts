import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";

export type NoteFulfillmentInput = Readonly<{
  companyId: CompanyId; orderId: OrderId;
  /** This operation saved the delivery. */
  deliveredNow: boolean;
  /** This operation saved the completion: delivered and fully paid. */
  completedNow: boolean;
  /** A seller acted on a screen; false for the reader and the automatic match. */
  attended: boolean;
}>;
type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type Failure = PersistenceError | Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

export type NoteFulfillmentDependencies = Readonly<{
  findAutomaticIssueSince: () => Promise<Result<Date | null, Failure>>;
  /** An in-store sale, which gets its voucher at the counter. */
  isInStore: (orderId: OrderId) => Promise<Result<boolean, PersistenceError>>;
  /** False when the order already has a request. */
  insertDocumentRequest: (request: Readonly<{ orderId: OrderId; state: "waiting" | "due"; attended: boolean; at: Date }>) => Promise<Result<boolean, PersistenceError>>;
  /** Moves a `waiting` request to `due`, or to `skipped`. False when the order has no `waiting` request. */
  markDocumentRequestDue: (request: Readonly<{ orderId: OrderId; state: "due" | "skipped"; attended: boolean; at: Date }>) => Promise<Result<boolean, PersistenceError>>;
  publishDocumentDue: (payload: Readonly<{ companyId: CompanyId; orderId: OrderId }>) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;
  afterCommit: (observe: () => void) => void;
  log: Readonly<{ info: (fields: Record<string, unknown>, event: string) => void; warn: (fields: Record<string, unknown>, event: string) => void }>;
  clock: () => Date;
}>;

/**
 * Called inside the transaction of every path that saves a delivery or a completion: a delivery with automatic issue on leaves the
 * document request, and the completion makes it due. The row is what keeps the work; the event only speeds it up.
 */
export async function noteFulfillment(input: NoteFulfillmentInput, deps: NoteFulfillmentDependencies): Promise<Result<null, Failure>> {
  if (!input.deliveredNow && !input.completedNow) return ok(null);
  const noted = input.deliveredNow ? await requestOnDelivery(input, deps) : await dueOnCompletion(input, deps);
  if (!noted.success) return noted;
  const state = noted.data;
  if (state === null) return ok(null);
  const { companyId, orderId, attended } = input;
  deps.afterCommit(() => {
    deps.log.info({ event: "document_request_noted", companyId, orderId, state, attended }, "document_request_noted");
    if (state !== "due") return;
    void deps.publishDocumentDue({ companyId, orderId }).then((published) => {
      // The minute job finds the row.
      if (!published.success) deps.log.warn({ event: "document_due_not_published", companyId, orderId, errorCode: published.error.code }, "document_due_not_published");
    });
  });
  return ok(null);
}

/** The state the order's request was left in, or null when nothing was written. */
type Noted = Promise<Result<"waiting" | "due" | "skipped" | null, Failure>>;

async function requestOnDelivery(input: NoteFulfillmentInput, deps: NoteFulfillmentDependencies): Noted {
  const since = await deps.findAutomaticIssueSince();
  if (!since.success) return since;
  if (since.data === null) return ok(null);
  const inStore = await deps.isInStore(input.orderId);
  if (!inStore.success) return inStore;
  if (inStore.data) return ok(null);
  const state = input.completedNow ? "due" : "waiting";
  const inserted = await deps.insertDocumentRequest({ orderId: input.orderId, state, attended: input.attended, at: deps.clock() });
  return inserted.success ? ok(inserted.data ? state : null) : inserted;
}

async function dueOnCompletion(input: NoteFulfillmentInput, deps: NoteFulfillmentDependencies): Noted {
  const since = await deps.findAutomaticIssueSince();
  if (!since.success) return since;
  const state = since.data === null ? "skipped" : "due";
  const marked = await deps.markDocumentRequestDue({ orderId: input.orderId, state, attended: input.attended, at: deps.clock() });
  return marked.success ? ok(marked.data ? state : null) : marked;
}
