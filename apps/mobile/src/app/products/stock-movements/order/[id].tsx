import OrderDetailScreen from "@mobile/features/orders/presentation/order-detail-screen";
import { OrderResultProvider } from "@mobile/features/orders/presentation/order-result";

/** The order opens on top of the stock movements history so back returns to it with its filters and position. */
export default function StockMovementOrder() {
  return <OrderResultProvider><OrderDetailScreen /></OrderResultProvider>;
}
