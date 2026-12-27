import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { countryCurrencies, isCountry } from "@shared/country";
import type { CompanyId, UserId } from "@shared/identity";
import { privateUserContext } from "@core/app/private-user-context";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { cashRegister } from "@core/src/features/cash-register/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { isPlaceRefusal, reportPlaceRefused } from "@core/src/features/branches/presentation/place-refused";
import type { ExpenseId } from "@core/src/features/cash-register/domain/expense";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { closedShiftJson, refusalDetails, registerStateJson, registerStatuses, type RegisterRefusal } from "@core/src/features/cash-register/presentation/register-json";
import { cashRegisterActionSchema, cashRegisterErrorSchema } from "@core/src/features/cash-register/presentation/schemas";
import { closedShiftResponseSchema, expenseResponseSchema, openShiftResponseSchema } from "@shared/contracts/cash-register";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
export const headers = () => noStore;

const refusal = (error: RegisterRefusal): Response => Response.json(cashRegisterErrorSchema.parse({ error: refusalDetails(error) }), { status: registerStatuses[error.code], headers: noStore });
const answer = (body: unknown) => Response.json(body, { headers: noStore });

function accessOf(context: ActionFunctionArgs["context"]) {
  const { company, user, permissions, features } = context.get(privateUserContext);
  const country: unknown = company.country;
  return isCountry(country) ? { companyId: company.id as CompanyId, userId: user.id as UserId, currency: countryCurrencies[country], permissions, features } : null;
}
/** A refusal for the branch is logged with who was held back. */
function refused(error: RegisterRefusal, access: Readonly<{ companyId: CompanyId; userId: UserId }>, operation: string): Response {
  if (isPlaceRefusal(error.code)) reportPlaceRefused({ companyId: access.companyId, userId: access.userId, operation, code: error.code, readsBranches: true });
  return refusal(error);
}
const unknownCountry = () => refusal({ code: "INVALID_STORED_DATA", message: "Unknown company country" });

/** The register as it stands, or with `shiftId` the summary of one closed shift. */
export async function loader({ context, request }: LoaderFunctionArgs) {
  const forbidden = resourceRefusal(context, "orders.sell", inStoreSalesFeature);
  if (forbidden) return forbidden;
  const access = accessOf(context);
  if (!access) return unknownCountry();
  const shiftId = new URL(request.url).searchParams.get("shiftId");
  if (shiftId !== null) {
    if (!z.uuid().safeParse(shiftId).success) return refusal({ code: "INVALID_REQUEST" });
    // Only the person who just closed reads a shift here; earlier shifts have their own pages.
    const found = await cashRegister.readShift({ shiftId: shiftId as RegisterShiftId }, { ...access, mayReviewShifts: false });
    return found.success ? answer(closedShiftResponseSchema.parse({ shift: closedShiftJson(found.data) })) : refusal(found.error);
  }
  const branch = z.uuid().nullable().safeParse(new URL(request.url).searchParams.get("branch"));
  if (!branch.success) return refusal({ code: "INVALID_REQUEST" });
  const state = await cashRegister.readRegister(branch.data as BranchId | null, access);
  if (!state.success) return refused(state.error, access, "read_register");
  return answer(registerStateJson(state.data));
}

export async function action({ context, request }: ActionFunctionArgs) {
  const input = cashRegisterActionSchema.safeParse(await request.json().catch(() => null));
  // Voiding an expense is the administrator's, like voiding a payment; anything else, a body that says nothing included, is selling.
  const forbidden = resourceRefusal(context, input.data?.intent === "void_expense" ? "payments.void" : "orders.sell", inStoreSalesFeature);
  if (forbidden) return forbidden;
  if (!input.success) return refusal({ code: "INVALID_REQUEST" });
  const access = accessOf(context);
  if (!access) return unknownCountry();
  const action = input.data;
  switch (action.intent) {
    case "open": {
      const opened = await cashRegister.openRegister({ shiftId: action.shiftId as RegisterShiftId, openingAmount: action.openingAmount,
        branchId: action.branchId as BranchId | undefined ?? null }, access);
      if (!opened.success) return refused(opened.error, access, "open_register");
      const { id, openingAmount, openedAt } = opened.data;
      return answer(openShiftResponseSchema.parse({ shift: { id, openingAmount, openedAt: openedAt.toISOString() } }));
    }
    case "expense": {
      const recorded = await cashRegister.recordExpense({ expenseId: action.expenseId as ExpenseId, shiftId: action.shiftId as RegisterShiftId, amount: action.amount, motive: action.motive }, access);
      return recorded.success ? answer(expenseResponseSchema.parse({ expenseId: recorded.data.id })) : refused(recorded.error, access, "record_expense");
    }
    case "void_expense": {
      const voided = await cashRegister.voidExpense({ expenseId: action.expenseId as ExpenseId }, access);
      return voided.success ? answer(expenseResponseSchema.parse({ expenseId: voided.data.id })) : refused(voided.error, access, "void_expense");
    }
    case "close": {
      const closed = await cashRegister.closeRegister({ shiftId: action.shiftId as RegisterShiftId, countedAmount: action.countedAmount, expectedCash: action.expectedCash }, access);
      return closed.success ? answer(closedShiftResponseSchema.parse({ shift: closedShiftJson(closed.data) })) : refused(closed.error, access, "close_register");
    }
  }
}
