import "@mobile/i18n";
import { useEffect, type ReactNode } from "react";
import { Alert } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { addOption, createDraft, type EditorDraft } from "@shared/product-variants";
import VolumePricesScreen from "@mobile/features/products/presentation/volume-prices-screen";
import { ProductEditorProvider, useProductEditor } from "@mobile/features/products/presentation/product-editor-state";

const mockBack = jest.fn();
const mockDispatch = jest.fn();
const mockPrevent = jest.fn();
let mockParams: Record<string, string> = {};
let latest: ReturnType<typeof useProductEditor> | null = null;

jest.mock("expo-router", () => ({ useRouter: () => ({ back: mockBack }), useNavigation: () => ({ dispatch: mockDispatch }), useLocalSearchParams: () => mockParams }));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (prevent: boolean, callback: unknown) => mockPrevent(prevent, callback) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

function Seed({ draft, children }: { draft: EditorDraft; children: ReactNode }) {
  const editor = useProductEditor();
  useEffect(() => { latest = editor; });
  useEffect(() => { editor.reset(draft, "PEN"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return editor.draft ? <>{children}</> : null;
}
const base = { sku: null, salePrice: 10, purchasePrice: null, stock: 0, volumePrices: [] as { minQuantity: number; unitPrice: number }[] };
const open = (params: Record<string, string>, volumePrices = base.volumePrices) => {
  mockParams = params;
  return render(<ProductEditorProvider upload={jest.fn() as never}><Seed draft={createDraft({ ...base, volumePrices })}><VolumePricesScreen /></Seed></ProductEditorProvider>);
};
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
const done = () => fireEvent.press(screen.getByRole("button", { name: "Listo" }));

beforeEach(() => { jest.clearAllMocks(); mockParams = {}; });

test("opens with one empty row and the sale price as reference", () => {
  open({ target: "base", salePrice: "10" });
  expect(screen.getByLabelText("Desde, tramo 1").props.value).toBe("");
  expect(screen.getByText("Precio de venta: S/ 10.00 por unidad")).toBeTruthy();
  expect(screen.queryByText("S")).toBeNull();
});

test("Listo applies the rows sorted by minimum to the product's base and returns", () => {
  open({ target: "base", salePrice: "10" });
  fireEvent.press(screen.getByRole("button", { name: "Agregar tramo" }));
  type("Desde, tramo 1", "50"); type("Precio por unidad, tramo 1", "6");
  type("Desde, tramo 2", "10"); type("Precio por unidad, tramo 2", "8");
  done();
  expect(latest!.draft!.base.volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]);
  expect(mockBack).toHaveBeenCalled();
});

test("Listo with only empty rows leaves no volume prices", () => {
  open({ target: "base", salePrice: "10" }, [{ minQuantity: 10, unitPrice: 8 }]);
  fireEvent.press(screen.getByRole("button", { name: "Quitar tramo 1" }));
  expect(screen.getByText("Sin precios por volumen. Todas las unidades se cobran al precio de venta.")).toBeTruthy();
  done();
  expect(latest!.draft!.base.volumePrices).toEqual([]);
});

test("refuses «Desde 1» with its text and keeps the typed values and the screen", () => {
  open({ target: "base", salePrice: "10" });
  type("Desde, tramo 1", "1"); type("Precio por unidad, tramo 1", "8");
  done();
  expect(screen.getByText("Desde 2 unidades. Para 1 unidad se cobra el precio de venta.")).toBeTruthy();
  expect(screen.getByLabelText("Desde, tramo 1").props.value).toBe("1");
  expect(mockBack).not.toHaveBeenCalled();
  expect(latest!.draft!.base.volumePrices).toEqual([]);
});

test("refuses a repeated minimum, a price not below the sale price and a price that does not go down", () => {
  open({ target: "base", salePrice: "10" });
  fireEvent.press(screen.getByRole("button", { name: "Agregar tramo" }));
  type("Desde, tramo 1", "10"); type("Precio por unidad, tramo 1", "8");
  type("Desde, tramo 2", "10"); type("Precio por unidad, tramo 2", "7");
  done();
  expect(screen.getByText("Ya hay un tramo desde 10 unidades.")).toBeTruthy();
  type("Desde, tramo 2", "50"); type("Precio por unidad, tramo 2", "8");
  done();
  expect(screen.getByText("Debe ser menor que el precio desde 10 unidades (S/ 8.00).")).toBeTruthy();
  type("Precio por unidad, tramo 1", "10");
  done();
  expect(screen.getByText("Debe ser menor que el precio de venta (S/ 10.00).")).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
});

test("with no sale price yet it says so and applies the rows without comparing", () => {
  open({ target: "base", salePrice: "" });
  expect(screen.getByText("Escribe el precio de venta para compararlos.")).toBeTruthy();
  type("Desde, tramo 1", "10"); type("Precio por unidad, tramo 1", "8");
  done();
  expect(latest!.draft!.base.volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }]);
});

