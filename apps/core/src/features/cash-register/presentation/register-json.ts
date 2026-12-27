/** What the web page routes and the app's `/api` routes of «Caja» share: bodies and statuses. Each keeps its envelope. */
import { closedShiftSchema, registerStateSchema, shiftListSchema, type ClosedShiftJson, type RegisterStateJson, type ShiftListJson } from "@shared/contracts/cash-register";
import type { BranchRefusal } from "@core/src/features/branches/domain/workplaces";
import type { CloseRegisterError } from "@core/src/features/cash-register/application/close-register";
import type { RecordExpenseError, VoidExpenseError } from "@core/src/features/cash-register/application/expenses";
import type { OpenRegisterError } from "@core/src/features/cash-register/application/open-register";
import type { ReadShiftError } from "@core/src/features/cash-register/application/read-shifts";
import { shiftsPageSize } from "@core/src/features/cash-register/application/read-shifts";
import type { cashRegister } from "@core/src/features/cash-register/composition";
import type { ClosedShift } from "@core/src/features/cash-register/domain/register-shift";

export const registerStatuses = {
  INVALID_REQUEST: 400, INVALID_AMOUNT: 400, INVALID_EXPENSE: 400,
  SHIFT_NOT_FOUND: 404, EXPENSE_NOT_FOUND: 404,
  SHIFT_ALREADY_OPEN: 409, SHIFT_ALREADY_CLOSED: 409, SHIFT_CLOSED: 409, EXPECTED_CASH_CHANGED: 409, EXPENSE_ID_CONFLICT: 409,
  PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 500,
  BRANCH_NOT_ALLOWED: 409, BRANCH_REQUIRED: 400,
} as const;

export type RegisterRefusal = BranchRefusal | OpenRegisterError | RecordExpenseError | VoidExpenseError | CloseRegisterError | ReadShiftError | Readonly<{ code: "INVALID_REQUEST" }>;

/** The code of a refusal with what the screen says about it, and nothing else of the error. */
export function refusalDetails(error: RegisterRefusal) {
  switch (error.code) {
    case "SHIFT_ALREADY_OPEN": return { code: error.code, openedByName: error.openedByName, openedAt: error.openedAt.toISOString(), openingAmount: error.openingAmount };
    case "EXPECTED_CASH_CHANGED": return { code: error.code, expectedCash: error.expectedCash };
    case "SHIFT_ALREADY_CLOSED": return { code: error.code, ...("closedByName" in error ? { closedByName: error.closedByName } : {}) };
    default: return { code: error.code };
  }
}

/** `JSON` turns the dates into ISO text. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** What a client receives of a closed shift. */
export const closedShiftJson = ({ id, openedAt, openedByName, closedAt, closedByName, countedAmount, difference, summary }: ClosedShift): ClosedShiftJson =>
  closedShiftSchema.parse(plain({ id, openedAt, openedByName, closedAt, closedByName, countedAmount, difference, summary }));

type State = Extract<Awaited<ReturnType<typeof cashRegister.readRegister>>, { success: true }>["data"];
export function registerStateJson(state: State): RegisterStateJson {
  if (state.status === "closed") return registerStateSchema.parse(state);
  const { shift: { id, openingAmount, openedAt, openedByName }, summary } = state;
  return registerStateSchema.parse(plain({ status: "open", shift: { id, openingAmount, openedAt, openedByName }, summary }));
}

type ShiftPage = Extract<Awaited<ReturnType<typeof cashRegister.listShifts>>, { success: true }>["data"];
export const shiftListJson = ({ shifts, page, total }: ShiftPage): ShiftListJson =>
  shiftListSchema.parse(plain({ page, total, pageSize: shiftsPageSize,
    shifts: shifts.map(({ id, branch, openedAt, openedByName, closedAt, closedByName, soldAmount, difference }) => ({ id, branch, openedAt, openedByName, closedAt, closedByName, soldAmount, difference })) }));
