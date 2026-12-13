import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { imageRepository } from "@core/src/shared/images/infrastructure/image-repository";
import { readImageBytes, resolvePublicImages } from "@core/src/shared/images";
import { readQrCodes } from "@core/src/shared/images/infrastructure/qr-code-reader";
import { buyerPaymentMethods } from "@core/src/features/companies/domain/payment-settings";
import { getOfferedPaymentSettings, getPaymentConfiguration, savePaymentSettings } from "@core/src/features/companies/application/payment-settings";
import { checkPaymentQr, type QrCheckContext } from "@core/src/features/companies/application/payment-qr";
import type { CompanyId, ImageId, QrCheckFailure } from "@core/src/features/companies/domain/payment-settings";
import { loadPaymentSettings, persistPaymentSettings } from "@core/src/features/companies/infrastructure/payment-settings-repository";
import { buyerPaymentMethods as buyerMethods, type CompanyId as MethodsCompanyId, type ImageId as MethodsImageId, type PaymentMethod, type PaymentMethodId, type PaymentMethodsReadError } from "@core/src/features/companies/domain/payment-method";
import { listPaymentMethods } from "@core/src/features/companies/application/list-payment-methods";
import { createPaymentMethod, deletePaymentMethod, reorderPaymentMethods, setPaymentMethodVisibility, updatePaymentMethod, type CreatePaymentMethodError, type DeletePaymentMethodError, type ReorderPaymentMethodsError, type SetVisibilityError, type UpdatePaymentMethodError } from "@core/src/features/companies/application/manage-payment-methods";
import * as methodRepository from "@core/src/features/companies/infrastructure/payment-method-repository";
import { findById, findForPayments, findSingleWalletOfProvider, listCurrent } from "@core/src/features/companies/infrastructure/payment-method-repository";
import type { WalletProvider } from "@shared/wallet-providers";
import { createQrCheckLimiter } from "@core/src/features/companies/infrastructure/qr-check-limiter";

const qrCheckEnvSchema = z.object({
  PAYMENT_QR_CHECK_SLOTS: z.coerce.number().int().positive().default(2),
  PAYMENT_QR_CHECK_READ_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  /** Current payment methods a company may have (initial value, adjustable). */
  PAYMENT_METHODS_LIMIT: z.coerce.number().int().positive().max(100).default(20),
});
const qrCheckConfig = qrCheckEnvSchema.parse(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== "")));
// One limiter for the whole process: choose-time and save checks share the same slots.
const qrCheckLimiter = createQrCheckLimiter(qrCheckConfig.PAYMENT_QR_CHECK_SLOTS);

type QrCheckLogged = Readonly<{ outcome: "qr_found" | "no_qr" | "unavailable"; durationMs: number | null }>;
const logChecked = (context: QrCheckContext, { outcome, durationMs }: QrCheckLogged) =>
  log.info({ event: "payment_qr_checked", companyId: context.companyId, stage: context.stage, outcome, durationMs }, "payment_qr_checked");
type UnavailableCode = "IMAGE_STORAGE_UNAVAILABLE" | "IMAGE_STORAGE_CONFIG_ERROR" | "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_TIMEOUT" | "QR_READER_UNAVAILABLE" | "QR_CHECK_BUSY";
function unavailable(context: QrCheckContext, errorCode: UnavailableCode, durationMs: number | null): Result<never, QrCheckFailure> {
  log.warn({ event: "payment_qr_check_unavailable", companyId: context.companyId, stage: context.stage, errorCode }, "payment_qr_check_unavailable");
  logChecked(context, { outcome: "unavailable", durationMs });
  return err({ code: "QR_CHECK_UNAVAILABLE", message: "QR check is unavailable" });
}

async function readAndDecode(imageId: ImageId, context: QrCheckContext): Promise<Result<"qr_found" | "no_qr", QrCheckFailure>> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const image = await readImageBytes(imageId, { signal: AbortSignal.timeout(qrCheckConfig.PAYMENT_QR_CHECK_READ_TIMEOUT_MS) });
  if (!image.success) {
    if (image.error.code === "IMAGE_NOT_FOUND") return err({ code: "INVALID_IMAGE", message: "Payment image is unavailable" });
    return unavailable(context, image.error.code === "IMAGE_STORAGE_UNAVAILABLE" ? image.error.storageCode : image.error.code, elapsed());
  }
  const read = await readQrCodes(image.data);
  if (!read.success && read.error.code === "QR_READER_UNAVAILABLE") return unavailable(context, "QR_READER_UNAVAILABLE", elapsed());
  // An image the reader cannot decode holds no QR for the seller's purposes.
  const outcome = read.success && read.data.length > 0 ? "qr_found" : "no_qr";
  logChecked(context, { outcome, durationMs: elapsed() });
  return ok(outcome);
}

