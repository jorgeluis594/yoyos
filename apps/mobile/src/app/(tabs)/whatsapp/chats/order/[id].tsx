import OrderDetailScreen from "@mobile/features/orders/presentation/order-detail-screen";
import { OrderResultProvider } from "@mobile/features/orders/presentation/order-result";

/** The order opens on top of the chat, inside the WhatsApp tab, so back returns to the chat where it was. */
export default function ChatOrder() {
  return <OrderResultProvider><OrderDetailScreen /></OrderResultProvider>;
}
