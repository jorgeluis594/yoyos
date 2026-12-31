import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";

export type TakenMethod = "home" | "agency" | "store";

/** What the buyer gave for the order and is not saved in it yet. */
export type TakenData = Readonly<{
  buyerName: BuyerName | null;
  phone: PhoneNumber | null;
  recipient: Readonly<{ name: string | null; phone: PhoneNumber | null }> | null;
  document: string | null;
  method: TakenMethod | null;
  place: Readonly<{ district: string; province: string | null }> | null;
  address: string | null;
  agencyWords: string | null;
  chosen: Readonly<{ optionId: DeliveryOptionId; agencyId: DeliveryAgencyId | null }> | null;
}>;