/** The only QR check of the process: bounded by the shared slots, so a busy answer never reads the image. */
export async function detectQrCode(imageId: ImageId, context: QrCheckContext): Promise<Result<"qr_found" | "no_qr", QrCheckFailure>> {
  const run = await qrCheckLimiter.run(() => readAndDecode(imageId, context));
  return run.busy ? unavailable(context, "QR_CHECK_BUSY", null) : run.value;
}

const dependencies = { load: loadPaymentSettings, save: persistPaymentSettings, detectQrCode,
  imageAvailable: async (companyId: string, imageId: string) => {
    if (getCompanyId() !== companyId) throw new Error("Payment settings company differs from tenant context");
    const found = await imageRepository.find(imageId);
    return found.success ? { success: true as const, data: found.data !== null } : found;
  } };

export const companyPaymentSettings = {
  /** Offered methods only: the shape buyers and the checkout preview may see. */
  get: (companyId: string) => getOfferedPaymentSettings(companyId as CompanyId, dependencies),
  /**
   * What the checkout offers a buyer, with image URLs: the single owner of the rule «the buyer sees exactly what the checkout offers».
   * A failed read or image lookup is a failure result; the settings repository logs its own, and the image failure is logged here.
   */
  offeredToBuyers: async (companyId: string) => {
    const offered = await getOfferedPaymentSettings(companyId as CompanyId, dependencies);
    if (!offered.success) return offered;
    const resolved = await resolvePublicImages(offered.data.flatMap((setting) => setting.imageId ? [setting.imageId] : []));
    if (!resolved.success) {
      log.error({ event: "unable_to_read_catalog", companyId, operation: "read_payment_methods", errorCode: resolved.error.code }, "unable_to_read_catalog");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Payment images unavailable" });
    }
    return ok(buyerPaymentMethods(offered.data, new Map(resolved.data.images.map((image) => [image.id, image.url]))));
  },
  getConfiguration: (companyId: string) => getPaymentConfiguration(companyId as CompanyId, dependencies),
  checkQr: (companyId: string, imageId: string) => checkPaymentQr(companyId as CompanyId, { imageId: imageId as ImageId }, dependencies),
  save: async (companyId: string, userId: string, value: unknown) => {
    const reads: number[] = [];
    const measured: typeof detectQrCode = async (imageId, context) => {
      const startedAt = performance.now();
      const detected = await detectQrCode(imageId, context);
      reads.push(Math.round(performance.now() - startedAt));
      return detected;
    };
    const result = await savePaymentSettings(companyId as CompanyId, value, { ...dependencies, detectQrCode: measured });
    if (result.success) {
      const hasWallet = result.data.some((setting) => setting.method === "digital_wallet");
      log.info({ event: "company_payment_settings_saved", companyId, userId, methodsCount: result.data.length,
        walletQr: !hasWallet ? "none" : reads.length > 0 ? "read" : "reused", qrDurationMs: reads[0] ?? null }, "company_payment_settings_saved");
    }
    return result;
  },
};

/** Image URLs by id; a failed lookup is a read failure, logged here, so a missing URL never hides which images could not be resolved. */
async function resolveImageUrls(companyId: string, ids: readonly MethodsImageId[], operation: string): Promise<Result<ReadonlyMap<MethodsImageId, string>, PaymentMethodsReadError>> {
  if (ids.length === 0) return ok(new Map());
  const resolved = await resolvePublicImages(ids);
  if (!resolved.success) {
    log.error({ event: "unable_to_read_payment_methods", companyId, operation, errorCode: resolved.error.code }, "unable_to_read_payment_methods");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Payment images unavailable" });
  }
  const urls = new Map(resolved.data.images.map((image) => [image.id as MethodsImageId, image.url] as const));
  // One image that cannot be resolved leaves its method without a URL: it never takes the whole list down.
  const missing = ids.filter((id) => !urls.has(id)).length;
  if (missing > 0) log.error({ event: "unable_to_read_payment_methods", companyId, operation, errorCode: "IMAGE_URL_UNAVAILABLE", missingImages: missing }, "unable_to_read_payment_methods");
  return ok(urls);
}


const company = (companyId: string) => companyId as MethodsCompanyId;
const clock = () => new Date();

