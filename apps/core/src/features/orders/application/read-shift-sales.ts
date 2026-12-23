import type { Result } from "@shared/result";
import type { RegisterShiftId } from "@core/src/features/orders/domain/order";
import type { ShiftSale } from "@core/src/features/orders/domain/shift-sale";

export type ShiftSalesFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** Oldest payment first, so the last row of a method carries its newest copied name. */
export type ReadShiftSales = (shiftId: RegisterShiftId) => Promise<Result<readonly ShiftSale[], ShiftSalesFailure>>;
