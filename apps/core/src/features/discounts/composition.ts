import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { limaCalendarDay } from "@shared/orders-date";
import type { Currency } from "@shared/money";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { findPricedProducts, searchPricedProducts } from "@core/src/features/products";
import type { ProductId } from "@core/src/features/products/domain/product";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import type { DeliverySettingsAccess } from "@core/src/features/delivery-settings/application/delivery-settings";
import type { DiscountError, DiscountKind } from "@core/src/features/discounts/domain/discount";
import type { SellerCap } from "@core/src/features/discounts/domain/seller-cap";
import { findDiscount } from "@core/src/features/discounts/application/find-discount";
import { listDiscounts } from "@core/src/features/discounts/application/list-discounts";
import { saveFreeDelivery, type SaveFreeDeliveryInput } from "@core/src/features/discounts/application/save-free-delivery";
import { savePromotion, type SavePromotionInput } from "@core/src/features/discounts/application/save-promotion";
import { readSellerCap, saveSellerCap } from "@core/src/features/discounts/application/seller-cap";
import { switchDiscount } from "@core/src/features/discounts/application/switch-discount";
import { readActiveFreeDeliveries, readActivePromotions, readSellerDiscountCap } from "@core/src/features/discounts/infrastructure/active-discounts";
import { countUnreachedProducts, findSellerCap, lockFreeDelivery, lockPeriod, lockPromotion, lockSellerCap, readFreeDeliveries, readPromotions, readSummaries,
  writeFreeDelivery, writePromotion, writeSellerCap, writeSwitch } from "@core/src/features/discounts/infrastructure/discount-repository";
import { discountQuery, discountTransaction } from "@core/src/features/discounts/infrastructure/discount-storage";

export type { ActiveDiscountsError } from "@core/src/features/discounts/infrastructure/active-discounts";

/**
 * What other features read of discounts. Each call needs the company context (withTenantIsolation); inside
 * withinTransaction it joins the open transaction.
 */
export const discountCapabilities = {
  activePromotions: (productIds: readonly ProductId[]) => readActivePromotions(productIds),
  activeFreeDeliveries: () => readActiveFreeDeliveries(),
  sellerDiscountCap: () => readSellerDiscountCap(),
};

/** Who writes; the entry point has already asked for `discounts.manage`. */
export type DiscountAccess = DeliverySettingsAccess & Readonly<{ currency: Currency }>;

export const productSearchLimit = 20;

const today = () => limaCalendarDay(new Date());
const now = () => new Date();
const readProducts = (ids: readonly string[]) => discountQuery("read_products", () => findPricedProducts(ids));

/** The store's delivery zones; a store whose country has none has an empty list. */
async function readZones(access: DeliverySettingsAccess): Promise<Result<readonly Readonly<{ id: string; name: string; enabled: boolean }>[], DiscountError>> {
  const read = await deliverySettings.getZones(access);
  if (read.success) return ok(read.data.zones.map((zone) => ({ id: zone.id as string, name: zone.name as string, enabled: zone.enabled })));
  if (read.error.code === "UNSUPPORTED_COUNTRY") return ok([]);
  return { success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read delivery zones" } };
}

const saved = (userId: string, discountId: string, kind: DiscountKind, created: boolean, productCount: number, zoneCount: number) =>
  log.info({ event: "discount_saved", companyId: getCompanyId(), userId, discountId, kind, created, productCount, zoneCount }, "discount_saved");

/** «Descuentos» of the current tenant, for the web routes. */
export const discounts = {
  list: (page: number) => listDiscounts({ page }, { readSummaries, readPromotions, readFreeDeliveries, countUnreachedProducts, today }),
  find: (kind: DiscountKind, id: string) => findDiscount({ kind, id }, { readPromotions, readFreeDeliveries, readProducts, today }),
  searchProducts: (search: string) => discountQuery("search_products", () => searchPricedProducts(search, productSearchLimit)),
  zones: readZones,

  async savePromotion(input: SavePromotionInput, access: DiscountAccess) {
    const result = await savePromotion(input, {
      transaction: (work) => discountTransaction("save_promotion", work), lockPromotion, readProducts,
      writePromotion: (promotion) => writePromotion(promotion, access.currency), today, now,
    });
    if (result.success) saved(access.userId, input.id, "promotion", result.data.created, result.data.promotion.productIds.length, 0);
    return result;
  },

  async saveFreeDelivery(input: SaveFreeDeliveryInput, access: DiscountAccess) {
    const result = await saveFreeDelivery(input, {
      transaction: (work) => discountTransaction("save_free_delivery", work), lockFreeDelivery,
      readZoneIds: async () => {
        const zones = await readZones(access);
        return zones.success ? ok(zones.data.map((zone) => zone.id)) : zones;
      },
      writeFreeDelivery, currency: access.currency, today, now,
    });
    if (result.success) {
      const { zones } = result.data.freeDelivery;
      saved(access.userId, input.id, "free_delivery", result.data.created, 0, zones.kind === "some" ? zones.zoneIds.length : 0);
    }
    return result;
  },

  async switch(input: Readonly<{ kind: DiscountKind; id: string; on: boolean }>, access: DiscountAccess) {
    const result = await switchDiscount(input, { transaction: (work) => discountTransaction("switch_discount", work), lockPeriod, writeSwitch, today });
    if (result.success) log.info({ event: "discount_switched", companyId: getCompanyId(), userId: access.userId, discountId: input.id, kind: input.kind, on: input.on }, "discount_switched");
    return result;
  },

  readSellerCap: () => readSellerCap({ findSellerCap }),

  async saveSellerCap(input: SellerCap, access: DiscountAccess) {
    const result = await saveSellerCap(input, {
      transaction: (work) => discountTransaction("save_seller_cap", work), lockSellerCap,
      writeSellerCap: (cap) => writeSellerCap(cap, getCompanyId()),
    });
    if (result.success) log.info({ event: "seller_cap_saved", companyId: getCompanyId(), userId: access.userId, defined: result.data.percent !== null }, "seller_cap_saved");
    return result;
  },
};
