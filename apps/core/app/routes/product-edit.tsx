import { redirect, type LoaderFunctionArgs } from "react-router";
import { requirePagePermission } from "@core/app/page-access";

export function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "products.manage");
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(/\/edit\/?$/, "");
  return redirect(url.pathname + url.search);
}
