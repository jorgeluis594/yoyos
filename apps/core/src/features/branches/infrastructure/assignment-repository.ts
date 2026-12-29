import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma } from "@core/src/shared/infrastructure/persistance";

// The only module that reads or writes the assignment tables, besides the read of a person's own places.

type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type AssignedPlaces = Readonly<{ branchIds: readonly string[]; warehouseIds: readonly string[] }>;
export type PlaceCatalog = Readonly<{
  branches: readonly Readonly<{ id: string; name: string; isMain: boolean }>[];
  warehouses: readonly Readonly<{ id: string; name: string }>[];
}>;

async function assignments<T>(event: string, companyId: CompanyId, work: () => Promise<T>): Promise<Result<T, Unavailable>> {
  try { return ok(await work()); }
  catch (cause) {
    log.error({ event, companyId, err: cause }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the assignments" });
  }
}

/** The places of the business and who has which. Joins the active transaction. */
export const readTeamPlaces = (companyId: CompanyId) => assignments("team_places_read_failed", companyId, async () => {
  const branches = await prisma.branch.findMany({ where: { companyId }, select: { id: true, name: true, isMain: true },
    orderBy: [{ isMain: "desc" }, { createdAt: "asc" }, { id: "asc" }] });
  const warehouses = await prisma.warehouse.findMany({ where: { companyId }, select: { id: true, name: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const ofBranches = await prisma.branchAssignment.findMany({ where: { companyId }, select: { userId: true, branchId: true } });
  const ofWarehouses = await prisma.warehouseAssignment.findMany({ where: { companyId }, select: { userId: true, warehouseId: true } });
  const byUser = new Map<UserId, { branchIds: string[]; warehouseIds: string[] }>();
  const of = (userId: string) => {
    const found = byUser.get(userId as UserId) ?? { branchIds: [], warehouseIds: [] };
    byUser.set(userId as UserId, found);
    return found;
  };
  for (const row of ofBranches) of(row.userId).branchIds.push(row.branchId);
  for (const row of ofWarehouses) of(row.userId).warehouseIds.push(row.warehouseId);
  return { catalog: { branches, warehouses } satisfies PlaceCatalog, assignments: byUser as ReadonlyMap<UserId, AssignedPlaces> };
});

/** The people assigned to one branch. */
export const listBranchSellerIds = (companyId: CompanyId, branchId: string) => assignments("branch_sellers_read_failed", companyId, async () =>
  new Set((await prisma.branchAssignment.findMany({ where: { companyId, branchId }, select: { userId: true } })).map((row) => row.userId)));

/** Leaves the person with exactly these places. Run it inside the transaction of the change. */
export const replaceAssignments = (companyId: CompanyId, userId: UserId, places: AssignedPlaces) =>
  assignments("assignments_replace_failed", companyId, async () => {
    await prisma.branchAssignment.deleteMany({ where: { companyId, userId } });
    await prisma.warehouseAssignment.deleteMany({ where: { companyId, userId } });
    if (places.branchIds.length) await prisma.branchAssignment.createMany({ data: places.branchIds.map((branchId) => ({ companyId, userId, branchId })) });
    if (places.warehouseIds.length) await prisma.warehouseAssignment.createMany({ data: places.warehouseIds.map((warehouseId) => ({ companyId, userId, warehouseId })) });
    return null;
  });

/** For people whose accounts are being erased: they keep no place. Run it inside the transaction of the erasure. */
export const removeAssignments = (companyId: CompanyId, userIds: readonly UserId[]) => assignments("assignments_remove_failed", companyId, async () => {
  const where = { companyId, userId: { in: [...userIds] } };
  await prisma.branchAssignment.deleteMany({ where });
  await prisma.warehouseAssignment.deleteMany({ where });
  return null;
});
