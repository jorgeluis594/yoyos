import express, { type Request, type Response } from "express";
import { z } from "zod";
import { addPendingRequestSchema, askPendingRequestSchema, askPendingResponseSchema, chatPendingsErrorSchema, chatPendingsRequestSchema, chatPendingsResponseSchema,
  declinePendingRequestSchema, resolutionResponseSchema, undoResolutionRequestSchema, type ChatPendingsError } from "@shared/contracts/chat-pendings";
import type { Result } from "@shared/result";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { readsDiscounts } from "@core/src/shared/presentation/reads-discounts";
import { orders } from "@core/src/features/orders/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { AskId, ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import { sellingAccessOf } from "@core/src/features/orders/application/selling-access";
import type { AskAboutPendingError, AskAboutPendingInput, AskedPending } from "@core/src/features/orders/application/ask-about-pending";
import type { ChatPendingsView, LoadChatPendingsError } from "@core/src/features/orders/application/load-chat-pendings";
import type { ResolvedPending, ResolvePendingError, ResolvePendingInput } from "@core/src/features/orders/application/resolve-pending";
import type { UndoneResolution, UndoResolutionError } from "@core/src/features/orders/application/undo-resolution";
import { toSaleCatalogJson } from "@core/src/features/orders/presentation/order-discount-prices";
import { undoRefusalJson } from "@core/src/features/orders/presentation/order-review-json";
import { suggestedQuestionText } from "@core/src/features/orders/presentation/suggested-question-texts";
import { readsAutomaticReplies } from "@core/src/shared/presentation/reads-automatic-replies";
import { attachTakingOrder, findAskedByYoyos } from "@core/src/composition/asked-by-yoyos";
import type { FindAskedByYoyos } from "@core/src/features/orders/application/asked-by-yoyos";

type OfferedProduct = Parameters<typeof toSaleCatalogJson>[0][number] & Readonly<{ id: string }>;

export type MessagePendingRoutesDependencies = Readonly<{
  load: (messageIds: readonly ChatMessageId[], access: OrderAccess, findAskedByYoyos?: FindAskedByYoyos) => Promise<Result<ChatPendingsView<OfferedProduct>, LoadChatPendingsError>>;
  resolve: (input: ResolvePendingInput, access: OrderAccess) => Promise<Result<ResolvedPending, ResolvePendingError>>;
  ask: (input: AskAboutPendingInput, access: OrderAccess) => Promise<Result<AskedPending, AskAboutPendingError>>;
  undo: (resolutionId: PendingResolutionId, access: OrderAccess) => Promise<Result<UndoneResolution, UndoResolutionError>>;
  /** Passed on only for a client that sends `x-automatic-replies: 1`. */
  findAskedByYoyos?: FindAskedByYoyos;
}>;

type PrivateResponse = Response<unknown, PrivateLocals>;
type UseCaseError = ResolvePendingError | AskAboutPendingError | UndoResolutionError;

const pendingParams = z.strictObject({ messageId: z.uuid(), pendingId: z.uuid() });
const resolutionParams = z.strictObject({ resolutionId: z.uuid() });

const failure = (response: PrivateResponse, status: number, body: ChatPendingsError) => response.status(status).set("Cache-Control", "no-store").json(chatPendingsErrorSchema.parse(body));

/** The wire code and status of each refusal; anything else is an outage the client may retry. */
function sendFailure(response: PrivateResponse, error: UseCaseError, discounts: boolean) {
  const message = error.message;
  switch (error.code) {
    case "MESSAGE_NOT_FOUND": case "RESOLUTION_NOT_FOUND": return failure(response, 404, { code: "NOT_FOUND", error: message });
    case "INVALID_INPUT": return failure(response, 400, { code: "INVALID_INPUT", error: message });
    case "PENDING_RESOLVED": case "PENDING_CHANGED": return failure(response, 409, { code: error.code, error: message });
    case "ORDER_CLOSED": return failure(response, 409, { code: "ORDER_CLOSED", error: message, ...("orderNumber" in error ? { orderNumber: error.orderNumber } : {}) });
    case "UNDO_REFUSED": return failure(response, 409, { code: "UNDO_REFUSED", error: message, ...("reason" in error ? { reason: undoRefusalJson(error.reason, { discounts }) } : {}) });
    case "VARIANT_NOT_FOUND": return failure(response, 422, { code: "VARIANT_NOT_FOUND", error: message, ...("variantId" in error && error.variantId ? { variantId: error.variantId } : {}) });
    case "PRODUCT_NOT_FOUND": case "QUANTITY_ABOVE_LIMIT": return failure(response, 422, { code: error.code, error: message });
    default: return failure(response, 503, { code: "SERVICE_UNAVAILABLE", error: "Chat pendings unavailable" });
  }
}

/** The last guard of a response: a body that does not match its contract is a bug of core, never sent. */
function send<T>(response: PrivateResponse, schema: z.ZodType<T>, body: unknown) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    log.error({ event: "chat_pendings_response_invalid", errorCode: "INVALID_STORED_DATA" }, "chat_pendings_response_invalid");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
  return response.set("Cache-Control", "no-store").json(parsed.data);
}

const accessOf = (response: PrivateResponse) => sellingAccessOf(response.locals.auth);

