import Screen from "@/features/products/presentation/options-screen";
import { RequirePermission } from "@mobile/features/users/presentation/use-can";

export default function NewProductOptionsRoute() {
  return <RequirePermission permission="products.manage" fallback="/products"><Screen /></RequirePermission>;
}
