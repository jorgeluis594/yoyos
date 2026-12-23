import type { ClosedShift } from "@core/src/features/cash-register/domain/register-shift";
import { closedShiftSchema, type ClosedShiftJson } from "@core/src/features/cash-register/presentation/schemas";

/** What the web receives of a closed shift; `JSON` turns the dates into ISO text. */
export const closedShiftJson = ({ id, openedAt, openedByName, closedAt, closedByName, countedAmount, difference, summary }: ClosedShift): ClosedShiftJson =>
  closedShiftSchema.parse(JSON.parse(JSON.stringify({ id, openedAt, openedByName, closedAt, closedByName, countedAmount, difference, summary })));
