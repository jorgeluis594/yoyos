// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@core/app/lib/query-client";
import { CashRegisterScreen } from "@core/src/features/cash-register/presentation/cash-register-screen";
import type { RegisterStateJson, ShiftSummaryJson } from "@core/src/features/cash-register/presentation/schemas";
import { withQueries } from "@core/tests/render-with-queries";
import { serveRegister, type RegisterServer } from "@core/tests/register-server";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const shiftId = "00000000-0000-4000-8000-000000000001";
const expense = { id: "00000000-0000-4000-8000-000000000009", amount: pen(15), motive: "Taxi", recordedByName: "Ana", recordedAt: "2026-12-22T15:00:00.000Z", voided: null };
const summary = (expected: number, expenses: ShiftSummaryJson["expenses"] = []): ShiftSummaryJson => ({ salesCount: 1, soldAmount: pen(89), byMethod: [], bySeller: [],
  cash: { opening: pen(50), received: pen(89), expenses: pen(0), expected: pen(expected) }, expenses });
const openState = (expected = 124, expenses: ShiftSummaryJson["expenses"] = []): RegisterStateJson =>
  ({ status: "open", shift: { id: shiftId, openingAmount: pen(50), openedAt: "2026-12-22T14:00:00.000Z", openedByName: "Ana" }, summary: summary(expected, expenses) });

function fakeClient(overrides: Partial<RegisterServer> = {}): RegisterServer {
  return { open: vi.fn(), read: vi.fn(async () => openState()), readShift: vi.fn(), recordExpense: vi.fn(), voidExpense: vi.fn(), close: vi.fn(), ...overrides };
}

async function mount(client: RegisterServer, permissions = { canVoidExpenses: true, mayReviewShifts: true },
  place: Readonly<{ branch?: Readonly<{ id: string; name: string }>; onBranchRefused?: () => void }> = {}) {
  serveRegister(client);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><MemoryRouter><CashRegisterScreen {...permissions} {...place} shiftsHref="/shifts" /></MemoryRouter></I18nextProvider>)));
  await settle();
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });

const text = () => document.body.textContent!.replace(/\s/g, " ");
const button = (name: string) => [...document.querySelectorAll("button")].filter((element) => element.textContent === name).at(-1)!;
const click = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
async function type(input: HTMLInputElement, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
const dialogInputs = () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')];

test("the closing dialog says how much is missing or left over", async () => {
  await mount(fakeClient());
  await click("Cerrar caja");
  const [counted] = dialogInputs();
  await type(counted!, "120");
  expect(text()).toContain("Faltan S/ 4.00");
  await type(counted!, "126,00");
  expect(text()).toContain("Sobran S/ 2.00");
  await type(counted!, "124");
  expect(text()).toContain("Cuadra");
});

test("the counted amount stays when the expected cash changed", async () => {
  const close = vi.fn(async () => ({ kind: "refused" as const, error: { code: "EXPECTED_CASH_CHANGED" as const, expectedCash: pen(213) } }));
  await mount(fakeClient({ close }));
  await click("Cerrar caja");
  await type(dialogInputs()[0]!, "120");
  await press();
  expect(close).toHaveBeenCalledWith({ shiftId, countedAmount: 120, expectedCash: 124 });
  expect(text()).toContain("El efectivo esperado cambió mientras contabas. Ahora es S/ 213.00.");
  expect(dialogInputs()[0]!.value).toBe("120");
  expect(text()).toContain("Faltan S/ 93.00");
});

test("a load failure is never shown as a closed register", async () => {
  const read = vi.fn<RegisterServer["read"]>(async () => null);
  await mount(fakeClient({ read }));
  expect(text()).toContain("No pudimos cargar la caja.");
  expect(text()).not.toContain("La caja está cerrada");
  read.mockResolvedValue({ status: "closed" });
  await click("Reintentar");
  expect(text()).toContain("La caja está cerrada");
});

test("only who can void sees Anular gasto", async () => {
  await mount(fakeClient({ read: async () => openState(109, [expense]) }), { canVoidExpenses: false, mayReviewShifts: false });
  expect(text()).not.toContain("Anular gasto");
  expect(text()).toContain("Si un gasto tiene un error, pide a quien administra la tienda que lo anule.");
  expect(text()).not.toContain("Turnos anteriores");
  act(() => root!.unmount()); container.remove();
  await mount(fakeClient({ read: async () => openState(109, [expense]) }));
  expect(text()).toContain("Anular gasto");
  expect(text()).toContain("Turnos anteriores");
});

test("an unanswered expense is verified before it is offered again", async () => {
  const read = vi.fn<RegisterServer["read"]>(async () => openState());
  const recordExpense = vi.fn<RegisterServer["recordExpense"]>(async () => ({ kind: "in_doubt" }));
  await mount(fakeClient({ read, recordExpense }));
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "15");
  await type(motive!, "Taxi");
  const submit = () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!;
  read.mockResolvedValueOnce(null);
  await act(async () => { submit().click(); }); await settle();
  expect(submit().textContent).toBe("Verificar de nuevo");
  // Still unreadable nothing is sent again; once read without it, it is offered with the same id.
  await act(async () => { submit().click(); }); await settle();
  expect(recordExpense).toHaveBeenCalledTimes(1);
  expect(text()).toContain("No se pudo guardar.");
  expect(submit().textContent).toBe("Registrar gasto");
  const [{ expenseId }] = recordExpense.mock.calls[0]!;
  read.mockResolvedValue(openState(109, [{ ...expense, id: expenseId }]));
  await act(async () => { submit().click(); }); await settle();
  expect(recordExpense.mock.calls[1]![0].expenseId).toBe(expenseId);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(text()).toContain("Gasto registrado.");
});