test("a minimum above 99 shows the non-blocking hint", () => {
  open({ target: "base", salePrice: "10" });
  expect(screen.queryByText(/hasta 99 unidades/)).toBeNull();
  type("Desde, tramo 1", "100"); type("Precio por unidad, tramo 1", "5");
  expect(screen.getByText(/En el catálogo y en los pedidos por chat se piden hasta 99 unidades/)).toBeTruthy();
  done();
  expect(latest!.draft!.base.volumePrices).toEqual([{ minQuantity: 100, unitPrice: 5 }]);
});

test("the sixth row is replaced by «Llegaste al máximo de 5 tramos.»", () => {
  open({ target: "base", salePrice: "10" });
  for (let i = 0; i < 4; i += 1) fireEvent.press(screen.getByRole("button", { name: "Agregar tramo" }));
  expect(screen.getByText("Llegaste al máximo de 5 tramos.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Agregar tramo" })).toBeNull();
});

test("X or back with changes asks «¿Descartar cambios?»; Descartar goes back and leaves the base as it was", () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    open({ target: "base", salePrice: "10" }, [{ minQuantity: 10, unitPrice: 8 }]);
    fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
    expect(alert).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(1);
    type("Precio por unidad, tramo 1", "7");
    expect(mockPrevent).toHaveBeenLastCalledWith(true, expect.any(Function));
    fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
    expect(alert).toHaveBeenCalledWith("¿Descartar cambios?", "Se perderán los cambios que no guardaste.", expect.anything(), expect.anything());
    expect(mockBack).toHaveBeenCalledTimes(1);
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    buttons.find((button) => button.text === "Descartar")!.onPress!();
    expect(mockBack).toHaveBeenCalledTimes(2);
    expect(latest!.draft!.base.volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }]);
  } finally { alert.mockRestore(); }
});

test("on «Variantes» a row's tiers go to its pending tiers and the draft keeps the saved ones", () => {
  const withRow = addOption(createDraft(base), { id: "00000000-0000-4000-8000-000000000001", name: "Talla", values: [{ id: "00000000-0000-4000-8000-000000000010", name: "S" }] });
  if (!withRow.success) throw new Error("draft");
  const ref = withRow.data.rows[0].ref;
  mockParams = { target: ref, scope: "row", salePrice: "10" };
  render(<ProductEditorProvider upload={jest.fn() as never}><Seed draft={withRow.data}><VolumePricesScreen /></Seed></ProductEditorProvider>);
  expect(screen.getByText("S")).toBeTruthy();
  type("Desde, tramo 1", "10"); type("Precio por unidad, tramo 1", "8");
  done();
  expect(latest!.rowTiers[ref]).toEqual([{ minQuantity: 10, unitPrice: 8 }]);
  expect(latest!.draft!.rows[0].volumePrices).toEqual([]);
});
