import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { publicImageUrl } from "@core/src/shared/images";
import { companyPaymentSettings } from "@core/src/features/companies/composition";
import { readStorefrontContent, setStorefrontContent } from "@core/src/features/catalog/application/storefront-content";
import type { StorefrontContentChange, ImageId } from "@core/src/features/catalog/domain/storefront-content";
import { paymentMethodNames, type PaymentMethodName } from "@core/src/features/catalog/domain/payment-method-names";
import {
  companyExists, findStorefrontContentForUpdate, imageOwnedByCompany, loadStorefrontContent, saveStorefrontContent,
} from "@core/src/features/catalog/infrastructure/storefront-content-repository";
import { publicStorefrontContentSchema, type PublicStorefrontContent } from "@core/src/features/catalog/presentation/storefront-content-schemas";

/** What the buyer sees plus the one server decision (`homeSections`) the home loader needs. */
export type StorefrontContentView = PublicStorefrontContent & Readonly<{ homeSections: boolean }>;
export type StorefrontContentRead =
  | Readonly<{ kind: "loaded"; content: StorefrontContentView }>
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "failed" }>;

const failedRead = (companyId: CompanyId, errorCode: "INVALID_STORED_DATA" | "PERSISTENCE_UNAVAILABLE", cause?: unknown): StorefrontContentRead => {
  log.error({ event: "unable_to_read_catalog", companyId, operation: "read_storefront_content", errorCode, ...cause === undefined ? {} : { err: cause } }, "unable_to_read_catalog");
  return { kind: "failed" };
};

async function readContent(companyId: CompanyId): Promise<StorefrontContentRead> {
  const read = await readStorefrontContent({ companyId }, { load: loadStorefrontContent, publicImageUrl });
  if (!read.success) return { kind: "failed" }; // the repository already logged it
  if (read.data === null) return { kind: "none" };
  const { homeSections, ...visible } = read.data;
  const parsed = publicStorefrontContentSchema.safeParse(visible);
  return parsed.success ? { kind: "loaded", content: { ...parsed.data, homeSections } } : failedRead(companyId, "INVALID_STORED_DATA");
}

async function readPaymentMethodNames(companyId: CompanyId): Promise<readonly PaymentMethodName[] | null> {
  const methods = await companyPaymentSettings.offeredToBuyers(companyId);
  if (!methods.success) return null;
  const names = paymentMethodNames(methods.data);
  return names.length > 0 ? names : null;
}

export const storefrontContent = {
  /** Never throws: a failure is logged once and answered as `failed`, so the store renders without the content. */
  read: async (companyId: CompanyId): Promise<StorefrontContentRead> => {
    try {
      return await withTenantIsolation(companyId, () => readContent(companyId));
    } catch (cause) {
      return failedRead(companyId, "PERSISTENCE_UNAVAILABLE", cause);
    }
  },
  /** Operations only: the script runs it with a company the operator names. */
  set: (companyId: CompanyId, change: StorefrontContentChange) => withTenantIsolation(companyId, () => setStorefrontContent(change, { companyId }, {
    transaction: (_company, work) => withinTransaction(work), companyExists, findForUpdate: findStorefrontContentForUpdate,
    imageOwned: (company, imageId: ImageId) => imageOwnedByCompany(company, imageId), save: saveStorefrontContent,
  })),
  /** Provider and bank names of the methods the checkout offers; `null` when there is none or the read fails. */
  paymentMethodNames: async (companyId: CompanyId): Promise<readonly PaymentMethodName[] | null> => {
    try {
      return await withTenantIsolation(companyId, () => readPaymentMethodNames(companyId));
    } catch (cause) {
      log.error({ event: "unable_to_read_catalog", companyId, operation: "read_payment_methods", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_catalog");
      return null;
    }
  },
};
