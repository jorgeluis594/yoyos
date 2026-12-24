import { Prisma } from "@prisma/client";

/** Unconfirmed catalog orders do not exist for the seller; the order table is aliased `o`. */
export const visibleOrder = Prisma.sql`NOT (o."fromCatalog" AND o."checkoutConfirmedAt" IS NULL)`;

/** Narrows a sales read to the orders of one branch, or to nothing more without one; the order table is aliased `o`. */
export const ofBranch = (branchId: string | undefined) => (branchId === undefined ? Prisma.empty : Prisma.sql`AND o."branchId" = ${branchId}::uuid`);
