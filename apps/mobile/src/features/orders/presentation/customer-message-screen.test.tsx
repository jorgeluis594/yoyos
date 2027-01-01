import { cleanup, fireEvent, render, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import type { CustomerMessageResponse } from "@shared/contracts/seller-notices";
import { CustomerMessageScreen } from "@mobile/features/orders/presentation/customer-message-screen";
import { createSellerNoticeApi } from "@mobile/features/notifications/infrastructure/seller-notice-api";
import { createApiClient } from "@mobile/shared/infrastructure/api-client";
import i18n from "@mobile/i18n";

const orderId = "9d3b1f7a-1c52-4c2e-bb0f-2f5d2f3b8a10";
const message: CustomerMessageResponse = { version: 1, buyer: { name: "Carla Ríos", phone: "+51988111222", username: null },
  sentAt: new Date().toISOString(), content: "photo", latestOrder: { id: orderId, number: 1042 } };

beforeEach(() => i18n.changeLanguage("es"));
afterEach(cleanup);

test("the customer message shows who wrote, when and the latest order", async () => {
  const onOpenOrder = jest.fn();
  const load = async () => ok(message);
  const screen = render(<CustomerMessageScreen load={load} onBack={() => undefined} onOpenOrder={onOpenOrder} />);
  await waitFor(() => expect(screen.getByText("Carla Ríos · +51 988 111 222")).toBeTruthy());
  expect(screen.getByText(/^Hoy, .+ · foto$/)).toBeTruthy();
  expect(screen.getByText("Contesta desde WhatsApp Business.")).toBeTruthy();
  expect(screen.getByText("Copiar número")).toBeTruthy();
  fireEvent.press(screen.getByText("Ver pedido #1042"));
  expect(onOpenOrder).toHaveBeenCalledWith(orderId);
});

test("a buyer without number shows the username and no copy action", async () => {
  const load = async () => ok({ ...message, buyer: { name: null, phone: null, username: "carla.rios" }, latestOrder: null });
  const screen = render(<CustomerMessageScreen load={load} onBack={() => undefined} onOpenOrder={() => undefined} />);
  await waitFor(() => expect(screen.getByText("@carla.rios")).toBeTruthy());
  expect(screen.queryByText("Copiar número")).toBeNull();
  expect(screen.queryByText(/Ver pedido/)).toBeNull();
});

test("a customer message that no longer exists says so", async () => {
  const api = createSellerNoticeApi(createApiClient(
    { getToken: async () => ok("token"), renewToken: async () => ok("token"), generation: () => 0 },
    async () => new Response(JSON.stringify({ code: "CUSTOMER_MESSAGE_NOT_FOUND", error: "Message not found" }), { status: 404 }),
  ));
  const load = () => api.findCustomerMessage("7c9e6679-7425-40de-944b-e07fc1f90ae7");
  const screen = render(<CustomerMessageScreen load={load} onBack={() => undefined} onOpenOrder={() => undefined} />);
  await waitFor(() => expect(screen.getByText("Este mensaje ya no está disponible.")).toBeTruthy());
  expect(screen.queryByText("Reintentar")).toBeNull();
});

test("a failed load offers to retry", async () => {
  const load = jest.fn().mockResolvedValueOnce(err({ code: "SERVICE_UNAVAILABLE", message: "down" })).mockResolvedValue(ok(message));
  const screen = render(<CustomerMessageScreen load={load} onBack={() => undefined} onOpenOrder={() => undefined} />);
  await waitFor(() => expect(screen.getByText("No pudimos cargar el mensaje.")).toBeTruthy());
  fireEvent.press(screen.getByText("Reintentar"));
  await waitFor(() => expect(screen.getByText("Carla Ríos · +51 988 111 222")).toBeTruthy());
});
