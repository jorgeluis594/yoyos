import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { discountState } from "@shared/discounts";
import type { DiscountError } from "@core/src/features/discounts/domain/discount";
import { parseFreeDelivery, sameFreeDelivery, type FreeDeliveryContent, type StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";

export type SaveFreeDeliveryInput = FreeDeliveryContent & Readonly<{ id: string; version: number | null }>;

export type SaveFreeDeliveryDependencies = Readonly<{
  transaction: <T>(work: () => Promise<Result<T, DiscountError>>) => Promise<Result<T, DiscountError>>;
  lockFreeDelivery: (id: string) => Promise<Result<StoredFreeDelivery | null, DiscountError>>;
  /** The store's delivery zones. */
  readZones: () => Promise<Result<readonly Readonly<{ id: string; enabled: boolean }>[], DiscountError>>;
  writeFreeDelivery: (freeDelivery: StoredFreeDelivery) => Promise<Result<void, DiscountError>>;
  currency: string;
  today: () => string;
  now: () => Date;
}>;

export type SavedFreeDelivery = Readonly<{ freeDelivery: StoredFreeDelivery; created: boolean }>;

export async function saveFreeDelivery(input: SaveFreeDeliveryInput, deps: SaveFreeDeliveryDependencies): Promise<Result<SavedFreeDelivery, DiscountError>> {
  const parsed = parseFreeDelivery(input);
  if (!parsed.success) return parsed;
  const content = parsed.data;
  return deps.transaction<SavedFreeDelivery>(async () => {
    const locked = await deps.lockFreeDelivery(input.id);
    if (!locked.success) return locked;
    const stored = locked.data;
    const changed = () => err<DiscountError>({ code: "DISCOUNT_CHANGED", message: "The discount changed since it was read" });
    if (input.version === null && stored) return sameFreeDelivery(stored, content) ? ok({ freeDelivery: stored, created: false }) : changed();
    if (input.version !== null) {
      if (!stored) return err<DiscountError>({ code: "DISCOUNT_NOT_FOUND", message: "Discount not found" });
      if (discountState(stored, deps.today()) === "ended") return err<DiscountError>({ code: "DISCOUNT_ENDED", message: "The discount ended" });
      if (stored.version !== input.version) return changed();
    }
    if (content.zones.kind === "some") {
      const zones = await deps.readZones();
      if (!zones.success) return zones;
      const enabled = new Map(zones.data.map((zone) => [zone.id, zone.enabled]));
      const missing = content.zones.zoneIds.filter((id) => !enabled.has(id));
      if (missing.length > 0) return err<DiscountError>({ code: "ZONES_UNAVAILABLE", zoneIds: missing, message: "Some zones do not exist" });
      // Only a creation: an edit keeps the zones it already had, switched off or not.
      const off = stored ? [] : content.zones.zoneIds.filter((id) => !enabled.get(id));
      if (off.length > 0) return err<DiscountError>({ code: "ZONES_SWITCHED_OFF", zoneIds: off, message: "Some zones are switched off" });
    }
    const freeDelivery: StoredFreeDelivery = { ...content, id: input.id, version: (stored?.version ?? 0) + 1, currency: stored?.currency ?? deps.currency,
      switchedOff: stored?.switchedOff ?? false, createdAt: stored?.createdAt ?? deps.now() };
    const written = await deps.writeFreeDelivery(freeDelivery);
    return written.success ? ok({ freeDelivery, created: !stored }) : written;
  });
}
