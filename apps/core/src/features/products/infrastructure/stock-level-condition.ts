import { Prisma } from "@prisma/client";
import { lowStockThreshold, type StockLevel } from "@core/src/features/products/domain/stock-level";

/** The SQL form of `stockLevelOf` for one variant's stock row, aliased `s`. */
export function atStockLevel(level: Exclude<StockLevel, "available">, threshold = lowStockThreshold): Prisma.Sql {
  return level === "sold_out" ? Prisma.sql`s.quantity = 0` : Prisma.sql`s.quantity BETWEEN 1 AND ${threshold}`;
}
