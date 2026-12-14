import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, ImageId } from "@core/src/features/companies/domain/payment-method";

export type QrCheckFailure = Readonly<{ code: "QR_CHECK_UNAVAILABLE" | "INVALID_IMAGE"; message: string }>;
export type QrCheckContext = Readonly<{ companyId: CompanyId; stage: "choose" | "save" }>;
export type ImageCheckFailure = Readonly<{ code: "INVALID_IMAGE" | "INVALID_STORED_DATA" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type QrCheckDependencies = Readonly<{
  imageAvailable: (companyId: CompanyId, imageId: ImageId) => Promise<Result<boolean, ImageCheckFailure>>;
  detectQrCode: (imageId: ImageId, context: QrCheckContext) => Promise<Result<"qr_found" | "no_qr", QrCheckFailure>>;
}>;

/** Every image must exist for the company; one that does not is an invalid image. */
export async function checkImages<F extends Readonly<{ code: string; message: string }>>(companyId: CompanyId, images: readonly ImageId[],
  deps: Readonly<{ imageAvailable: (companyId: CompanyId, imageId: ImageId) => Promise<Result<boolean, F>> }>): Promise<Result<null, F | Readonly<{ code: "INVALID_IMAGE"; message: string }>>> {
  for (const imageId of images) {
    const available = await deps.imageAvailable(companyId, imageId);
    if (!available.success) return available;
    if (!available.data) return err({ code: "INVALID_IMAGE", message: "Payment image is unavailable" });
  }
  return ok(null);
}

export async function checkPaymentQr(companyId: CompanyId, input: Readonly<{ imageId: ImageId }>, deps: QrCheckDependencies): Promise<Result<"verified" | "not_a_qr", ImageCheckFailure | QrCheckFailure>> {
  const available = await checkImages(companyId, [input.imageId], deps);
  if (!available.success) return available;
  const detected = await deps.detectQrCode(input.imageId, { companyId, stage: "choose" });
  if (!detected.success) return detected;
  return ok(detected.data === "qr_found" ? "verified" : "not_a_qr");
}
