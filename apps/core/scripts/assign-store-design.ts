import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { parseCompanyId, type CompanyId } from "@core/src/features/store-appearance/domain/store-appearance";
import { parsePrivateStoreThemeId, type PrivateStoreThemeId } from "@core/src/features/store-appearance/domain/private-store-themes";

/**
 * Assigns a private store design to one company, or removes it with `--theme ""`. Run by hand inside the core container:
 * `pnpm exec tsx scripts/assign-store-design.ts --company <uuid> --theme rosa`. Re-running with the same value writes nothing.
 */
type AssignArguments = Readonly<{ companyId: CompanyId; privateTheme: PrivateStoreThemeId | null }>;
type ArgumentError = Readonly<{ code: "INVALID_ARGUMENTS" | "UNKNOWN_PRIVATE_THEME"; message: string }>;

export function parseAssignArguments(argv: readonly string[]): Result<AssignArguments, ArgumentError> {
  let values: { company?: string; theme?: string };
  try {
    values = parseArgs({ args: [...argv], options: { company: { type: "string" }, theme: { type: "string" } }, strict: true }).values;
  } catch {
    return err({ code: "INVALID_ARGUMENTS", message: "Usage: --company <uuid> --theme <private theme id | \"\">" });
  }
  const companyId = parseCompanyId(values.company);
  if (!companyId.success) return err({ code: "INVALID_ARGUMENTS", message: "--company must be the company uuid" });
  if (values.theme === undefined) return err({ code: "INVALID_ARGUMENTS", message: "--theme is required; an empty value removes the private theme" });
  if (values.theme === "") return ok({ companyId: companyId.data, privateTheme: null });
  const theme = parsePrivateStoreThemeId(values.theme);
  return theme.success ? ok({ companyId: companyId.data, privateTheme: theme.data }) : theme;
}

export async function assignStoreDesign(argv: readonly string[]): Promise<number> {
  const parsed = parseAssignArguments(argv);
  if (!parsed.success) {
    console.error(`${parsed.error.code}: ${parsed.error.message}`);
    return 2;
  }
  const { companyId, privateTheme } = parsed.data;
  const result = await storeAppearance.assignPrivateTheme({ privateTheme }, { companyId });
  if (!result.success) {
    log.error({ event: "store_design_assignment_failed", companyId, errorCode: result.error.code }, "store_design_assignment_failed");
    console.error(`${result.error.code}: ${result.error.message}`);
    return 1;
  }
  log.info({ event: "store_design_assigned", companyId, privateTheme, change: result.data.change }, "store_design_assigned");
  console.log(`${result.data.change}: ${privateTheme ?? "no private theme"}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await assignStoreDesign(process.argv.slice(2));
  process.exit();
}
