import OrderDetailScreen from "@mobile/features/orders/presentation/order-detail-screen";
import { OrderResultProvider } from "@mobile/features/orders/presentation/order-result";

/** **Ver pedido** opens on top of the charged sale, so back returns to it. */
export default function InStoreSaleOrder() {
  return <OrderResultProvider><OrderDetailScreen /></OrderResultProvider>;
}
