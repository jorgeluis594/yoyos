import type { ActionFunctionArgs } from "react-router";
import { countryCurrencies, isCountry } from "@shared/country";
import type { CompanyId, UserId } from "@shared/identity";
import { privateUserContext } from "@core/app/private-user-context";
import { cashRegister } from "@core/src/features/cash-register/composition";
import type { OpenRegisterError } from "@core/src/features/cash-register/application/open-register";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { cashRegisterActionSchema, cashRegisterErrorSchema, openShiftResponseSchema } from "@core/src/features/cash-register/presentation/schemas";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
export const headers = () => noStore;

const statuses = { INVALID_AMOUNT: 400, SHIFT_ALREADY_OPEN: 409, PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 500 } as const;

function refusal(error: OpenRegisterError | Readonly<{ code: "INVALID_REQUEST" }>): Response {
  const body = error.code === "SHIFT_ALREADY_OPEN"
    ? { code: error.code, openedByName: error.openedByName, openedAt: error.openedAt.toISOString(), openingAmount: error.openingAmount }
    : { code: error.code };
  return Response.json(cashRegisterErrorSchema.parse({ error: body }), { status: error.code === "INVALID_REQUEST" ? 400 : statuses[error.code], headers: noStore });
}

export async function action({ context, request }: ActionFunctionArgs) {
  const input = cashRegisterActionSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return refusal({ code: "INVALID_REQUEST" });
  const { company, user } = context.get(privateUserContext);
  const country: unknown = company.country;
  if (!isCountry(country)) return refusal({ code: "INVALID_STORED_DATA", message: "Unknown company country" });
  const opened = await cashRegister.openRegister({ shiftId: input.data.shiftId as RegisterShiftId, openingAmount: input.data.openingAmount },
    { companyId: company.id as CompanyId, userId: user.id as UserId, currency: countryCurrencies[country] });
  if (!opened.success) return refusal(opened.error);
  const { id, openingAmount, openedAt } = opened.data;
  return Response.json(openShiftResponseSchema.parse({ shift: { id, openingAmount, openedAt: openedAt.toISOString() } }), { headers: noStore });
}
