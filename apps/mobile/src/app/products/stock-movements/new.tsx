import Screen from "@/features/products/presentation/stock-adjustment-screen";
import { RequirePermission } from "@mobile/features/users/presentation/use-can";

export default function NewStockAdjustmentRoute() {
  return <RequirePermission permission="stock.adjust" fallback="/products/stock-movements"><Screen /></RequirePermission>;
}
