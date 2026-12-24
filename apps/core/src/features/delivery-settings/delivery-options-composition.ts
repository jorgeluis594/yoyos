import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { afterTransactionCommit, getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { DeliverySettingsAccess } from "@core/src/features/delivery-settings/application/delivery-settings";
import { readDeliveryOptions, saveDeliveryOption, saveDeliveryZone, type DeliveryOptionsError, type SaveDeliveryOptionInput,
  type SaveDeliveryZoneInput } from "@core/src/features/delivery-settings/application/delivery-options";
import { readDeliveryConfiguration } from "@core/src/features/delivery-settings/infrastructure/delivery-zones-repository";
import { writeDeliverySettings } from "@core/src/features/delivery-settings/infrastructure/delivery-settings-repository";
import { ensureCompanyCourier, findCourierChoice, readCourierChoices, writeDeliveryOption,
  writeDeliveryZone } from "@core/src/features/delivery-settings/infrastructure/delivery-options-repository";

export type ZoneName = Readonly<{ id: string; name: string; enabled: boolean }>;

async function transaction<T>(context: DeliverySettingsAccess, operation: string, expectedVersion: number | undefined,
  work: () => Promise<Result<T, DeliveryOptionsError>>): Promise<Result<T, DeliveryOptionsError>> {
  if (getCompanyId() !== context.companyId) throw new Error("Settings company differs from tenant context");
  try { return await withinTransaction(work); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "delivery_settings_transaction_failed", operation, companyId: context.companyId, userId: context.userId,
      expectedVersion, transactionOutcome: "unknown", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to complete delivery settings transaction");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to complete delivery settings transaction" });
  }
}

const saveDependencies = (context: DeliverySettingsAccess, operation: string, expectedVersion: number) => ({
  transaction: <T>(_companyId: string, work: () => Promise<Result<T, DeliveryOptionsError>>) => transaction(context, operation, expectedVersion, work),
  read: (companyId: string) => readDeliveryConfiguration(companyId, "shared"),
  readForUpdate: (companyId: string) => readDeliveryConfiguration(companyId, "exclusive"),
  readCouriers: readCourierChoices,
  // Only the settings row: the company couriers are never disabled nor derived again.
  bumpVersion: (companyId: string, settings: Parameters<typeof writeDeliverySettings>[1]) => writeDeliverySettings(companyId, { ...settings, couriers: [] }),
});

/** Configuración → Entregas of current clients: one read, and saves of one zone or one option. */
export const deliveryOptions = {
  read: (context: DeliverySettingsAccess) => transaction(context, "get_delivery_options", undefined,
    () => readDeliveryOptions(context, { read: companyId => readDeliveryConfiguration(companyId, "shared"), readCouriers: readCourierChoices })),

  async saveZone(input: SaveDeliveryZoneInput, context: DeliverySettingsAccess) {
    const result = await saveDeliveryZone(input, context, {
      ...saveDependencies(context, "save_delivery_zone", input.expectedVersion), saveZone: writeDeliveryZone, generateZoneId: randomUUID,
    });
    if (!result.success) return result;
    const { state, saved } = result.data;
    afterTransactionCommit(() => log.info({ event: "delivery_zone_saved", companyId: context.companyId, userId: context.userId, zoneId: saved.id,
      changeKind: input.zone.kind === "new" ? "created" : "updated", enabled: saved.enabled, settingsVersion: state.version }, "Delivery zone saved"));
    return ok(state);
  },

  async saveOption(input: SaveDeliveryOptionInput, context: DeliverySettingsAccess) {
    const result = await saveDeliveryOption(input, context, {
      ...saveDependencies(context, "save_delivery_option", input.expectedVersion),
      saveOption: writeDeliveryOption, findCourier: findCourierChoice, ensureCompanyCourier, generateOptionId: randomUUID,
    });
    if (!result.success) return result;
    const { state, saved } = result.data;
    afterTransactionCommit(() => log.info({ event: "delivery_option_saved", companyId: context.companyId, userId: context.userId, zoneId: saved.zoneId,
      optionId: saved.id, method: saved.method, courierId: saved.courierId, changeKind: input.option.kind === "new" ? "created" : "updated",
      enabled: saved.enabled, weekdayCount: saved.dispatch?.weekdays.length ?? 0, transitDays: saved.dispatch?.transitDays ?? null,
      settingsVersion: state.version }, "Delivery option saved"));
    return ok(state);
  },

  /** Only what names a zone, without its places, options or agencies. A country without zones has none stored. */
  readZoneNames: (context: DeliverySettingsAccess) => transaction<readonly ZoneName[]>(context, "get_delivery_zone_names", undefined,
    async () => ok(await prisma.deliveryZone.findMany({ where: { companyId: context.companyId }, select: { id: true, name: true, enabled: true }, orderBy: { id: "asc" } }))),
};
