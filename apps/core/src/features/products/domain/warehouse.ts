export type WarehouseId = string & { readonly __brand: "WarehouseId" };

/** The warehouses whose quantities a stock read adds up; empty reads as 0. */
export type StockScope = readonly WarehouseId[];

/** The one name the migration and the job write; screens show it as stored, so it is not translated. */
export const mainWarehouseName = "Principal";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseWarehouseId(input: string): WarehouseId | null {
  return uuidPattern.test(input) ? (input as WarehouseId) : null;
}
