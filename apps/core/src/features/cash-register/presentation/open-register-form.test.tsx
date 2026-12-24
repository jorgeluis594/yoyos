// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { OpenRegisterForm } from "@core/src/features/cash-register/presentation/open-register-form";
import { withQueries } from "@core/tests/render-with-queries";
import { serveRegister, type RegisterServer } from "@core/tests/register-server";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); });

async function mount(open: RegisterServer["open"]) {
  serveRegister({ open } as RegisterServer);
  const onOpened = vi.fn();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><OpenRegisterForm onOpened={onOpened} onInDoubt={() => {}} /></I18nextProvider>)));
  return { onOpened };
}
async function openWith(amount: string) {
  const input = container.querySelector("input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, amount); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
}
const opened = (openingAmount: number) => ({ kind: "ok" as const, body: { shift: { id: "00000000-0000-4000-8000-000000000001", openingAmount: { amount: openingAmount, currency: "PEN" as const }, openedAt: "2026-12-22T14:00:00.000Z" } } });

test("the opening form accepts zero and refuses a negative amount", async () => {
  const open = vi.fn(async (input: { openingAmount: number }) => opened(input.openingAmount));
  const { onOpened } = await mount(open);
  await openWith("-5");
  expect(container.textContent).toContain("Escribe un importe de 0 o más, con hasta 2 decimales.");
  expect(open).not.toHaveBeenCalled();
  await openWith("0");
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ openingAmount: 0 }));
  expect(onOpened).toHaveBeenCalledTimes(1);
});

test("the opening form says who opened the register first", async () => {
  await mount(async () => ({ kind: "refused", error: { code: "SHIFT_ALREADY_OPEN", openedByName: "Ana", openedAt: "2026-12-22T14:00:00.000Z", openingAmount: { amount: 50, currency: "PEN" } } }));
  await openWith("80");
  const alert = container.querySelector('[data-slot="alert"]')!.textContent!.replace(/\s/g, " ");
  for (const said of ["Ana", "9:00", "50.00"]) expect(alert).toContain(said);
});

test("an opening whose id was already closed is retried with a new one", async () => {
  const open = vi.fn<RegisterServer["open"]>(async () => ({ kind: "refused", error: { code: "SHIFT_ALREADY_CLOSED" } }));
  await mount(open);
  await openWith("50");
  expect(container.textContent).toContain("La caja de ese intento ya se cerró. Vuelve a abrirla.");
  await openWith("50");
  expect(open.mock.calls[1]![0].shiftId).not.toBe(open.mock.calls[0]![0].shiftId);
});
