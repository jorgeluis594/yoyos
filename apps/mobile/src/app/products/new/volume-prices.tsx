import Screen from "@/features/products/presentation/volume-prices-screen";
import { RequirePermission } from "@mobile/features/users/presentation/use-can";

export default function NewProductVolumePricesRoute() {
  return <RequirePermission permission="products.manage" fallback="/products"><Screen /></RequirePermission>;
}
