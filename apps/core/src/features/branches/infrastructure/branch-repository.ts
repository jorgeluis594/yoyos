import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { comparableText } from "@shared/comparable-text";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { Branch, BranchId, PlaceName } from "@core/src/features/branches/domain/branch";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type PlaceTaken = Readonly<{ code: "PLACE_TAKEN"; message: string }>;

export const newBranchId = () => randomUUID() as BranchId;

function failed(event: string, cause: unknown): Result<never, PersistenceError> {
  log.error({ event, companyId: getCompanyId(), err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the branches" });
}

export async function insertMainBranch(branch: Readonly<{ id: BranchId; name: PlaceName; warehouseId: WarehouseId }>): Promise<Result<null, PersistenceError | PlaceTaken>> {
  try {
    await prisma.branch.create({ data: { id: branch.id, name: branch.name, nameKey: comparableText(branch.name), warehouseId: branch.warehouseId, isMain: true } });
    return ok(null);
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002") return err({ code: "PLACE_TAKEN", message: "The branch already exists" });
    return failed("main_branch_insert_failed", cause);
  }
}

const columns = { id: true, name: true, address: true, phone: true, isMain: true, warehouse: { select: { id: true, name: true } } } as const;

/** Only the warehouse the main branch uses, in one statement: the reads and writes of stock need nothing else of the branch. */
export async function findMainBranchWarehouseId(): Promise<Result<WarehouseId | null, PersistenceError>> {
  try {
    const row = await prisma.branch.findFirst({ where: { companyId: getCompanyId(), isMain: true }, select: { warehouseId: true } });
    return ok(row ? (row.warehouseId as WarehouseId) : null);
  } catch (cause) {
    return failed("main_branch_read_failed", cause);
  }
}

export async function findMainBranch(): Promise<Result<Branch | null, PersistenceError>> {
  try {
    const row = await prisma.branch.findFirst({ where: { companyId: getCompanyId(), isMain: true }, select: columns });
    return ok(row ? { ...row, id: row.id as BranchId, name: row.name as PlaceName, warehouse: { id: row.warehouse.id as WarehouseId, name: row.warehouse.name } } : null);
  } catch (cause) {
    return failed("main_branch_read_failed", cause);
  }
}
