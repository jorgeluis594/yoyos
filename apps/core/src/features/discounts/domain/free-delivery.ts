import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DiscountPeriod, FreeDeliveryTerms } from "@shared/discounts";
import { invalid, isAmount, parseNameAndDates, sameIds, type DiscountError } from "@core/src/features/discounts/domain/discount";

export type FreeDeliveryContent = Readonly<{
  name: string;
  minimum: number;
  zones: FreeDeliveryTerms["zones"];
  startsOn: string;
  endsOn: string | null;
}>;
export type StoredFreeDelivery = FreeDeliveryContent & DiscountPeriod & Readonly<{ id: string; version: number; createdAt: Date; currency: string }>;

export function parseFreeDelivery(input: FreeDeliveryContent): Result<FreeDeliveryContent, DiscountError> {
  const shared = parseNameAndDates(input);
  if (!shared.success) return shared;
  if (!isAmount(input.minimum)) return err(invalid("minimum"));
  const zones: FreeDeliveryTerms["zones"] = input.zones.kind === "all" ? input.zones : { kind: "some", zoneIds: [...new Set(input.zones.zoneIds)] };
  if (zones.kind === "some" && zones.zoneIds.length === 0) return err(invalid("zones"));
  return ok({ ...shared.data, minimum: input.minimum, zones });
}

export const sameFreeDelivery = (a: FreeDeliveryContent, b: FreeDeliveryContent) =>
  a.name === b.name && a.startsOn === b.startsOn && a.endsOn === b.endsOn && a.minimum === b.minimum
  && (a.zones.kind === "all" ? b.zones.kind === "all" : b.zones.kind === "some" && sameIds(a.zones.zoneIds, b.zones.zoneIds));
