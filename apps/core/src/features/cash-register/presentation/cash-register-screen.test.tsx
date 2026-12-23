// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { CashRegisterClient } from "@core/src/features/cash-register/presentation/cash-register-client";
import { CashRegisterScreen } from "@core/src/features/cash-register/presentation/cash-register-screen";
import type { RegisterStateJson, ShiftSummaryJson } from "@core/src/features/cash-register/presentation/schemas";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); document.body.innerHTML = ""; });

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const shiftId = "00000000-0000-4000-8000-000000000001";
const expense = { id: "00000000-0000-4000-8000-000000000009", amount: pen(15), motive: "Taxi", recordedByName: "Ana", recordedAt: "2026-12-22T15:00:00.000Z", voided: null };
const summary = (expected: number, expenses: ShiftSummaryJson["expenses"] = []): ShiftSummaryJson => ({ salesCount: 1, soldAmount: pen(89), byMethod: [], bySeller: [],
  cash: { opening: pen(50), received: pen(89), expenses: pen(0), expected: pen(expected) }, expenses });
const openState = (expected = 124, expenses: ShiftSummaryJson["expenses"] = []): RegisterStateJson =>
  ({ status: "open", shift: { id: shiftId, openingAmount: pen(50), openedAt: "2026-12-22T14:00:00.000Z", openedByName: "Ana" }, summary: summary(expected, expenses) });

function fakeClient(overrides: Partial<CashRegisterClient> = {}): CashRegisterClient {
  return { open: vi.fn(), read: vi.fn(async () => openState()), readShift: vi.fn(), recordExpense: vi.fn(), voidExpense: vi.fn(), close: vi.fn(), ...overrides };
}

async function mount(client: CashRegisterClient, permissions = { canVoidExpenses: true, mayReviewShifts: true }) {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><MemoryRouter><CashRegisterScreen {...permissions} shiftsHref="/shifts" client={client} /></MemoryRouter></I18nextProvider>));
}

const text = () => document.body.textContent!.replace(/\s/g, " ");
const button = (name: string) => [...document.querySelectorAll("button")].filter((element) => element.textContent === name).at(-1)!;
const click = async (name: string) => { await act(async () => { button(name).click(); }); };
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
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
  expect(close).toHaveBeenCalledWith({ shiftId, countedAmount: 120, expectedCash: 124 });
  expect(text()).toContain("El efectivo esperado cambió mientras contabas. Ahora es S/ 213.00.");
  expect(dialogInputs()[0]!.value).toBe("120");
  expect(text()).toContain("Faltan S/ 93.00");
});

test("a load failure is never shown as a closed register", async () => {
  const read = vi.fn<CashRegisterClient["read"]>(async () => null);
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
  const read = vi.fn<CashRegisterClient["read"]>(async () => openState());
  const recordExpense = vi.fn<CashRegisterClient["recordExpense"]>(async () => ({ kind: "in_doubt" }));
  await mount(fakeClient({ read, recordExpense }));
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "15");
  await type(motive!, "Taxi");
  const submit = () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!;
  read.mockResolvedValueOnce(null);
  await act(async () => { submit().click(); });
  expect(submit().textContent).toBe("Verificar de nuevo");
  // Still unreadable nothing is sent again; once read without it, it is offered with the same id.
  await act(async () => { submit().click(); });
  expect(recordExpense).toHaveBeenCalledTimes(1);
  expect(text()).toContain("No se pudo guardar.");
  expect(submit().textContent).toBe("Registrar gasto");
  const [{ expenseId }] = recordExpense.mock.calls[0]!;
  read.mockResolvedValue(openState(109, [{ ...expense, id: expenseId }]));
  await act(async () => { submit().click(); });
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
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
  expect(text()).toContain("Turno cerrado");
  expect(text()).toContain("Faltan S/ 4.00");
  expect(button("Abrir caja")).toBeDefined();
});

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
  const recordExpense = vi.fn<CashRegisterClient["recordExpense"]>(async () => ({ kind: "refused", error: { code: "SHIFT_CLOSED" } }));
  await mount(fakeClient({ recordExpense }));
  const record = async () => {
    await click("Registrar gasto");
    const [amount, motive] = dialogInputs();
    await type(amount!, "15");
    await type(motive!, "Taxi");
    await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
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
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
  expect(text()).toContain("Tu sesión venció.");
  expect(text()).not.toContain("Verificando");
});

test("an unanswered expense found stored is said before another one is typed, which gets a new id", async () => {
  const read = vi.fn<CashRegisterClient["read"]>(async () => openState());
  const recordExpense = vi.fn<CashRegisterClient["recordExpense"]>(async () => ({ kind: "in_doubt" }));
  await mount(fakeClient({ read, recordExpense }));
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "15");
  await type(motive!, "Taxi");
  read.mockResolvedValueOnce(null);
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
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
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
  expect(recordExpense.mock.calls[1]![0].expenseId).not.toBe(expenseId);
});

test("an unanswered expense of a shift someone else closed is warned about", async () => {
  const read = vi.fn<CashRegisterClient["read"]>(async () => openState());
  await mount(fakeClient({ read, recordExpense: vi.fn(async () => ({ kind: "in_doubt" as const })),
    close: vi.fn(async () => ({ kind: "refused" as const, error: { code: "SHIFT_ALREADY_CLOSED" as const, closedByName: "Luis" } })) }));
  await click("Registrar gasto");
  const [amount, motive] = dialogInputs();
  await type(amount!, "15");
  await type(motive!, "Taxi");
  read.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
  await click("Cancelar");
  if (document.querySelector('[role="dialog"]')) await click("Descartar");
  await click("Cerrar caja");
  await type(dialogInputs()[0]!, "124");
  await act(async () => { document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(); });
  expect(text()).toContain("El gasto puede haber quedado en ese turno");
});

test("a late read after a changed expected cash does not replace the final summary", async () => {
  const read = vi.fn<CashRegisterClient["read"]>(async () => openState());
  const closed = { id: shiftId, openingAmount: pen(50), openedAt: "2026-12-22T14:00:00.000Z", openedByName: "Ana", closedAt: "2026-12-22T23:00:00.000Z",
    closedByName: "Ana", countedAmount: pen(130), difference: pen(0), summary: summary(130) };
  const close = vi.fn<CashRegisterClient["close"]>()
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
  expect(text()).toContain("Turno cerrado");
  expect(text()).not.toContain("La caja ya se cerró.");
});
