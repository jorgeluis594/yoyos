import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { comparableText } from "@shared/comparable-text";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { Branch, BranchId, PlaceName } from "@core/src/features/branches/domain/branch";
import type { BranchValues } from "@core/src/features/branches/application/save-branch";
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

const toBranch = (row: { id: string; name: string; address: string | null; phone: string | null; isMain: boolean; warehouse: { id: string; name: string } }): Branch =>
  ({ ...row, id: row.id as BranchId, name: row.name as PlaceName, warehouse: { id: row.warehouse.id as WarehouseId, name: row.warehouse.name } });

export async function findMainBranch(): Promise<Result<Branch | null, PersistenceError>> {
  try {
    const row = await prisma.branch.findFirst({ where: { companyId: getCompanyId(), isMain: true }, select: columns });
    return ok(row ? toBranch(row) : null);
  } catch (cause) {
    return failed("main_branch_read_failed", cause);
  }
}

/** What a ticket prints of the branch of an order. */
export const findTicketBranch = (orderId: string) => inBranches("ticket_branch_read_failed", async () => {
  const row = await prisma.order.findFirst({ where: { id: orderId, companyId: getCompanyId() }, select: { branch: { select: { name: true, address: true, phone: true } } } });
  return row?.branch ?? null;
});

async function inBranches<T>(event: string, work: () => Promise<T>): Promise<Result<T, PersistenceError>> {
  try { return ok(await work()); }
  catch (cause) { return failed(event, cause); }
}

export const listBranches = () => inBranches("branch_list_failed", async () => (await prisma.branch.findMany({ where: { companyId: getCompanyId() },
  select: columns, orderBy: [{ isMain: "desc" }, { createdAt: "asc" }, { id: "asc" }] })).map(toBranch));

export const findBranch = (id: BranchId) => inBranches("branch_read_failed", async () => {
  const row = await prisma.branch.findFirst({ where: { id, companyId: getCompanyId() }, select: { warehouseId: true } });
  return row && { warehouseId: row.warehouseId as WarehouseId };
});

export const findBranchByName = (nameKey: string) => inBranches("branch_read_failed", async () => {
  const row = await prisma.branch.findFirst({ where: { nameKey, companyId: getCompanyId() }, select: { id: true } });
  return row && { id: row.id as BranchId };
});

export const countBranches = () => inBranches("branch_count_failed", () => prisma.branch.count({ where: { companyId: getCompanyId() } }));

export const hasWarehouse = (id: WarehouseId) => inBranches("branch_warehouse_read_failed", async () =>
  (await prisma.warehouse.count({ where: { id, companyId: getCompanyId() } })) > 0);

export const insertBranch = (branch: BranchValues) => inBranches("branch_insert_failed", async () => {
  await prisma.branch.create({ data: { ...branch, isMain: false } });
  return null;
});

export const updateBranch = ({ id, ...values }: BranchValues) => inBranches("branch_update_failed", async () => {
  await prisma.branch.update({ where: { id, companyId: getCompanyId() }, data: values });
  return null;
});
