import Screen from "@/features/products/presentation/variants-screen";
import { RequirePermission } from "@mobile/features/users/presentation/use-can";

export default function NewProductVariantsRoute() {
  return <RequirePermission permission="products.manage" fallback="/products"><Screen /></RequirePermission>;
}
