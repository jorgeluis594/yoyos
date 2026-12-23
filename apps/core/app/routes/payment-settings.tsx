import { useLoaderData, type LoaderFunctionArgs } from "react-router";
import { requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { PaymentMethodsScreen } from "@core/src/features/companies/presentation/payment-methods-screen";

export function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "settings.manage");
  // «Tarjeta» is offered to add only to a business that sells in store.
  return { cardsEnabled: context.get(privateUserContext).features.includes(inStoreSalesFeature) };
}

// The private layout checks the session; the list is read by the browser from /api/company/payment-methods.
export default function PaymentSettings() {
  return <PaymentMethodsScreen cardsEnabled={useLoaderData<typeof loader>().cardsEnabled} />;
}
