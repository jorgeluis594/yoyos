import { labelPrinterSchema } from "@shared/contracts/label-printer";
import { err, ok } from "@shared/functional";
import type { LabelPrinter, LabelPrinterAdapter, PrinterIdentity } from "@shared/label-printer";
import type { LocalNetworkAddress } from "@shared/local-network-address";
import type { Result } from "@shared/result";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { LabelPrinterFailure } from "@core/src/features/label-printer/application/label-printer";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";

const unavailable: LabelPrinterFailure = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the store's printer" };
const invalidStored: LabelPrinterFailure = { code: "INVALID_STORED_DATA", message: "The stored printer cannot be read" };

function failed(event: "label_printer_read_failed" | "label_printer_save_failed", branchId: BranchId, cause: unknown) {
  if (!isPersistenceFailure(cause)) throw cause;
  // A failed statement carries its parameters, the address among them: only its name and code are logged.
  const { name, code } = cause as Error & { code?: string };
  log.error({ event, companyId: getCompanyId(), branchId, errorCode: "PERSISTENCE_UNAVAILABLE", err: { name, code } }, event);
  return err(unavailable);
}

function parsed(branchId: BranchId, printer: unknown): Result<LabelPrinter, LabelPrinterFailure> {
  const result = labelPrinterSchema.safeParse(printer);
  if (result.success) return ok(result.data);
  log.error({ event: "label_printer_stored_data_invalid", companyId: getCompanyId(), branchId, errorCode: "INVALID_STORED_DATA" }, "label_printer_stored_data_invalid");
  return err(invalidStored);
}

/** All of them need the company context: row level security keeps each company to its own rows. */
export async function findLabelPrinter(branchId: BranchId): Promise<Result<LabelPrinter | null, LabelPrinterFailure>> {
  try {
    const row = await prisma.branchLabelPrinter.findFirst({ where: { branchId }, select: { printer: true } });
    return row ? parsed(branchId, row.printer) : ok(null);
  } catch (cause) {
    return failed("label_printer_read_failed", branchId, cause);
  }
}

export async function saveStoredLabelPrinter(branchId: BranchId, printer: LabelPrinter): Promise<Result<null, LabelPrinterFailure>> {
  const checked = parsed(branchId, printer);
  if (!checked.success) return checked;
  try {
    await prisma.$executeRaw`INSERT INTO "BranchLabelPrinter" ("branchId", "printer", "updatedAt")
      VALUES (${branchId}::uuid, ${JSON.stringify(checked.data)}::jsonb, now())
      ON CONFLICT ("companyId", "branchId") DO UPDATE SET "printer" = EXCLUDED."printer", "updatedAt" = EXCLUDED."updatedAt"`;
    return ok(null);
  } catch (cause) {
    return failed("label_printer_save_failed", branchId, cause);
  }
}

/** One conditional update of the same Wi-Fi printer. Answers its adapter, or null when the branch no longer has that one. */
export async function updateStoredPrinterAddress(branchId: BranchId, identity: PrinterIdentity, address: LocalNetworkAddress):
  Promise<Result<LabelPrinterAdapter | null, LabelPrinterFailure>> {
  try {
    const rows = await prisma.$queryRaw<{ adapter: LabelPrinterAdapter }[]>`UPDATE "BranchLabelPrinter"
      SET "printer" = jsonb_set("printer", '{connection,address}', to_jsonb(${address}::text)), "updatedAt" = now()
      WHERE "branchId" = ${branchId}::uuid AND "printer"->'connection'->>'kind' = 'wifi'
        AND "printer"->'connection'->'identity'->>'kind' = ${identity.kind}
        AND "printer"->'connection'->'identity'->>'value' = ${identity.value}
      RETURNING "printer"->>'adapter' AS "adapter"`;
    return ok(rows[0]?.adapter ?? null);
  } catch (cause) {
    return failed("label_printer_save_failed", branchId, cause);
  }
}
