// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { expect, test } from "vitest";
import resources from "@core/app/locales";
import { OrderLabelSelectionBar } from "@core/src/features/orders/presentation/order-label-selection-bar";
import { emptySelection, summarizeSelection, togglePage, type SelectedOrder } from "@core/src/features/orders/presentation/order-label-selection";
import { CourierUploadButton } from "@core/src/features/courier-upload-files/presentation/courier-upload-button";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const order = (number: number, deliveryMethod: SelectedOrder["deliveryMethod"] = "home", status: SelectedOrder["status"] = "active"): SelectedOrder =>
  ({ id: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`, number, deliveryMethod, status });
const summary = (orders: SelectedOrder[]) => summarizeSelection(togglePage(emptySelection, orders));
const instance = async (lng: "es" | "pt") => { const i18n = createInstance(); await i18n.use(initReactI18next).init({ lng, resources }); return i18n; };

const formats = [{ id: "shalom", name: "Shalom" }, { id: "olva", name: "Olva" }];

async function mountBar(count: number, withFormats: boolean) {
  const bar = summary(Array.from({ length: count }, (_, index) => order(index + 1)));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(<I18nextProvider i18n={await instance("es")}>
    <OrderLabelSelectionBar summary={bar} onClear={() => undefined} onPrint={() => undefined}
      extraAction={<CourierUploadButton orderIds={bar.ids} formats={withFormats ? formats : []} />} /></I18nextProvider>));
  const find = (text: string) => [...container.querySelectorAll("button")].find((item) => item.textContent?.startsWith(text));
  return { container, find, cleanup: () => { act(() => root.unmount()); container.remove(); } };
}

test("export button is enabled with 150 selected while label printing is disabled", async () => {
  const { container, find, cleanup } = await mountBar(150, true);

  expect(container.textContent).toContain("Puedes imprimir hasta 100 rótulos a la vez");
  expect(find("Imprimir rótulos")!.disabled).toBe(true);
  expect(find("Exportar Excel")!.disabled).toBe(false);
  expect(container.textContent).not.toContain("Máximo 200 pedidos");
  cleanup();
});

test("export button is disabled with the 200 hint above 200 selected", async () => {
  const { container, find, cleanup } = await mountBar(201, true);

  expect(find("Exportar Excel")!.disabled).toBe(true);
  expect(container.textContent).toContain("Máximo 200 pedidos");
  cleanup();
});

test("bar renders no export button when the list has no formats", async () => {
  const { container, find, cleanup } = await mountBar(3, false);

  expect(find("Exportar Excel")).toBeUndefined();
  expect(find("Imprimir rótulos")!.disabled).toBe(false);
  expect(container.textContent).not.toContain("Máximo 200 pedidos");
  cleanup();
});
