import express, { type Request, type Response } from "express";
import { z } from "zod";
import { closedShiftResponseSchema, closeShiftRequestSchema, expenseResponseSchema, openShiftRequestSchema, openShiftResponseSchema,
  recordExpenseRequestSchema, registerRefusalSchema } from "@shared/contracts/cash-register";
import { countryCurrencies, isCountry } from "@shared/country";
import type { CompanyId, UserId } from "@shared/identity";
import { apiRefusal, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { sendParsed } from "@core/src/shared/presentation/in-store-api";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { isPlaceRefusal, reportPlaceRefused } from "@core/src/features/branches/http-composition";
import { inStoreSalesFeature } from "@core/src/features/business-features/composition";
import { requireApiFeature } from "@core/src/features/business-features/http-composition";
import { cashRegister } from "@core/src/features/cash-register/composition";
import type { ExpenseId } from "@core/src/features/cash-register/domain/expense";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { closedShiftJson, refusalDetails, registerStateJson, registerStatuses, shiftListJson, type RegisterRefusal } from "@core/src/features/cash-register/presentation/register-json";

/** «Caja» for the app: the use cases the web runs, over the Bearer session. */
export const cashRegisterRoutes = express.Router();
cashRegisterRoutes.use(requireApiFeature(inStoreSalesFeature));

type Locals = Response<unknown, PrivateLocals>;
type Access = Readonly<{ companyId: CompanyId; userId: UserId }>;

function accessOf(response: Locals) {
  const { company, user, permissions, features } = response.locals.auth;
  const country: unknown = company.country;
  return isCountry(country) ? { companyId: company.id as CompanyId, userId: user.id as UserId, currency: countryCurrencies[country], permissions, features } : null;
}

function refusal(response: Locals, error: RegisterRefusal) {
  return apiRefusal(response, registerStatuses[error.code], registerRefusalSchema.parse(refusalDetails(error)), "message" in error ? error.message : error.code);
}
/** A refusal for the branch is logged with who was held back. */
function refused(response: Locals, error: RegisterRefusal, access: Access, operation: string) {
  if (isPlaceRefusal(error.code)) reportPlaceRefused({ companyId: access.companyId, userId: access.userId, operation, code: error.code, readsBranches: true });
  return refusal(response, error);
}
const invalid = (response: Locals) => refusal(response, { code: "INVALID_REQUEST" });
const unknownCountry = (response: Locals) => refusal(response, { code: "INVALID_STORED_DATA", message: "Unknown company country" });

const id = z.uuid();
const branchQuery = z.uuid().nullable();

cashRegisterRoutes.get("/register", requireApiPermission("orders.sell"), async (request, response: Locals) => {
  const access = accessOf(response);
  if (!access) return unknownCountry(response);
  const branch = branchQuery.safeParse(request.query.branchId ?? null);
  if (!branch.success) return invalid(response);
  const state = await cashRegister.readRegister(branch.data as BranchId | null, access);
  if (!state.success) return refused(response, state.error, access, "read_register");
  return sendParsed(response, "cash_register_state", () => registerStateJson(state.data));
});

cashRegisterRoutes.post("/shifts", requireApiPermission("orders.sell"), async (request, response: Locals) => {
  const access = accessOf(response);
  if (!access) return unknownCountry(response);
  const input = openShiftRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  const opened = await cashRegister.openRegister({ shiftId: input.data.shiftId as RegisterShiftId, openingAmount: input.data.openingAmount,
    branchId: input.data.branchId as BranchId | undefined ?? null }, access);
  if (!opened.success) return refused(response, opened.error, access, "open_register");
  const { id: shiftId, openingAmount, openedAt } = opened.data;
  return sendParsed(response, "cash_register_open", () => openShiftResponseSchema.parse({ shift: { id: shiftId, openingAmount, openedAt: openedAt.toISOString() } }));
});

cashRegisterRoutes.get("/shifts", requireApiPermission("payments.void"), async (request, response: Locals) => {
  const access = accessOf(response);
  if (!access) return unknownCountry(response);
  const query = z.object({ page: z.string().regex(/^[1-9]\d{0,5}$/).default("1"), branchId: branchQuery.default(null) }).safeParse(request.query);
  if (!query.success) return invalid(response);
  const listed = await cashRegister.listShifts({ page: Number(query.data.page), branchId: query.data.branchId as BranchId | null }, access);
  if (!listed.success) return refused(response, listed.error, access, "list_shifts");
  return sendParsed(response, "cash_register_shifts", () => shiftListJson(listed.data));
});

cashRegisterRoutes.get("/shifts/:shiftId", requireApiPermission("orders.sell"), async (request: Request<{ shiftId: string }>, response: Locals) => {
  const access = accessOf(response);
  if (!access) return unknownCountry(response);
  const shiftId = id.safeParse(request.params.shiftId);
  if (!shiftId.success) return refusal(response, { code: "SHIFT_NOT_FOUND", message: "Shift not found" });
  // Without the permission to review shifts, a person reads only the one they just closed.
  const found = await cashRegister.readShift({ shiftId: shiftId.data as RegisterShiftId }, { ...access, mayReviewShifts: access.permissions.includes("payments.void") });
  if (!found.success) return refused(response, found.error, access, "read_shift");
  return sendParsed(response, "cash_register_shift", () => closedShiftResponseSchema.parse({ shift: closedShiftJson(found.data) }));
});

cashRegisterRoutes.post("/shifts/:shiftId/expenses", requireApiPermission("orders.sell"), async (request: Request<{ shiftId: string }>, response: Locals) => {
  const access = accessOf(response);
  if (!access) return unknownCountry(response);
  const shiftId = id.safeParse(request.params.shiftId);
  const input = recordExpenseRequestSchema.safeParse(request.body);
  if (!shiftId.success || !input.success) return invalid(response);
  const recorded = await cashRegister.recordExpense({ expenseId: input.data.expenseId as ExpenseId, shiftId: shiftId.data as RegisterShiftId,
    amount: input.data.amount, motive: input.data.motive }, access);
  if (!recorded.success) return refused(response, recorded.error, access, "record_expense");
  return sendParsed(response, "cash_register_expense", () => expenseResponseSchema.parse({ expenseId: recorded.data.id }));
});

cashRegisterRoutes.post("/shifts/:shiftId/close", requireApiPermission("orders.sell"), async (request: Request<{ shiftId: string }>, response: Locals) => {
  const access = accessOf(response);
  if (!access) return unknownCountry(response);
  const shiftId = id.safeParse(request.params.shiftId);
  const input = closeShiftRequestSchema.safeParse(request.body);
  if (!shiftId.success || !input.success) return invalid(response);
  const closed = await cashRegister.closeRegister({ shiftId: shiftId.data as RegisterShiftId, ...input.data }, access, "app");
  if (!closed.success) return refused(response, closed.error, access, "close_register");
  return sendParsed(response, "cash_register_close", () => closedShiftResponseSchema.parse({ shift: closedShiftJson(closed.data) }));
});

cashRegisterRoutes.post("/expenses/:expenseId/void", requireApiPermission("payments.void"), async (request: Request<{ expenseId: string }>, response: Locals) => {
  const access = accessOf(response);
  if (!access) return unknownCountry(response);
  const expenseId = id.safeParse(request.params.expenseId);
  if (!expenseId.success) return refusal(response, { code: "EXPENSE_NOT_FOUND", message: "Expense not found" });
  const voided = await cashRegister.voidExpense({ expenseId: expenseId.data as ExpenseId }, access);
  if (!voided.success) return refused(response, voided.error, access, "void_expense");
  return sendParsed(response, "cash_register_void_expense", () => expenseResponseSchema.parse({ expenseId: voided.data.id }));
});
