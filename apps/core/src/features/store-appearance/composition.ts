import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { findAvailablePublicImage, resolvePublicImage } from "@core/src/shared/images";
import { companyPaymentMethods } from "@core/src/features/companies";
import {
  getStoreAppearance, getStorePreview, getPublicStoreAppearance, saveStoreAppearance,
  type AppearanceDependencies, type PreviewPaymentMethod,
} from "@core/src/features/store-appearance/application/store-appearance";
import {
  isDefaultStoreAppearance, type CompanyId, type ImageId, type UserId,
} from "@core/src/features/store-appearance/domain/store-appearance";
import { checkoutAsksInvoice } from "@core/src/features/store-appearance/domain/private-checkout-invoice";
import { privateCheckoutPaymentsOf } from "@core/src/features/store-appearance/domain/private-checkout-payments";
import { assignPrivateStoreTheme, type AssignPrivateStoreThemeInput, type OperationsAccess } from "@core/src/features/store-appearance/application/assign-private-store-theme";
import {
  loadStoreAppearance, loadCompanyName, persistStoreAppearance,
  privateThemeTransaction, companyExists, findPrivateThemeForUpdate, savePrivateTheme,
} from "@core/src/features/store-appearance/infrastructure/store-appearance-repository";

const imageUrl: AppearanceDependencies["imageUrl"] = async (imageId) => {
  const resolved = await resolvePublicImage(imageId);
  return resolved.success ? { success: true, data: resolved.data?.url ?? null } : { success: false, error: { message: resolved.error.message } };
};

const dependencies: Omit<AppearanceDependencies, "logoUrl"> = {
  load: loadStoreAppearance,
  save: persistStoreAppearance,
  logoOwned: async (companyId: CompanyId, imageId: ImageId) => {
    if (getCompanyId() !== companyId) throw new Error("Store appearance company differs from tenant context");
    const found = await findAvailablePublicImage(imageId);
    return found.success ? { success: true, data: found.data !== null }
      : { success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to verify logo image" } };
  },
  imageUrl,
};

/** The seller read and the save never fail because of the logo URL; the failure is logged once per call. */
function logoUrlFor(companyId: CompanyId, operation: "get_store_appearance" | "save_store_appearance"): AppearanceDependencies["logoUrl"] {
  return async (imageId) => {
    const resolved = await resolvePublicImage(imageId);
    if (resolved.success) return resolved.data?.url ?? null;
    log.warn({ event: "store_logo_url_unavailable", companyId, operation, errorCode: resolved.error.code ?? "IMAGE_STORAGE_UNAVAILABLE", err: resolved.error },
      "store_logo_url_unavailable");
    return null;
  };
}

/** The preview lists exactly what buyers see: the same read the checkout and the store line use. Its failures are logged there. */
async function paymentMethods(companyId: CompanyId) {
  const offered = await companyPaymentMethods.offeredToBuyers(companyId);
  if (!offered.success) return { success: false as const, error: { code: "PERSISTENCE_UNAVAILABLE" as const, message: "Payment methods unavailable" } };
  return { success: true as const, data: offered.data satisfies readonly PreviewPaymentMethod[] };
}

export const storeAppearance = {
  get: (companyId: CompanyId) => getStoreAppearance(companyId, { ...dependencies, logoUrl: logoUrlFor(companyId, "get_store_appearance") }),
  save: async (companyId: CompanyId, userId: UserId, value: unknown) => {
    const result = await saveStoreAppearance(companyId, value, { ...dependencies, logoUrl: logoUrlFor(companyId, "save_store_appearance") });
    if (result.success) log.info({ event: "store_appearance_saved", companyId, userId,
      ...(result.data.appearance.logoImageId ? { logoImageId: result.data.appearance.logoImageId } : {}), hasLogo: result.data.appearance.logoImageId !== null,
      theme: result.data.appearance.theme, isDefault: isDefaultStoreAppearance(result.data.appearance) },
    "store_appearance_saved");
    return result;
  },
  /** The fixed methods of a private design's checkout payment step; `null` for every other theme. */
  checkoutPaymentsOf: privateCheckoutPaymentsOf,
  /** `false` only for a private design whose checkout hides «Necesito factura». */
  checkoutAsksInvoice,
  getPublic: (companyId: CompanyId) => withTenantIsolation(companyId, () => getPublicStoreAppearance(companyId, { ...dependencies })),
  getPreview: (companyId: CompanyId) => getStorePreview(companyId, { companyName: loadCompanyName, paymentMethods }),
  /** Operations only (`scripts/assign-store-design.ts`): no seller route reaches it. */
  assignPrivateTheme: (input: AssignPrivateStoreThemeInput, access: OperationsAccess) => withTenantIsolation(access.companyId, () =>
    assignPrivateStoreTheme(input, access, { transaction: privateThemeTransaction, companyExists, findPrivateThemeForUpdate, savePrivateTheme })),
};
