import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, ImageId, PaymentMethod } from "@core/src/features/companies/domain/payment-method";
import type { PaymentMethodsReadError } from "@core/src/features/companies/infrastructure/payment-method-repository";

/** The seller of the session: methods belong to the company, any authenticated seller of it may read and manage them. */
export type SellerAccess = Readonly<{ companyId: CompanyId; userId: string }>;

export type ListPaymentMethodsDependencies = Readonly<{
  listCurrent: (companyId: CompanyId) => Promise<Result<readonly PaymentMethod[], PaymentMethodsReadError>>;
  resolveImages: (ids: readonly ImageId[]) => Promise<Result<ReadonlyMap<ImageId, string>, PaymentMethodsReadError>>;
  limit: number;
}>;
export type ListedPaymentMethods = Readonly<{ methods: readonly PaymentMethod[]; imageUrls: ReadonlyMap<ImageId, string>; limit: number }>;

const imageOf = (method: PaymentMethod): ImageId | null =>
  method.kind === "digital_wallet" ? method.qrImageId : method.kind === "bank_transfer" ? method.imageId : null;

/** The company's current methods in list order, hidden ones included and deleted ones excluded, with the URLs of their images. */
export async function listPaymentMethods(access: SellerAccess, deps: ListPaymentMethodsDependencies): Promise<Result<ListedPaymentMethods, PaymentMethodsReadError>> {
  const methods = await deps.listCurrent(access.companyId);
  if (!methods.success) return methods;
  const images = await deps.resolveImages(methods.data.flatMap((method) => imageOf(method) ?? []));
  if (!images.success) return images;
  return ok({ methods: methods.data, imageUrls: images.data, limit: deps.limit });
}
