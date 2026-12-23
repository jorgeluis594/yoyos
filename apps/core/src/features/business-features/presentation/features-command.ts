import { z } from "zod";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { switchFeature, type FeatureCommandError, type FeatureSwitchStore } from "@core/src/features/business-features/application/switch-feature";
import { listCompanyFeatures } from "@core/src/features/business-features/application/list-company-features";
import type { FeatureKey } from "@core/src/features/business-features/domain/feature";

const companyIdSchema = z.uuid();
const argumentsSchema = z.union([
  z.tuple([z.literal("list"), companyIdSchema]),
  z.tuple([z.enum(["on", "off"]), companyIdSchema, z.string().min(1)]),
]);

export type FeaturesCommand = Readonly<{
  args: readonly string[];
  declared: readonly FeatureKey[];
  /** `null` without the administrator connection. */
  store: FeatureSwitchStore | null;
  print: (text: string) => void;
  fail: (text: string) => void;
}>;

const usage = "Uso: features:switch list <companyId> | on <companyId> <funcionalidad> | off <companyId> <funcionalidad>";
const messages: Readonly<Record<FeatureCommandError["code"], string>> = {
  COMPANY_NOT_FOUND: "No existe ese negocio. No se cambió nada.",
  UNKNOWN_FEATURE: "No existe esa funcionalidad. No se cambió nada.",
  PERSISTENCE_UNAVAILABLE: "No se pudo acceder a la base de datos. No se cambió nada.",
};
const stateOf = (on: boolean) => on ? "activada" : "desactivada";

/** Exit codes: 0 done, 1 refused or failed (nothing changed), 2 bad usage. */
export async function runFeaturesCommand(command: FeaturesCommand): Promise<number> {
  const parsed = argumentsSchema.safeParse(command.args);
  if (!parsed.success) { command.fail(usage); return 2; }
  if (command.store === null) { command.fail("Falta MIGRATION_DATABASE_URL. No se cambió nada."); return 1; }
  const deps = { declared: command.declared, store: command.store };
  const companyId = parsed.data[1] as CompanyId;
  const refuse = (error: FeatureCommandError) => { command.fail(messages[error.code]); return 1; };

  if (parsed.data[0] === "list") {
    const listed = await listCompanyFeatures({ companyId }, deps);
    if (!listed.success) return refuse(listed.error);
    command.print(listed.data.features.length === 0
      ? "No hay funcionalidades declaradas."
      : [listed.data.companyName, ...listed.data.features.map(({ feature, on }) => `${feature}: ${stateOf(on)}`)].join("\n"));
    return 0;
  }

  const [action, , feature] = parsed.data;
  const switched = await switchFeature({ companyId, feature, on: action === "on" }, deps);
  if (!switched.success) return refuse(switched.error);
  const { companyName, before, after } = switched.data;
  if (before === after) { command.print(`${companyName}: ${feature} ya estaba ${stateOf(after)}. No se cambió nada.`); return 0; }
  log.info({ event: "business_feature_switched", companyId, feature, before, after }, "business_feature_switched");
  command.print(`${companyName}: ${feature} quedó ${stateOf(after)}.`);
  return 0;
}
