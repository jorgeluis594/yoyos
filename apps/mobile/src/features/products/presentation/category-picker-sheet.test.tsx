import { fireEvent, render, screen } from "@testing-library/react-native";
import type { CategoryChip } from "@shared/product-categories";
import type { ProductCategory } from "../domain/product";
import i18n from "@mobile/i18n";
import { CategoryPickerSheet } from "./category-picker-sheet";
import type { CategorySource } from "./use-category-source";

jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const category = (n: number, name: string) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, name }) as ProductCategory;
const polos = category(1, "Polos");
const casacas = category(2, "Casacas");
const source = (status: CategorySource["status"], categories: readonly ProductCategory[] = []): CategorySource => ({ status, categories, load: jest.fn(), reload: jest.fn() });
const onChoose = jest.fn();
const onClose = jest.fn();
const open = (state: CategorySource, chips: readonly CategoryChip[] = []) => render(<CategoryPickerSheet visible chips={chips} source={state} onChoose={onChoose} onClose={onClose} />);
const field = () => screen.getByLabelText(/^Buscar (o|ou) (crear|criar) categor/);
const type = (text: string) => fireEvent.changeText(field(), text);

beforeEach(async () => { jest.clearAllMocks(); await i18n.changeLanguage("es"); });

test("the sheet shows its title and Cerrar and lists the categories A–Z with none highlighted", () => {
  open(source("ready", [polos, casacas]));
  expect(screen.getByRole("header", { name: "Agregar categoría" })).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /^(Casacas|Polos)$/ }).map((row) => row.props.accessibilityState?.selected)).toEqual([false, false]);
  fireEvent(field(), "submitEditing");
  expect(onChoose).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
  expect(onClose).toHaveBeenCalled();
});

test("the sheet highlights «Polos» for «pol» and the return key assigns it without creating «pol»", () => {
  open(source("ready", [polos, casacas]));
  type("pol");
  expect(screen.getByRole("button", { name: "Polos" }).props.accessibilityState.selected).toBe(true);
  expect(screen.getByRole("button", { name: "Crear «pol»" }).props.accessibilityState.selected).toBe(false);
  fireEvent(field(), "submitEditing");
  expect(onChoose).toHaveBeenCalledTimes(1);
  expect(onChoose).toHaveBeenCalledWith({ id: polos.id, name: "Polos" });
});

test("the sheet offers «Crear «polos»» first and alone when nothing matches", () => {
  open(source("ready", [casacas]));
  type("  polos ");
  expect(screen.getAllByRole("button", { name: /Crear/ })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Casacas" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Crear «polos»" }));
  expect(onChoose).toHaveBeenCalledWith({ id: null, name: "polos" });
});

test("an exact match offers no Crear and picking an option by tap assigns it", () => {
  open(source("ready", [polos]));
  type("pólos");
  expect(screen.queryByRole("button", { name: /Crear/ })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Polos" }));
  expect(onChoose).toHaveBeenCalledWith({ id: polos.id, name: "Polos" });
});

test("the sheet shows «Ya está en este producto.» for a name already assigned", () => {
  open(source("ready", [polos]), [{ id: polos.id, name: "Polos" }]);
  type("polos");
  expect(screen.getByText("Ya está en este producto.")).toBeTruthy();
  expect(screen.queryAllByRole("button", { name: /Crear|Polos/ })).toHaveLength(0);
});

test("the sheet shows the loading text, then the load error with Reintentar, and still offers to create", () => {
  const loading = open(source("loading"));
  expect(screen.getByText("Cargando categorías…")).toBeTruthy();
  loading.unmount();
  const failed = source("error");
  open(failed);
  expect(screen.getByText("No pudimos cargar tus categorías. Revisa tu conexión e inténtalo otra vez.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  expect(failed.reload).toHaveBeenCalledTimes(1);
  type("Gorras");
  fireEvent.press(screen.getByRole("button", { name: "Crear «Gorras»" }));
  expect(onChoose).toHaveBeenCalledWith({ id: null, name: "Gorras" });
});

test("while the list loads, typed text shows no option and return does nothing", () => {
  open(source("loading", []));
  type("polos");
  expect(screen.queryByRole("button", { name: /Crear/ })).toBeNull();
  fireEvent(field(), "submitEditing");
  expect(onChoose).not.toHaveBeenCalled();
});

test("the sheet says every category is already on the product when nothing is left to offer", () => {
  open(source("ready", [polos]), [{ id: polos.id, name: "Polos" }]);
  expect(screen.getByText("Ya agregaste todas tus categorías. Escribe un nombre para crear otra.")).toBeTruthy();
  type("Medias");
  expect(screen.getByRole("button", { name: "Crear «Medias»" })).toBeTruthy();
});

test("a company without categories asks for the first one", () => {
  open(source("ready", []));
  expect(screen.getByText("Escribe el nombre de tu primera categoría.")).toBeTruthy();
});

const hundred = Array.from({ length: 100 }, (_, n) => category(n + 1, `Categoría ${String(n + 1).padStart(3, "0")}`));

test("at 100 company categories the sheet shows the limit text instead of «Crear»", () => {
  open(source("ready", hundred));
  type("Medias");
  expect(screen.getByText("Llegaste al máximo de 100 categorías. Para crear otra, elimina alguna desde la web en Productos › Gestionar categorías.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Crear/ })).toBeNull();
});

test("at 100 company categories a new name offers no create option and an existing one can still be chosen", () => {
  open(source("ready", hundred));
  type("Categoría 007");
  expect(screen.queryByRole("button", { name: /Crear/ })).toBeNull();
  expect(screen.queryByText(/Llegaste al máximo/)).toBeNull();
  fireEvent(field(), "submitEditing");
  expect(onChoose).toHaveBeenCalledWith({ id: hundred[6]!.id, name: "Categoría 007" });
});

test("a name over 40 characters shows no option and «Usa hasta 40 caracteres.»", () => {
  open(source("ready", [polos]));
  type("x".repeat(41));
  expect(screen.getByText("Usa hasta 40 caracteres.")).toBeTruthy();
  expect(screen.queryAllByRole("button", { name: /Crear/ })).toHaveLength(0);
  fireEvent(field(), "submitEditing");
  expect(onChoose).not.toHaveBeenCalled();
});

test("the sheet loads the list when it opens", () => {
  const state = source("idle");
  open(state);
  expect(state.load).toHaveBeenCalledTimes(1);
});

test("the sheet renders in Portuguese on a pt-BR device", async () => {
  await i18n.changeLanguage("pt-BR");
  open(source("ready", [polos]));
  expect(screen.getByRole("header", { name: "Adicionar categoria" })).toBeTruthy();
  expect(screen.getByLabelText("Buscar ou criar categoria")).toBeTruthy();
  type("Meias");
  expect(screen.getByRole("button", { name: "Criar «Meias»" })).toBeTruthy();
});