test("a closing whose answer is lost shows the final summary", async () => {
  const shift = { id: shiftId, openedAt: "2026-12-22T14:00:00.000Z", openedByName: "Ana", closedAt: "2026-12-22T22:00:00.000Z", closedByName: "Rosa",
    countedAmount: pen(120), difference: pen(-4), summary: summary(124) };
  await mount(fakeClient({ close: async () => ({ kind: "in_doubt" }), readShift: async () => ({ kind: "ok", body: { shift } }) }));
  await click("Cerrar caja");
  await type(dialogInputs()[0]!, "120");
  await press();
  expect(text()).toContain("Turno cerrado");
  expect(text()).toContain("Faltan S/ 4.00");
  expect(button("Abrir caja")).toBeDefined();
});

const press = async () => { await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); }); await settle(); };
const labelled = (label: string) => [...document.querySelectorAll("label")].find((element) => element.textContent === label)?.control;

test("every field of the register is named by its label", async () => {
  await mount(fakeClient({ read: async () => ({ status: "closed" }) }));
  expect(labelled("Monto inicial")).toBeInstanceOf(HTMLInputElement);
  act(() => root!.unmount()); container.remove();
  await mount(fakeClient());
  await click("Registrar gasto");
  expect([labelled("Monto"), labelled("Motivo")]).toEqual(dialogInputs());
  await click("Cancelar");
  await click("Cerrar caja");
  expect(labelled("Efectivo contado")).toBe(dialogInputs()[0]);
});

test("an expense after a shift closed meanwhile gets a new id", async () => {
  const recordExpense = vi.fn<RegisterServer["recordExpense"]>(async () => ({ kind: "refused", error: { code: "SHIFT_CLOSED" } }));
  await mount(fakeClient({ recordExpense }));
  const record = async () => {
    await click("Registrar gasto");
    const [amount, motive] = dialogInputs();
    await type(amount!, "15");
    await type(motive!, "Taxi");
    await press();
  };
  await record();
  await record();
  expect(recordExpense.mock.calls[1]![0].expenseId).not.toBe(recordExpense.mock.calls[0]![0].expenseId);
});

test("a refused expense says why instead of staying unanswered", async () => {
  await mount(fakeClient({ recordExpense: vi.fn(async () => ({ kind: "refused_access" as const, reason: "signed_out" as const })) }));
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "15");
  await type(motive!, "Taxi");
  await press();
  expect(text()).toContain("Tu sesión venció.");
  expect(text()).not.toContain("Verificando");
});

