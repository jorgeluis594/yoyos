import { useLoaderData, type LoaderFunctionArgs } from "react-router";
import { requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { companyPath } from "@core/app/locale";
import { branchesFeature } from "@core/src/features/business-features/composition";
import { BranchesScreen } from "@core/src/features/branches/presentation/branches-screen";

export function loader({ context, request }: LoaderFunctionArgs) {
  requirePagePermission(context, "branches.manage");
  requirePageFeature(context, branchesFeature);
  return { adjustmentPath: companyPath(new URL(request.url).pathname, context.get(privateUserContext).company.country, "/products/stock-movements/new") };
}

// The places are read by the browser from /api/places.
export default function Branches() {
  const { adjustmentPath } = useLoaderData<typeof loader>();
  return <BranchesScreen adjustmentPath={adjustmentPath} />;
}