/** Business refusals worth a line; storage failures log in the repository. */
const refusedCodes: ReadonlySet<string> = new Set(["PAYMENT_METHOD_NAME_TAKEN", "PAYMENT_METHODS_LIMIT_REACHED", "PAYMENT_METHOD_CHANGED", "PAYMENT_METHOD_ALREADY_EXISTS",
  "INVALID_PAYMENT_QR", "PAYMENT_METHOD_KIND_CHANGED", "PAYMENT_METHODS_CHANGED"]);
function logRefused(operation: string, companyId: string, userId: string, paymentMethodId: string | null, error: Readonly<{ code: string }>): void {
  if (refusedCodes.has(error.code)) log.info({ event: "payment_method_refused", companyId, userId, operation, errorCode: error.code, paymentMethodId }, "payment_method_refused");
}

/** The QR check of this request, timed, so the log says whether the image was read and how long it took. */
function measuredQrCheck() {
  const reads: number[] = [];
  const detect: typeof detectQrCode = async (imageId, context) => {
    const startedAt = performance.now();
    const detected = await detectQrCode(imageId, context);
    reads.push(Math.round(performance.now() - startedAt));
    return detected;
  };
  return { detect, reads };
}

const imageOfMethod = (method: PaymentMethod): MethodsImageId[] =>
  method.kind === "digital_wallet" ? [method.qrImageId] : method.kind === "bank_transfer" && method.imageId ? [method.imageId] : [];
export type PaymentMethodWithImages = Readonly<{ method: PaymentMethod; imageUrls: ReadonlyMap<MethodsImageId, string> }>;
async function withImages(companyId: string, method: PaymentMethod): Promise<Result<PaymentMethodWithImages, PaymentMethodsReadError>> {
  const urls = await resolveImageUrls(companyId, imageOfMethod(method), "write_payment_method_image_urls");
  return urls.success ? ok({ method, imageUrls: urls.data }) : urls;
}

const methodsDependencies = {
  findById, imageAvailable: dependencies.imageAvailable, detectQrCode,
  transaction: <T, E extends AppError>(_companyId: MethodsCompanyId, work: () => Promise<Result<T, E>>) => withinTransaction(work),
  lockCompanyList: methodRepository.lockCompanyList,
  countCurrentAndLastPosition: methodRepository.countCurrentAndLastPosition,
  insert: (method: PaymentMethod, companyId: MethodsCompanyId) => methodRepository.insert(method, companyId, clock()),
  updateIfVersion: (method: PaymentMethod, expected: number, companyId: MethodsCompanyId) => methodRepository.updateIfVersion(method, expected, companyId, clock()),
  setVisibility: (id: PaymentMethodId, visible: boolean, companyId: MethodsCompanyId) => methodRepository.setVisibility(id, visible, companyId, clock()),
  currentIds: methodRepository.currentIds, writePositions: methodRepository.writePositions, listCurrent,
  softDelete: methodRepository.softDelete, limit: qrCheckConfig.PAYMENT_METHODS_LIMIT, clock,
};

/** A refusal that carries the stored method also carries what the client needs to show it. */
export type AlreadyExistsWithImages = Readonly<{ code: "PAYMENT_METHOD_ALREADY_EXISTS"; message: string; method: PaymentMethodWithImages | null }>;

async function listWithImages(companyId: string, userId: string) {
  return listPaymentMethods({ companyId: company(companyId), userId }, { listCurrent,
    resolveImages: (ids) => resolveImageUrls(companyId, ids, "list_payment_method_image_urls"), limit: qrCheckConfig.PAYMENT_METHODS_LIMIT });
}