/** Authenticated: mounted after `requireApiCompany`. The pendings of a chat and what a seller does about them; never cached. */
export function createMessagePendingRoutes(deps: MessagePendingRoutesDependencies) {
  const router = express.Router();
  const sells = [requireApiPermission("orders.sell"), requireApiPermission("chats.attend")];

  router.post("/pendings", requireApiPermission("chats.attend"), async (request, response: PrivateResponse) => {
    const input = chatPendingsRequestSchema.safeParse(request.body);
    if (!input.success) return failure(response, 400, { code: "INVALID_INPUT", error: "Invalid message ids" });
    const found = await deps.load([...new Set(input.data.messageIds)] as ChatMessageId[], accessOf(response), readsAutomaticReplies(request) ? deps.findAskedByYoyos : undefined);
    if (!found.success) return sendFailure(response, found.error, readsDiscounts(request));
    const { pendings, current, resolutions } = found.data;
    return send(response, chatPendingsResponseSchema, {
      version: 1, pendings,
      current: current && { ...current, revision: current.revision.toISOString(), options: toSaleCatalogJson(current.options, readsDiscounts(request)), question: suggestedQuestionText(current.question) },
      resolutions: resolutions.map((resolution) => ({ ...resolution,
        undo: resolution.undo.kind === "refused" ? { kind: "refused", reason: undoRefusalJson(resolution.undo.reason, { discounts: readsDiscounts(request) }) } : resolution.undo })),
    });
  });

  const resolve = async (request: Request, response: PrivateResponse, params: z.infer<typeof pendingParams>, body: Readonly<{ resolutionId: string; revision: string }>, choice: ResolvePendingInput["choice"]) => {
    const access = accessOf(response);
    const resolved = await deps.resolve({ resolutionId: body.resolutionId as PendingResolutionId, messageId: params.messageId as ChatMessageId, pendingId: params.pendingId as ChatPendingId,
      revision: new Date(body.revision), choice }, access);
    if (!resolved.success) {
      log.info({ event: "chat_pending_resolution_refused", companyId: access.companyId, userId: access.userId, pendingId: params.pendingId, errorCode: resolved.error.code }, "chat_pending_resolution_refused");
      return sendFailure(response, resolved.error, readsDiscounts(request));
    }
    return send(response, resolutionResponseSchema, { version: 1, resolutionId: resolved.data.resolutionId });
  };

  router.post("/:messageId/pendings/:pendingId/add", ...sells, async (request, response: PrivateResponse) => {
    const [params, input] = [pendingParams.safeParse(request.params), addPendingRequestSchema.safeParse(request.body)];
    if (!params.success || !input.success) return failure(response, 400, { code: "INVALID_INPUT", error: "Invalid choice" });
    const { variantId, quantity, seen } = input.data;
    return resolve(request, response, params.data, input.data, { kind: "add", variantId: variantId as VariantId, quantity: quantity as PositiveInteger,
      seen: seen && { orderId: seen.orderId as OrderId, seq: seen.seq } });
  });

  router.post("/:messageId/pendings/:pendingId/decline", ...sells, async (request, response: PrivateResponse) => {
    const [params, input] = [pendingParams.safeParse(request.params), declinePendingRequestSchema.safeParse(request.body)];
    if (!params.success || !input.success) return failure(response, 400, { code: "INVALID_INPUT", error: "Invalid choice" });
    return resolve(request, response, params.data, input.data, { kind: "decline" });
  });

  router.post("/:messageId/pendings/:pendingId/ask", requireApiPermission("chats.attend"), async (request, response: PrivateResponse) => {
    const [params, input] = [pendingParams.safeParse(request.params), askPendingRequestSchema.safeParse(request.body)];
    if (!params.success || !input.success) return failure(response, 400, { code: "INVALID_INPUT", error: "Invalid question" });
    const asked = await deps.ask({ askId: input.data.askId as AskId, messageId: params.data.messageId as ChatMessageId, pendingId: params.data.pendingId as ChatPendingId,
      revision: new Date(input.data.revision), productId: input.data.productId as ProductId | null }, accessOf(response));
    if (!asked.success) return sendFailure(response, asked.error, readsDiscounts(request));
    return send(response, askPendingResponseSchema, { version: 1, question: suggestedQuestionText(asked.data.question) });
  });

  router.post("/resolutions/:resolutionId/undo", ...sells, async (request, response: PrivateResponse) => {
    const [params, input] = [resolutionParams.safeParse(request.params), undoResolutionRequestSchema.safeParse(request.body)];
    if (!params.success || !input.success) return failure(response, 400, { code: "INVALID_INPUT", error: "Invalid undo" });
    const undone = await deps.undo(params.data.resolutionId as PendingResolutionId, accessOf(response));
    if (!undone.success) return sendFailure(response, undone.error, readsDiscounts(request));
    return send(response, resolutionResponseSchema, { version: 1, resolutionId: undone.data.resolutionId });
  });

  return router;
}

export const messagePendingRoutes = createMessagePendingRoutes({ load: orders.loadChatPendings, resolve: (input, access) => orders.resolvePending(input, access, { attachOrder: attachTakingOrder }), ask: orders.askAboutPending, undo: orders.undoResolution, findAskedByYoyos });
