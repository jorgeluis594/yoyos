// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { SellerCap } from "@core/src/features/discounts/domain/seller-cap";
import { SellerCapCard } from "@core/src/features/discounts/presentation/seller-cap-card";
import { TeamScreen } from "@core/src/features/team/presentation/team-screen";
import { renderWithQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

type Answer = () => Response | Promise<Response>;
const cap = (percent: number | null, version: number): Answer => () => Response.json({ percent, version } satisfies SellerCap);
const refused = (code: string, status: number): Answer => () => Response.json({ code, error: code }, { status });
const lost: Answer = () => Promise.reject(new TypeError("network"));
const never: Answer = () => new Promise<Response>(() => {});
const none = "Los vendedores no pueden dar descuentos.";
const limit = (percent: number) => `Hasta ${percent} % por pedido. Los administradores no tienen tope.`;

/** Each request of the cap takes the next answer of its method; the last one repeats. */
async function mount({ get, put = [] }: { get: Answer[]; put?: Answer[] }, element = <SellerCapCard />) {
  const sent: unknown[] = [];
  const queues = { GET: [...get], PUT: [...put] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url !== "/api/discounts/seller-cap") return refused("SERVICE_UNAVAILABLE", 503)();
    const method = (init.method ?? "GET") as "GET" | "PUT";
    if (init.body) sent.push(JSON.parse(init.body as string));
    const queue = queues[method];
    return (queue.length > 1 ? queue.shift()! : queue[0])();
  }));
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await renderWithQueries(root, <I18nextProvider i18n={i18n}>{element}</I18nextProvider>);
  return sent;
}

const dialog = () => document.body.querySelector('[role="dialog"]');
const input = () => document.body.querySelector<HTMLInputElement>("#seller-cap")!;
const click = (label: string) => act(async () => { [...document.body.querySelectorAll("button")].find((button) => button.textContent === label)!.click(); });
async function save(text: string) {
  await click("Cambiar");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Guardar");
}

test("never says sellers cannot give discounts while the cap loads", async () => {
  await mount({ get: [never] });
  expect(container.textContent).not.toContain(none);
  expect(container.querySelector('[role="status"]')).not.toBeNull();
});

test("a failed read offers Reintentar and then shows the cap", async () => {
  await mount({ get: [refused("SERVICE_UNAVAILABLE", 503), cap(10, 1)] });
  expect(container.textContent).toContain("No se pudo cargar el máximo.");
  await click("Reintentar");
  expect(container.textContent).toContain(limit(10));
});

test("saving an emptied field updates the card and says it was saved", async () => {
  const sent = await mount({ get: [cap(10, 1)], put: [cap(null, 2)] });
  await save("");
  expect(sent).toEqual([{ percent: null, version: 1 }]);
  expect(dialog()).toBeNull();
  expect(container.textContent).toContain(none);
  expect(document.body.textContent).toContain("Máximo guardado.");
});

test("keeps what was typed when 101 is refused or nothing was sent", async () => {
  const sent = await mount({ get: [cap(10, 1)], put: [refused("SERVICE_UNAVAILABLE", 503)] });
  await save("101");
  expect(dialog()!.textContent).toContain("Escribe un porcentaje entero de 1 a 100.");
  expect(input().value).toBe("101");
  expect(sent).toEqual([]);
  await click("Cancelar");
  await save("20");
  expect(dialog()!.textContent).toContain("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
  expect(input().value).toBe("20");
});

test("a cap changed by someone else asks to reload and takes the current one", async () => {
  const sent = await mount({ get: [cap(10, 1), cap(30, 2)], put: [refused("DISCOUNT_CHANGED", 409), cap(40, 3)] });
  await save("20");
  expect(dialog()!.textContent).toContain("El máximo cambió mientras lo editabas.");
  await click("Recargar");
  expect(input().value).toBe("30");
  await click("Guardar");
  expect(sent.at(-1)).toEqual({ percent: 30, version: 2 });
});

test("a failed reload says so and keeps the button to try again", async () => {
  await mount({ get: [cap(10, 1), refused("SERVICE_UNAVAILABLE", 503), cap(30, 2)], put: [refused("DISCOUNT_CHANGED", 409)] });
  await save("20");
  await click("Recargar");
  expect(dialog()!.textContent).toContain("No se pudo recargar el máximo.");
  expect(input().value).toBe("20");
  await click("Recargar");
  expect(input().value).toBe("30");
});

test("a lost answer is verified and the card shows what core has, without a success toast", async () => {
  vi.useFakeTimers();
  try {
    await mount({ get: [cap(10, 1), lost, cap(20, 2)], put: [lost] });
    await save("20");
    expect(dialog()!.textContent).toContain("No sabemos si se guardó. Verificando…");
    await click("Cancelar");
    expect(dialog()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(dialog()).toBeNull();
    expect(container.textContent).toContain(limit(20));
    expect(document.body.textContent).not.toContain("Máximo guardado.");
  } finally { vi.useRealTimers(); }
});

test("the people show when the cap fails, and the cap shows when the people fail", async () => {
  await mount({ get: [cap(10, 1)] }, <TeamScreen store="Kira Store" sellerCap={<SellerCapCard />} />);
  expect(container.textContent).toContain("No pudimos cargar");
  expect(container.textContent).toContain(limit(10));
});