/** The company's payment methods as a list: reads, and the writes of the management API (each logs its outcome after commit). */
export const companyPaymentMethods = {
  /** The seller's current methods in list order, hidden ones included. */
  list: listWithImages,
  create: async (companyId: string, userId: string, body: unknown): Promise<Result<PaymentMethodWithImages & Readonly<{ methodsCount: number }>, Exclude<CreatePaymentMethodError, { code: "PAYMENT_METHOD_ALREADY_EXISTS" }> | AlreadyExistsWithImages>> => {
    const check = measuredQrCheck();
    const created = await createPaymentMethod(body, { companyId: company(companyId), userId }, { ...methodsDependencies, detectQrCode: check.detect });
    const requestedId = typeof body === "object" && body !== null && "id" in body && typeof body.id === "string" ? body.id : null;
    if (!created.success) {
      logRefused("create", companyId, userId, requestedId, created.error);
      if (created.error.code !== "PAYMENT_METHOD_ALREADY_EXISTS") return created as Result<never, Exclude<CreatePaymentMethodError, { code: "PAYMENT_METHOD_ALREADY_EXISTS" }>>;
      const stored = created.error.method ? await withImages(companyId, created.error.method) : ok(null);
      return stored.success ? err({ ...created.error, method: stored.data }) : stored;
    }
    const { method, methodsCount } = created.data;
    log.info({ event: "payment_method_created", companyId, userId, paymentMethodId: method.id, kind: method.kind, visibleToBuyers: method.kind !== "cash" && method.visibleToBuyers,
      methodsCount, qr: check.reads.length > 0 ? "read" : "none", qrDurationMs: check.reads[0] ?? null }, "payment_method_created");
    const shown = await withImages(companyId, method);
    return shown.success ? ok({ ...shown.data, methodsCount }) : shown;
  },
  update: async (companyId: string, userId: string, id: string, body: unknown): Promise<Result<PaymentMethodWithImages, UpdatePaymentMethodError>> => {
    const check = measuredQrCheck();
    const updated = await updatePaymentMethod(body, { companyId: company(companyId), userId, id: id as PaymentMethodId }, { ...methodsDependencies, detectQrCode: check.detect });
    if (!updated.success) { logRefused("update", companyId, userId, id, updated.error); return updated; }
    const { method } = updated.data;
    log.info({ event: "payment_method_updated", companyId, userId, paymentMethodId: method.id, kind: method.kind,
      qr: check.reads.length > 0 ? "read" : method.kind === "digital_wallet" ? "reused" : "none", qrDurationMs: check.reads[0] ?? null }, "payment_method_updated");
    return withImages(companyId, method);
  },
  setVisibility: async (companyId: string, userId: string, id: string, visibleToBuyers: boolean): Promise<Result<PaymentMethodWithImages, SetVisibilityError>> => {
    const updated = await setPaymentMethodVisibility({ visibleToBuyers }, { companyId: company(companyId), userId, id: id as PaymentMethodId }, methodsDependencies);
    if (!updated.success) return updated;
    log.info({ event: "payment_method_visibility_changed", companyId, userId, paymentMethodId: id, visibleToBuyers }, "payment_method_visibility_changed");
    return withImages(companyId, updated.data);
  },
  reorder: async (companyId: string, userId: string, ids: readonly string[]) => {
    const reordered = await reorderPaymentMethods({ ids: ids as readonly PaymentMethodId[] }, { companyId: company(companyId), userId }, methodsDependencies);
    if (!reordered.success) { logRefused("reorder", companyId, userId, null, reordered.error); return reordered as Result<never, ReorderPaymentMethodsError>; }
    log.info({ event: "payment_methods_reordered", companyId, userId, methodsCount: reordered.data.length }, "payment_methods_reordered");
    const images = await resolveImageUrls(companyId, reordered.data.flatMap(imageOfMethod), "reorder_payment_method_image_urls");
    return images.success ? ok({ methods: reordered.data, imageUrls: images.data, limit: qrCheckConfig.PAYMENT_METHODS_LIMIT }) : images;
  },
  delete: async (companyId: string, userId: string, id: string): Promise<Result<null, DeletePaymentMethodError>> => {
    const deleted = await deletePaymentMethod({ companyId: company(companyId), userId, id: id as PaymentMethodId }, methodsDependencies);
    if (!deleted.success) return deleted;
    log.info({ event: "payment_method_deleted", companyId, userId, paymentMethodId: id, kind: deleted.data.kind, alreadyDeleted: deleted.data.alreadyDeleted }, "payment_method_deleted");
    return ok(null);
  },
  checkQr: (companyId: string, imageId: string) => checkPaymentQr(companyId as CompanyId, { imageId: imageId as ImageId }, dependencies),
  /** What the checkout, the store line and the appearance preview offer: visible wallets and transfers in list order, QR URLs resolved. */
  offeredToBuyers: async (companyId: string) => {
    const methods = await listCurrent(company(companyId));
    if (!methods.success) return methods;
    const urls = await resolveImageUrls(companyId, methods.data.flatMap((method) =>
      method.kind === "digital_wallet" ? [method.qrImageId] : method.kind === "bank_transfer" && method.imageId ? [method.imageId] : []), "offered_payment_method_image_urls");
    return urls.success ? ok(buyerMethods(methods.data, urls.data)) : urls;
  },
  /** The methods payments are recorded with, deleted ones included (one statement). */
  findForPayments: (companyId: string, ids: readonly string[]) => findForPayments(ids as readonly PaymentMethodId[], company(companyId)),
  findById: (companyId: string, id: string) => findById(id as PaymentMethodId, company(companyId)),
  /** The single current wallet of a provider, hidden ones counted; null when there is none or more than one. */
  findSingleWalletOfProvider: (companyId: string, provider: WalletProvider) => findSingleWalletOfProvider(provider, company(companyId)),
};
