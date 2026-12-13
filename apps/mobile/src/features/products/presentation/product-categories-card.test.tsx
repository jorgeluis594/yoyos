import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { CategoryChip } from "@shared/product-categories";
import type { ProductCategory } from "../domain/product";
import i18n from "@mobile/i18n";
import { ProductCategoriesCard } from "./product-categories-card";
import type { CategorySource } from "./use-category-source";
import { announceFocus } from "@mobile/components/announce-focus";

jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/components/announce-focus", () => ({ announceFocus: jest.fn() }));

const category = (n: number, name: string) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, name }) as ProductCategory;
const polos = category(1, "Polos");
const liquidacion = category(2, "Liquidación");
const source: CategorySource = { status: "ready", categories: [polos, liquidacion], load: jest.fn(), reload: jest.fn() };
const onChange = jest.fn();

function Harness({ initial = [], error, disabled }: Readonly<{ initial?: readonly CategoryChip[]; error?: string; disabled?: boolean }>) {
  const [chips, setChips] = useState(initial);
  return <ProductCategoriesCard chips={chips} onChange={(next) => { onChange(next); setChips(next); }} source={source} error={error} disabled={disabled} />;
}

beforeEach(async () => { jest.clearAllMocks(); jest.useFakeTimers(); await i18n.changeLanguage("es"); });
afterEach(() => jest.useRealTimers());

test("an empty card shows the heading, the caption and the add link", () => {
  render(<Harness />);
  expect(screen.getByRole("header", { name: "Categorías" })).toBeTruthy();
  expect(screen.getByText("Agrupan tus productos en el catálogo.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Agregar categoría" })).toBeTruthy();
});

test("the add link opens the sheet and choosing an option adds the chip at the end", () => {
  render(<Harness initial={[{ id: liquidacion.id, name: "Liquidación" }]} />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar categoría" }));
  expect(source.load).toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Polos" }));
  expect(onChange).toHaveBeenCalledWith([{ id: liquidacion.id, name: "Liquidación" }, { id: polos.id, name: "Polos" }]);
  expect(screen.getByText("Polos")).toBeTruthy();
});

test("after choosing an option or removing a chip, focus goes to «Agregar categoría»", () => {
  render(<Harness initial={[{ id: polos.id, name: "Polos" }]} />);
  fireEvent.press(screen.getByRole("button", { name: "Quitar Polos" }));
  act(() => { jest.advanceTimersByTime(300); });
  expect(announceFocus).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByRole("button", { name: "Agregar categoría" }));
  fireEvent.press(screen.getByRole("button", { name: "Liquidación" }));
  act(() => { jest.advanceTimersByTime(300); });
  expect(announceFocus).toHaveBeenCalledTimes(2);
});

test("removing a chip names it «Quitar Polos» and marks the form as changed", () => {
  render(<Harness initial={[{ id: polos.id, name: "Polos" }, { id: liquidacion.id, name: "Liquidación" }]} />);
  fireEvent.press(screen.getByRole("button", { name: "Quitar Liquidación" }));
  expect(onChange).toHaveBeenCalledWith([{ id: polos.id, name: "Polos" }]);
  expect(screen.queryByText("Liquidación")).toBeNull();
});

test("a rejection under the chips is announced as an alert", () => {
  render(<Harness error="Llegaste al máximo de 10 categorías." />);
  expect(screen.getByRole("alert")).toHaveTextContent("Llegaste al máximo de 10 categorías.");
});

test("at ten chips the card replaces the link with the limit text", () => {
  const ten = Array.from({ length: 10 }, (_, n) => ({ id: null, name: `C${n}` }));
  render(<Harness initial={ten} />);
  expect(screen.queryByRole("button", { name: "Agregar categoría" })).toBeNull();
  expect(screen.getByText("Llegaste al máximo de 10 categorías.")).toBeTruthy();
});

test("a disabled card blocks the link and the removals", () => {
  render(<Harness initial={[{ id: polos.id, name: "Polos" }]} disabled />);
  expect(screen.getByRole("button", { name: "Agregar categoría" }).props.accessibilityState.disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Quitar Polos" }).props.accessibilityState.disabled).toBe(true);
});

test("card and sheet texts render in Portuguese on a pt-BR device", async () => {
  await i18n.changeLanguage("pt-BR");
  render(<Harness initial={[{ id: polos.id, name: "Polos" }]} />);
  expect(screen.getByRole("header", { name: "Categorias" })).toBeTruthy();
  expect(screen.getByText("Agrupam seus produtos no catálogo.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Remover Polos" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Adicionar categoria" }));
  expect(screen.getByRole("header", { name: "Adicionar categoria" })).toBeTruthy();
});