test("an unanswered expense found stored is said before another one is typed, which gets a new id", async () => {
  const read = vi.fn<RegisterServer["read"]>(async () => openState());
  const recordExpense = vi.fn<RegisterServer["recordExpense"]>(async () => ({ kind: "in_doubt" }));
  await mount(fakeClient({ read, recordExpense }));
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "15");
  await type(motive!, "Taxi");
  read.mockResolvedValueOnce(null);
  await press();
  const [{ expenseId }] = recordExpense.mock.calls[0]!;
  // Cancelled while unverified: the register read on closing has it.
  read.mockResolvedValue(openState(109, [{ ...expense, id: expenseId }]));
  await click("Cancelar");
  if (document.querySelector('[role="dialog"]')) await click("Descartar");
  await click("Registrar gasto");
  expect(text()).toContain("El gasto anterior sí se registró.");
  await click("Registrar gasto");
  const [nextAmount, nextMotive] = dialogInputs();
  await type(nextAmount!, "8");
  await type(nextMotive!, "Bolsas");
  await press();
  expect(recordExpense.mock.calls[1]![0].expenseId).not.toBe(expenseId);
});

test("an unanswered expense of a shift someone else closed is warned about", async () => {
  const read = vi.fn<RegisterServer["read"]>(async () => openState());
  await mount(fakeClient({ read, recordExpense: vi.fn(async () => ({ kind: "in_doubt" as const })),
    close: vi.fn(async () => ({ kind: "refused" as const, error: { code: "SHIFT_ALREADY_CLOSED" as const, closedByName: "Luis" } })) }));
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "15");
  await type(motive!, "Taxi");
  read.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  await press();
  await click("Cancelar");
  if (document.querySelector('[role="dialog"]')) await click("Descartar");
  await click("Cerrar caja");
  await type(dialogInputs()[0]!, "124");
  await press();
  expect(text()).toContain("El gasto puede haber quedado en ese turno");
});

test("a late read after a changed expected cash does not replace the final summary", async () => {
  const read = vi.fn<RegisterServer["read"]>(async () => openState());
  const closed = { id: shiftId, openedAt: "2026-12-22T14:00:00.000Z", openedByName: "Ana", closedAt: "2026-12-22T23:00:00.000Z",
    closedByName: "Ana", countedAmount: pen(130), difference: pen(0), summary: summary(130) };
  const close = vi.fn<RegisterServer["close"]>()
    .mockResolvedValueOnce({ kind: "refused", error: { code: "EXPECTED_CASH_CHANGED", expectedCash: pen(130) } })
    .mockResolvedValueOnce({ kind: "ok", body: { shift: closed } });
  await mount(fakeClient({ read, close }));
  await click("Cerrar caja");
  await type(dialogInputs()[0]!, "130");
  let answer!: (state: RegisterStateJson) => void;
  read.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  const submit = () => act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
  await submit();
  await submit();
  expect(text()).toContain("Turno cerrado");
  await act(async () => answer({ status: "closed" }));
  await settle();
  expect(text()).toContain("Turno cerrado");
  expect(text()).not.toContain("La caja ya se cerró.");
});

test("a closing without an answer reads the shift before anything else is offered", async () => {
  const readShift = vi.fn<RegisterServer["readShift"]>(async () => ({ kind: "failed" }));
  const close = vi.fn<RegisterServer["close"]>(async () => ({ kind: "in_doubt" }));
  await mount(fakeClient({ close, readShift }));
  await click("Cerrar caja");
  await type(dialogInputs()[0]!, "120");
  await press();
  expect(text()).toContain("No sabemos si se guardó.");
  await press();
  expect(readShift).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(1);
});

test("pressing Registrar gasto or Cerrar caja twice sends one save", async () => {
  const close = vi.fn<RegisterServer["close"]>(() => new Promise(() => {}));
  await mount(fakeClient({ close }));
  await click("Cerrar caja");
  await type(dialogInputs()[0]!, "124");
  await press();
  await press();
  expect(close).toHaveBeenCalledTimes(1);
});

test("coming back to Caja never shows the cash of the previous visit", async () => {
  const read = vi.fn<RegisterServer["read"]>(async () => openState(124));
  const server = fakeClient({ read });
  const client = createQueryClient();
  const show = (visible: boolean) => act(async () => root!.render(<QueryClientProvider client={client}><I18nextProvider i18n={i18n}><MemoryRouter>
    {visible && <CashRegisterScreen canVoidExpenses mayReviewShifts shiftsHref="/shifts" />}</MemoryRouter></I18nextProvider></QueryClientProvider>));
  serveRegister(server);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await show(true);
  await settle();
  expect(text()).toContain("124.00");
  await show(false);
  await settle();
  read.mockReturnValueOnce(new Promise(() => {}));
  await show(true);
  expect(text()).not.toContain("124.00");
  expect(document.querySelector('[role="status"]')).not.toBeNull();
});

