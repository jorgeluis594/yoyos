import Screen from "@/features/products/presentation/create-product-screen";
import { RequirePermission } from "@mobile/features/users/presentation/use-can";

export default function NewProductRoute() {
  return <RequirePermission permission="products.manage" fallback="/products"><Screen /></RequirePermission>;
}
