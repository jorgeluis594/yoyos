import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { imageRepository } from "@core/src/shared/images/infrastructure/image-repository";
import { readImageBytes, resolvePublicImages } from "@core/src/shared/images";
import { readQrCodes } from "@core/src/shared/images/infrastructure/qr-code-reader";
import { buyerPaymentMethods } from "@core/src/features/companies/domain/payment-settings";
import { checkPaymentQr, getOfferedPaymentSettings, getPaymentConfiguration, savePaymentSettings, type QrCheckContext } from "@core/src/features/companies/application/payment-settings";
import type { CompanyId, ImageId, QrCheckFailure } from "@core/src/features/companies/domain/payment-settings";
import { loadPaymentSettings, persistPaymentSettings } from "@core/src/features/companies/infrastructure/payment-settings-repository";
import { buyerPaymentMethods as buyerMethods, type CompanyId as MethodsCompanyId, type ImageId as MethodsImageId, type PaymentMethodId, type PaymentMethodsReadError } from "@core/src/features/companies/domain/payment-method";
import { listPaymentMethods } from "@core/src/features/companies/application/list-payment-methods";
import { createPaymentMethod, deletePaymentMethod, reorderPaymentMethods, setPaymentMethodVisibility, updatePaymentMethod } from "@core/src/features/companies/application/manage-payment-methods";
import { findById, findForPayments, findSingleWalletOfProvider, listCurrent } from "@core/src/features/companies/infrastructure/payment-method-repository";
import type { WalletProvider } from "@shared/wallet-providers";
import { createQrCheckLimiter } from "@core/src/features/companies/infrastructure/qr-check-limiter";

const qrCheckEnvSchema = z.object({
  PAYMENT_QR_CHECK_SLOTS: z.coerce.number().int().positive().default(2),
  PAYMENT_QR_CHECK_READ_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  /** Current payment methods a company may have (initial value, adjustable). */
  PAYMENT_METHODS_LIMIT: z.coerce.number().int().positive().default(20),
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
    log.error({ event: "unable_to_read_catalog", companyId, operation, errorCode: resolved.error.code }, "unable_to_read_catalog");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Payment images unavailable" });
  }
  return ok(new Map(resolved.data.images.map((image) => [image.id as MethodsImageId, image.url])));
}

const company = (companyId: string) => companyId as MethodsCompanyId;

/**
 * The company's payment methods as a list. Reads are real; the write functions are bound to use cases that answer PERSISTENCE_UNAVAILABLE
 * until the management API fills them, and nothing mounts them yet.
 */
export const companyPaymentMethods = {
  /** The seller's current methods in list order, hidden ones included. */
  list: (companyId: string, userId: string) => listPaymentMethods({ companyId: company(companyId), userId },
    { listCurrent, resolveImages: (ids) => resolveImageUrls(companyId, ids, "read_payment_methods"), limit: qrCheckConfig.PAYMENT_METHODS_LIMIT }),
  create: createPaymentMethod,
  update: updatePaymentMethod,
  setVisibility: setPaymentMethodVisibility,
  reorder: reorderPaymentMethods,
  delete: deletePaymentMethod,
  checkQr: (companyId: string, imageId: string) => checkPaymentQr(companyId as CompanyId, { imageId: imageId as ImageId }, dependencies),
  /** What the checkout, the store line and the appearance preview offer: visible wallets and transfers in list order, QR URLs resolved. */
  offeredToBuyers: async (companyId: string) => {
    const methods = await listCurrent(company(companyId));
    if (!methods.success) return methods;
    const urls = await resolveImageUrls(companyId, methods.data.flatMap((method) =>
      method.kind === "digital_wallet" ? [method.qrImageId] : method.kind === "bank_transfer" && method.imageId ? [method.imageId] : []), "read_payment_methods");
    return urls.success ? ok(buyerMethods(methods.data, urls.data)) : urls;
  },
  /** The methods payments are recorded with, deleted ones included (one statement). */
  findForPayments: (companyId: string, ids: readonly string[]) => findForPayments(ids as readonly PaymentMethodId[], company(companyId)),
  findById: (companyId: string, id: string) => findById(id as PaymentMethodId, company(companyId)),
  /** The single current wallet of a provider, hidden ones counted; null when there is none or more than one. */
  findSingleWalletOfProvider: (companyId: string, provider: WalletProvider) => findSingleWalletOfProvider(provider, company(companyId)),
};
