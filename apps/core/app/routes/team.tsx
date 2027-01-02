import { useLoaderData, type LoaderFunctionArgs } from "react-router";
import { requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { SellerCapCard } from "@core/src/features/discounts/presentation/seller-cap-card";
import { TeamScreen } from "@core/src/features/team/presentation/team-screen";

export function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "team.manage");
  return { store: context.get(privateUserContext).company.name };
}

// The team is read by the browser from /api/team.
export default function Team() {
  const { store } = useLoaderData<typeof loader>();
  return <TeamScreen store={store} sellerCap={<SellerCapCard />} />;
}