test("a register that cannot be read again after a change says so and offers to read it", async () => {
  const read = vi.fn<RegisterServer["read"]>(async () => openState(109, [expense]));
  await mount(fakeClient({ read, voidExpense: vi.fn(async () => ({ kind: "ok" as const, body: { expenseId: expense.id } })) }));
  read.mockResolvedValueOnce(null);
  await click("Anular gasto");
  await click("Anular gasto");
  expect(text()).toContain("Lo que ves puede estar desactualizado.");
  expect(button("Anular gasto")).toBeUndefined();
  await click("Reintentar");
  expect(button("Anular gasto")).toBeDefined();
});

test("an expired session on reading is said instead of a closed register", async () => {
  await mount(fakeClient());
  act(() => root!.unmount()); container.remove();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ code: "UNAUTHENTICATED", error: "x" }, { status: 401 })));
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><MemoryRouter><CashRegisterScreen canVoidExpenses mayReviewShifts shiftsHref="/shifts" /></MemoryRouter></I18nextProvider>)));
  await settle();
  expect(text()).toContain("Tu sesión venció.");
  expect(text()).not.toContain("La caja está cerrada");
});

test("an expired session on a later read is said together with the old register", async () => {
  await mount(fakeClient({ read: vi.fn(async () => openState(109, [expense])), voidExpense: vi.fn(async () => ({ kind: "ok" as const, body: { expenseId: expense.id } })) }));
  const served = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    init?.method === "POST" ? served(input, init) : Response.json({ code: "UNAUTHENTICATED", error: "x" }, { status: 401 })));
  await click("Anular gasto");
  await click("Anular gasto");
  expect(text()).toContain("Tu sesión venció.");
  expect(text()).toContain("Lo que ves puede estar desactualizado.");
});

const branchRefusal = { kind: "refused" as const, error: { code: "BRANCH_NOT_ALLOWED" as const } };
const lostText = "Ya no vendes en Miraflores. Elige otra sucursal.";
const inMiraflores = async (client: Partial<RegisterServer>) => {
  const onBranchRefused = vi.fn();
  await mount(fakeClient(client), undefined, { branch: { id: "00000000-0000-4000-8000-000000000040", name: "Miraflores" }, onBranchRefused });
  return onBranchRefused;
};
/** The person is told, the branches are read again and nothing that would be refused is offered. */
function expectTheBranchLost(onBranchRefused: () => void) {
  expect(text()).toContain(lostText);
  expect(onBranchRefused).toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  for (const name of ["Abrir caja", "Registrar gasto", "Cerrar caja", "Anular gasto"]) expect(button(name)).toBeUndefined();
}

test("a refused opening for the branch says it was lost", async () => {
  const lost = await inMiraflores({ read: vi.fn(async () => ({ status: "closed" as const })), open: vi.fn(async () => branchRefusal) });
  await type(container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!, "50");
  await click("Abrir caja");
  expectTheBranchLost(lost);
});

test("a refused expense for the branch closes the dialog and says it was lost", async () => {
  const lost = await inMiraflores({ recordExpense: vi.fn(async () => branchRefusal) });
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "9");
  await type(motive!, "Movilidad");
  await press();
  expectTheBranchLost(lost);
});

test("a refused voiding for the branch closes the dialog and says it was lost", async () => {
  const lost = await inMiraflores({ read: vi.fn(async () => openState(109, [expense])), voidExpense: vi.fn(async () => branchRefusal) });
  await click("Anular gasto");
  await click("Anular gasto");
  expectTheBranchLost(lost);
});

test("a refused closing for the branch closes the dialog and says it was lost", async () => {
  const lost = await inMiraflores({ close: vi.fn(async () => branchRefusal) });
  await click("Cerrar caja");
  await type(dialogInputs()[0]!, "124");
  await press();
  expectTheBranchLost(lost);
});

test("a later read refused for the branch says it was lost over what was read", async () => {
  const lost = await inMiraflores({ read: vi.fn(async () => openState()), recordExpense: vi.fn(async () => ({ kind: "ok" as const, body: { expenseId: expense.id } })) });
  const served = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    init?.method === "POST" ? served(input, init) : Response.json({ error: { code: "BRANCH_NOT_ALLOWED" } }, { status: 409 })));
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "9");
  await type(motive!, "Movilidad");
  await press();
  expectTheBranchLost(lost);
  expect(text()).toContain("124.00");
});
