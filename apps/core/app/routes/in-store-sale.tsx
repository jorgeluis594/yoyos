import { useLoaderData, type LoaderFunctionArgs } from "react-router";
import { countryCurrencies, type Country } from "@shared/country";
import { companyPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { OpenRegisterForm } from "@core/src/features/cash-register/presentation/open-register-form";
import { readPaymentMethods } from "@core/src/features/orders/presentation/use-payment-methods";
import { InStoreSaleScreen, type OpeningHandlers, type RegisterState } from "@core/src/features/in-store-sales/presentation/in-store-sale-screen";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
export const headers = () => noStore;

export async function loader({ request, context }: LoaderFunctionArgs) {
  const { company, user } = context.get(privateUserContext);
  const found = await cashRegister.findOpenShift();
  // A failed read is its own state: it is never shown as a closed register.
  const register: RegisterState = !found.success ? { kind: "unavailable" } : found.data ? { kind: "open", shiftId: found.data.id } : { kind: "closed" };
  const path = new URL(request.url).pathname;
  const link = (to: string) => companyPath(path, company.country, to);
  return { register, person: { id: user.id, name: user.name }, currency: countryCurrencies[company.country as Country],
    // Every user configures the store until roles are connected (in-store sale, last wave).
    canConfigure: true, links: { paymentSettings: link("/settings/payments"), orders: link("/orders") } };
}

const openRegisterForm = (handlers: OpeningHandlers) => <OpenRegisterForm {...handlers} />;
const readMethods = () => readPaymentMethods();

export default function InStoreSale() {
  return <InStoreSaleScreen {...useLoaderData<typeof loader>()} openRegisterForm={openRegisterForm} readPaymentMethods={readMethods} />;
}
