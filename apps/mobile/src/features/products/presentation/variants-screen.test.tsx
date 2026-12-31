import { useEffect, useState, type ReactNode } from "react";
import { Alert, FlatList } from "react-native";
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { addOption, applyBulk, createDraft, draftFromProduct, removeRow, removeValue, rowLabel, setRow, type EditorDraft } from "@shared/product-variants";
import CreateProductScreen from "@mobile/features/products/presentation/create-product-screen";
import ProductManagementScreen from "@mobile/features/products/presentation/product-management-screen";
import OptionsScreen from "@mobile/features/products/presentation/options-screen";
import { announceFocus } from "@mobile/features/products/presentation/variant-row-editor";
import VariantsScreen from "@mobile/features/products/presentation/variants-screen";
import { ProductEditorProvider, useProductEditor } from "@mobile/features/products/presentation/product-editor-state";
import { Colors } from "@mobile/constants/theme";

const mockCreate = jest.fn();
const mockSave = jest.fn();
const mockLoad = jest.fn();
const mockUpdate = jest.fn();
const mockStatus = jest.fn();
const mockDelete = jest.fn();
let mockOnline = true;
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockDiscard = jest.fn();
let mockProductDirty = false;
let mockOpen: (route: string | null) => void = () => {};
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const productId = id(900);

// Branches off unless a test turns them on: every screen is the one of a business with one warehouse.
const branchesOff = { enabled: false, warehouses: [{ id: "w1", name: "Principal" }] };
const branchesOn = { enabled: true, warehouses: [{ id: "w1", name: "Principal" }, { id: "w2", name: "Surco" }] };
let mockPlaces = branchesOff;
const mockStockRead = jest.fn();
jest.mock("@mobile/composition/auth", () => ({ request: jest.fn() }));
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => ({ useWorkplaces: () => ({
  state: { status: "ready", workplaces: { ...mockPlaces, branches: [] } }, refresh: jest.fn(),
}) }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, push: (path: unknown) => { mockPush(path); mockOpen("push"); }, canGoBack: () => false, back: () => { mockBack(); mockOpen(null); } }),
  useNavigation: () => ({ dispatch: jest.fn() }),
  useLocalSearchParams: () => ({ productId: "00000000-0000-4000-8000-000000000900" }),
}));
const mockImageRender = jest.fn();
jest.mock("expo-image", () => ({ Image: (props: { source?: { uri?: string } }) => { mockImageRender(props.source?.uri); return jest.requireActual("react").createElement(jest.requireActual("react-native").View, { testID: "variant-photo", ...props }); } }));
jest.mock("@mobile/shared/infrastructure/jpeg-fitting", () => ({ fitJpeg: async (uri: string) => ({ success: true, data: uri }) }));
const mockUploadImage = jest.fn();
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: jest.fn() }));
jest.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: mockOnline, isInternetReachable: mockOnline }) }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000901" }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { country: "PE" } } }) }));
jest.mock("@mobile/features/products/composition", () => ({
  products: {
    createProduct: (...args: unknown[]) => mockCreate(...args), saveProduct: (...args: unknown[]) => mockSave(...args),
    loadProduct: (...args: unknown[]) => mockLoad(...args), uploadImage: jest.fn(),
  },
  variants: {
    updateVariant: (...args: unknown[]) => mockUpdate(...args), changeStatus: (...args: unknown[]) => mockStatus(...args), deleteVariant: (...args: unknown[]) => mockDelete(...args),
  },
  stock: { readProductStock: (...args: unknown[]) => mockStockRead(...args) },
  productPrinting: {},
}));
jest.mock("@mobile/features/printing/presentation/print-provider", () => ({ usePrint: () => ({ startAttempt: jest.fn(), showPrinterPicker: jest.fn(), printer: null }) }));
jest.mock("@mobile/features/products/presentation/use-product-navigation-guard", () => ({ useProductNavigationGuard: () => jest.fn() }));
jest.mock("@mobile/features/products/presentation/draft-guard", () => ({ useProductDraft: () => ({ discardVersion: 0, dirty: mockProductDirty, discard: mockDiscard }) }));
jest.mock("@expo/ui/community/menu", () => ({
  MenuView: ({ actions, onPressAction, children }: { actions: { id: string; title: string }[]; onPressAction: (event: { nativeEvent: { event: string } }) => void; children: ReactNode }) => {
    const mockReact = jest.requireActual("react");
    const mockRN = jest.requireActual("react-native");
    return mockReact.createElement(mockReact.Fragment, null, children, ...actions.map((action) => mockReact.createElement(
      mockRN.Pressable, { key: action.id, accessibilityRole: "button", accessibilityLabel: action.title, onPress: () => onPressAction({ nativeEvent: { event: action.id } }) },
      mockReact.createElement(mockRN.Text, null, action.title))));
  },
}));

const base = { sku: null, salePrice: 39.9, purchasePrice: null, stock: 4, volumePrices: [] };
const must = (edit: ReturnType<typeof addOption>) => { if (!edit.success) throw new Error(edit.error.code); return edit.data; };
const named = (start: number, names: string[]) => names.map((name, index) => ({ id: id(start + index), name }));
const polo = () => must(addOption(must(addOption(createDraft(base), { id: id(1), name: "Talla", values: named(10, ["S", "M", "L"]) })), { id: id(2), name: "Color", values: named(20, ["Negro", "Azul"]) }));

function Seed({ draft, children }: { draft: EditorDraft; children: ReactNode }) {
  const editor = useProductEditor();
  useEffect(() => { editor.reset(draft, "PEN"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return editor.draft ? <>{children}</> : null;
}
const renderVariants = (draft: EditorDraft) => render(<ProductEditorProvider upload={jest.fn() as never}><Seed draft={draft}><VariantsScreen /></Seed></ProductEditorProvider>);
const checked = (name: string) => screen.getByRole("checkbox", { name: `Seleccionar ${name}` }).props.accessibilityState.checked;

beforeEach(() => { jest.clearAllMocks(); mockPlaces = branchesOff; mockOpen = () => {}; mockProductDirty = false; mockOnline = true; });

/** A new product that holds a draft with options, as if edited on the Opciones screen. */
function SeededCreate({ draft }: { draft: EditorDraft }) {
  const editor = useProductEditor();
  const [route, setRoute] = useState<string | null>(null);
  useEffect(() => { mockOpen = (value) => setRoute(value); editor.reset(draft, "PEN"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <><CreateProductScreen />{route ? <VariantsScreen /> : null}</>;
}

test("a rejected save marks rows and the product shows '2 con errores'", async () => {
  const draft = [0, 1].reduce((current, index) => setRow(current, current.rows[index].ref, { sku: "POLO-01" }), polo());
  mockCreate.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [
    { scope: "newVariant", index: 0, field: "sku", reason: "DUPLICATE_SKU" }, { scope: "newVariant", index: 1, field: "sku", reason: "DUPLICATE_SKU" },
  ] }));
  render(<ProductEditorProvider upload={jest.fn() as never}><SeededCreate draft={draft} /></ProductEditorProvider>);
  fireEvent.changeText(await screen.findByLabelText("Nombre *"), "Polo básico");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  expect(await screen.findByText("No se guardó: revisa 2 variantes marcadas.")).toBeTruthy();
  expect(screen.getByText("2 con errores")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Ver variantes" }));
  expect(screen.getAllByText("SKU en uso por otra variante")).toHaveLength(2);
});

test("a successful save shows the returned detail without another request", async () => {
  const colorId = id(20);
  const detail = (variants: number) => ({
    id: productId, name: "Camisa", currency: "PEN", photos: [], categories: [], structureVersion: variants, options: [{ id: colorId, name: "Color", values: Array.from({ length: variants }, (_, index) => ({ id: id(30 + index), name: `C${index}` })) }],
    variants: Array.from({ length: variants }, (_, index) => ({ id: id(40 + index), qrCode: id(50 + index), combination: [{ optionId: colorId, valueId: id(30 + index) }], salePrice: { amount: 20, currency: "PEN" }, stock: 1, status: "active", volumePrices: [], hasOrders: false, photoId: null })),
  });
  mockLoad.mockResolvedValue(ok(detail(2)));
  mockSave.mockResolvedValue(ok({ product: detail(3), catalogEmptied: false }));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    render(<ProductEditorProvider upload={jest.fn() as never}><ProductManagementScreen /></ProductEditorProvider>);
    fireEvent.changeText(await screen.findByLabelText("Nombre *"), "Camisa nueva");
    expect(screen.getByText("2 variantes")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
    expect(await screen.findByText("3 variantes")).toBeTruthy();
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByText("Producto guardado.")).toBeTruthy();
  } finally { alert.mockRestore(); }
});

const savedProduct = (): EditorDraft => ({ ...polo(), saved: true, rows: polo().rows.map((row, index) => ({ ...row, id: id(100 + index), original: { sku: null, salePrice: 39.9, purchasePrice: null, stock: row.stock, volumePrices: [], photoId: null } })) });

/** The product core would answer for a saved draft, so the inline editor has what the product screen published. */
function detailOf(draft: EditorDraft, patch: (index: number) => Record<string, unknown> = () => ({})) {
  return {
    id: productId, name: "Polo", currency: "PEN", photos: [], structureVersion: 1, hidden: false, categories: [],
    options: draft.options.map((option) => ({ id: option.id, name: option.name, values: option.values.map((value) => ({ id: value.id, name: value.name })) })),
    variants: draft.rows.map((row, index) => ({
      id: row.id, qrCode: id(500 + index), combination: draft.options.map((option) => ({ optionId: option.id, valueId: row.combination[option.id] })), sku: row.sku,
      salePrice: { amount: row.salePrice, currency: "PEN" }, purchasePrice: row.purchasePrice === null ? null : { amount: row.purchasePrice, currency: "PEN" },
      volumePrices: row.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: { amount: tier.unitPrice, currency: "PEN" as const } })), stock: row.stock, status: row.status, hasOrders: row.hasOrders, ...patch(index),
    })),
  };
}
function Publish({ product, children }: { product: unknown; children: ReactNode }) {
  const editor = useProductEditor();
  useEffect(() => { editor.publish(product as never); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return editor.detail ? <>{children}</> : null;
}
const renderSaved = (draft: EditorDraft = savedProduct(), product: unknown = detailOf(draft)) =>
  render(<ProductEditorProvider upload={((...args: unknown[]) => mockUploadImage(...args)) as never}><Seed draft={draft}><Publish product={product}><VariantsScreen /><Capture onEditor={(value) => { mockEditor = value; }} /></Publish></Seed></ProductEditorProvider>);
let mockEditor!: ReturnType<typeof useProductEditor>;
const open = (name: string) => fireEvent.press(screen.getByRole("button", { name: `Editar ${name}` }));
const answered = (draft: EditorDraft, index: number, patch: Record<string, unknown>) => ok(detailOf(draft, (position) => position === index ? patch : {}));
const typeStock = (value: string) => fireEvent.changeText(screen.getByLabelText("Stock"), value);

test("tapping a row expands its editor and collapses the open one", () => {
  renderSaved();
  expect(screen.getAllByRole("checkbox")).toHaveLength(6);
  open("S / Negro");
  expect(screen.getByRole("button", { name: "Editar S / Negro" }).props.accessibilityState.expanded).toBe(true);
  expect(screen.getByRole("button", { name: "Guardar variante" })).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Guardar variante" })).toHaveLength(1);
  open("M / Negro");
  expect(screen.getAllByRole("button", { name: "Guardar variante" })).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Editar S / Negro" }).props.accessibilityState.expanded).toBe(false);
  expect(mockPush).not.toHaveBeenCalled();
});

test("saving a changed stock sends only the stock and shows Variante guardada", async () => {
  const draft = savedProduct();
  mockUpdate.mockResolvedValue(answered(draft, 0, { stock: 7 }));
  renderSaved(draft);
  open("S / Negro");
  expect(screen.getByRole("button", { name: "Guardar variante" }).props.accessibilityState.disabled).toBe(true);
  typeStock("7");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(mockUpdate).toHaveBeenCalledWith(productId, id(100), { stock: 7 });
  expect(await screen.findByText("Variante guardada.")).toBeTruthy();
  expect(screen.getByText("7 en stock")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Editar S / Negro" }).props.accessibilityState.expanded).toBe(true);
});

test("a stock refusal shows its text under Stock", async () => {
  mockUpdate.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [{ field: "stock", reason: "INVALID_STOCK" }] }));
  renderSaved();
  open("S / Negro");
  typeStock("7");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(await screen.findByText("Ingresa un número entero no negativo.")).toBeTruthy();
  expect(screen.queryByText(/Revisa los datos/)).toBeNull();
  expect((screen.getByLabelText("Stock") as unknown as { props: { value: string } }).props.value).toBe("7");
});

test("an empty stock on a saved row is refused before sending", async () => {
  renderSaved();
  open("S / Negro");
  typeStock("");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(screen.getByText("Ingresa un número entero no negativo.")).toBeTruthy();
  expect(mockUpdate).not.toHaveBeenCalled();
});

test("an inline save keeps other rows' pending edits", async () => {
  const draft = savedProduct();
  mockUpdate.mockResolvedValue(answered(draft, 0, { stock: 7 }));
  renderSaved(draft);
  const other = draft.rows[1];
  act(() => mockEditor.setDraft(setRow(mockEditor.draft!, other.ref, { salePrice: 50 })));
  open("S / Negro");
  typeStock("7");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  await screen.findByText("Variante guardada.");
  expect(mockEditor.draft!.rows[1].salePrice).toBe(50);
  expect(mockEditor.draft!.rows[0].original?.stock).toBe(7);
  expect(mockEditor.baseline!.rows[1].salePrice).toBe(39.9);
  expect(mockEditor.dirty).toBe(true);
});

test("a pending Nueva row survives an inline save of a saved row", async () => {
  const full = savedProduct();
  const nueva = full.rows[5];
  const { id: _id, original: _original, ...fresh } = nueva;
  const draft: EditorDraft = { ...full, rows: [...full.rows.slice(0, 5), { ...fresh, stock: 2 } as EditorDraft["rows"][number]] };
  const saved = { ...draft, rows: draft.rows.slice(0, 5) };
  mockUpdate.mockResolvedValue(ok(detailOf(saved, (index) => index === 0 ? { stock: 7 } : {})));
  renderSaved(draft, detailOf(saved));
  act(() => mockEditor.setDraft(setRow(mockEditor.draft!, nueva.ref, { stock: 9, salePrice: 55 })));
  open("S / Negro");
  typeStock("7");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  await screen.findByText("Variante guardada.");
  const survivor = mockEditor.draft!.rows.find((row) => row.ref === nueva.ref)!;
  expect(survivor.original).toBeUndefined();
  expect(survivor.stock).toBe(9);
  expect(survivor.salePrice).toBe(55);
  expect(mockEditor.draft!.rows).toHaveLength(6);
  expect(mockEditor.draft!.rows[0].original?.stock).toBe(7);
});

test("announcing focus does nothing on web, where findNodeHandle is unsupported", () => {
  const rn = jest.requireActual("react-native");
  const spy = jest.spyOn(rn, "findNodeHandle").mockImplementation(() => { throw new Error("unsupported"); });
  const platform = jest.replaceProperty(rn.Platform, "OS", "web");
  try { expect(() => announceFocus({})).not.toThrow(); expect(spy).not.toHaveBeenCalled(); } finally { platform.restore(); spy.mockRestore(); }
});

test("deactivate keeps other rows' pending edits", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    const draft = savedProduct();
    mockStatus.mockResolvedValue(answered(draft, 0, { status: "inactive" }));
    renderSaved(draft);
  act(() => mockEditor.setDraft(setRow(mockEditor.draft!, draft.rows[1].ref, { salePrice: 50 })));
    open("S / Negro");
    fireEvent.press(screen.getByRole("button", { name: "Desactivar variante" }));
    await act(async () => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Desactivar")!.onPress!(); });
    expect(await screen.findByText("Variante desactivada.")).toBeTruthy();
    expect(mockStatus).toHaveBeenCalledWith(productId, id(100), "inactive");
    expect(mockEditor.draft!.rows[1].salePrice).toBe(50);
    expect(mockEditor.draft!.rows[0].status).toBe("inactive");
  } finally { alert.mockRestore(); }
});

test("offline and in-doubt never show «Variante guardada.»", async () => {
  mockUpdate.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "x" }));
  renderSaved();
  open("S / Negro");
  typeStock("7");
  mockOnline = false;
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(await screen.findByText("No se pudo guardar. Revisa tu conexión e inténtalo otra vez.")).toBeTruthy();
  expect(mockUpdate).not.toHaveBeenCalled();
  mockOnline = true;
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(await screen.findByText("No se pudo confirmar si se guardó la variante. Inténtalo otra vez.")).toBeTruthy();
  expect(screen.queryByText("Variante guardada.")).toBeNull();
  expect(screen.getByRole("button", { name: "Guardar variante" }).props.accessibilityState.disabled).toBeFalsy();
  expect((screen.getByLabelText("Stock") as unknown as { props: { value: string } }).props.value).toBe("7");
});

test("tapping another row with typed changes asks to discard", () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    renderSaved();
    open("S / Negro");
    typeStock("7");
    open("M / Negro");
    expect(alert).toHaveBeenCalledWith("¿Descartar cambios?", "Se perderán los cambios que no guardaste.", expect.anything(), expect.anything());
    expect(screen.getByRole("button", { name: "Editar S / Negro" }).props.accessibilityState.expanded).toBe(true);
    act(() => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Descartar")!.onPress!(); });
    expect(screen.getByRole("button", { name: "Editar M / Negro" }).props.accessibilityState.expanded).toBe(true);
  } finally { alert.mockRestore(); }
});

test("a row with a pending bulk price shows it and saves it", async () => {
  const draft = savedProduct();
  mockUpdate.mockResolvedValue(answered(draft, 1, { salePrice: { amount: 50, currency: "PEN" } }));
  renderSaved(draft);
  act(() => mockEditor.setDraft(setRow(mockEditor.draft!, draft.rows[1].ref, { salePrice: 50 })));
  open(rowLabel(draft, draft.rows[1]));
  expect(screen.getByDisplayValue("50.00")).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(mockUpdate).toHaveBeenCalledWith(productId, id(101), { salePrice: 50 });
  expect(mockEditor.dirty).toBe(false);
});

test("delete is replaced by the pending-edits text while the product has pending edits", () => {
  const draft = savedProduct();
  const zero = { ...draft, rows: draft.rows.map((row) => ({ ...row, stock: 0, original: { ...row.original!, stock: 0 } })) };
  renderSaved(zero);
  open("S / Negro");
  expect(screen.getByRole("button", { name: "Eliminar variante" })).toBeTruthy();
  act(() => mockEditor.setDraft(setRow(mockEditor.draft!, zero.rows[1].ref, { salePrice: 50 })));
  expect(screen.queryByRole("button", { name: "Eliminar variante" })).toBeNull();
  expect(screen.getByText("Guarda o descarta los cambios del producto para eliminar esta variante.")).toBeTruthy();
});

test("deleting without pending edits removes the row and pins Variante eliminada", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    const draft = savedProduct();
    const zero = { ...draft, rows: draft.rows.map((row) => ({ ...row, stock: 0, original: { ...row.original!, stock: 0 } })) };
    const product = detailOf(zero);
    mockDelete.mockResolvedValue(ok({ ...product, variants: product.variants.slice(1) }));
    renderSaved(zero, product);
    open("S / Negro");
    fireEvent.press(screen.getByRole("button", { name: "Eliminar variante" }));
    await act(async () => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Eliminar variante")!.onPress!(); });
    expect(await screen.findByText("Variante eliminada.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Editar S / Negro" })).toBeNull();
    expect(mockDelete).toHaveBeenCalledWith(productId, id(100));
  } finally { alert.mockRestore(); }
});

test("a new variant does not announce a QR", () => {
  renderVariants(polo());
  open("S / Negro");
  expect(screen.queryByText(/QR/)).toBeNull();
});

test("the variant editor offers printing and shows no QR", () => {
  renderSaved();
  open("S / Negro");
  expect(screen.getByRole("button", { name: "Imprimir etiqueta" })).toBeTruthy();
  expect(screen.queryByText(/QR/)).toBeNull();
  expect(screen.queryByRole("image", { name: /QR/ })).toBeNull();
});

test("a Nueva row applies its values to the draft without sending", () => {
  renderVariants(polo());
  open("S / Negro");
  expect(screen.getByRole("button", { name: "Aplicar" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Quitar" })).toBeTruthy();
  typeStock("3");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
  expect(screen.getByText("3 en stock")).toBeTruthy();
});

test("an empty stock on a Nueva row counts as 0 and a fractional one is refused", () => {
  renderVariants(polo());
  const firstRow = () => within(screen.getByRole("button", { name: "Editar S / Negro" }));
  expect(firstRow().getByText("4 en stock")).toBeTruthy();
  open("S / Negro");
  typeStock("2.5");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(screen.getByText("Ingresa un número entero no negativo.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Aplicar" })).toBeTruthy();
  typeStock("");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
  expect(firstRow().getByText("Agotado")).toBeTruthy();
  expect(firstRow().queryByText("4 en stock")).toBeNull();
});

test("Cancelar on a Nueva row drops what was typed and Quitar removes the row", () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    renderVariants(polo());
    open("S / Negro");
    typeStock("9");
    fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
    act(() => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Descartar")!.onPress!(); });
    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
    open("S / Negro");
    expect((screen.getByLabelText("Stock") as unknown as { props: { value: string } }).props.value).not.toBe("9");
    fireEvent.press(screen.getByRole("button", { name: "Quitar" }));
    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
    expect(screen.getByText("Deshacer")).toBeTruthy();
  } finally { alert.mockRestore(); }
});

test("deleting a selected saved row drops it from the selection", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    const draft = savedProduct();
    const zero = { ...draft, rows: draft.rows.map((row) => ({ ...row, stock: 0, original: { ...row.original!, stock: 0 } })) };
    const product = detailOf(zero);
    mockDelete.mockResolvedValue(ok({ ...product, variants: product.variants.slice(1) }));
    renderSaved(zero, product);
    fireEvent.press(screen.getByRole("checkbox", { name: "Seleccionar S / Negro" }));
    expect(mockEditor.selection).toHaveLength(1);
    open("S / Negro");
    fireEvent.press(screen.getByRole("button", { name: "Eliminar variante" }));
    await act(async () => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Eliminar variante")!.onPress!(); });
    await screen.findByText("Variante eliminada.");
    expect(mockEditor.selection).toHaveLength(0);
  } finally { alert.mockRestore(); }
});

test("a saved answer that cannot be read is shown as in doubt", async () => {
  mockUpdate.mockResolvedValue(err({ code: "INVALID_RESPONSE", message: "x" }));
  renderSaved();
  open("S / Negro");
  typeStock("7");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(await screen.findByText("No se pudo confirmar si se guardó la variante. Inténtalo otra vez.")).toBeTruthy();
});

test("only the expanded row renders an editor with 100 variants", () => {
  const colorId = id(20);
  const draft: EditorDraft = { ...createDraft(base), saved: true,
    options: [{ id: colorId, name: "Color", saved: true, marked: false, valueForExistingVariants: null, values: Array.from({ length: 100 }, (_, index) => ({ id: id(1000 + index), name: `C${index}`, saved: true, marked: false })) }],
    rows: Array.from({ length: 100 }, (_, index) => ({ ref: id(2000 + index), id: id(2000 + index), combination: { [colorId]: id(1000 + index) }, sku: null, salePrice: 10, purchasePrice: null, volumePrices: [], stock: 1,
      status: "active" as const, hasOrders: false, marked: false, copiedFromInactive: false, photoId: null, original: { sku: null, salePrice: 10, purchasePrice: null, stock: 1, volumePrices: [], photoId: null } })) };
  renderSaved(draft);
  open("C0");
  expect(screen.getAllByLabelText(/^Precio de venta/)).toHaveLength(1);
});

test("editing the price of the selected variants replaces it only on them", () => {
  renderVariants(polo());
  fireEvent.press(screen.getByRole("button", { name: "L" }));
  fireEvent.press(screen.getByRole("button", { name: "Editar precio" }));
  expect(screen.getByText("Aplicar a las 2 seleccionadas (talla L).")).toBeTruthy();
  expect(screen.getByText("Reemplaza el valor actual de cada variante.")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText(/Editar precio de venta/), "42.90");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar a 2" }));
  expect(screen.getAllByText(/^S\/\s?42\.90$/)).toHaveLength(2);
  expect(screen.getAllByText(/^S\/\s?39\.90$/)).toHaveLength(4);
});

test("a stock edit with saved variants selected applies to all of them", () => {
  const draft = polo();
  const saved: EditorDraft = { ...draft, saved: true, rows: draft.rows.map((row, index) => index < 4 ? { ...row, id: id(100 + index), original: { sku: null, salePrice: 39.9, purchasePrice: null, stock: row.stock, volumePrices: [], photoId: null } } : row) };
  renderVariants(saved);
  fireEvent.press(screen.getByRole("button", { name: "Todas" }));
  fireEvent.press(screen.getByRole("button", { name: "Editar stock" }));
  expect(screen.getByRole("button", { name: "Aplicar a 6" })).toBeTruthy();
});

test("a row removed from a new product is marked with Deshacer and leaves the counter", () => {
  const draft = polo();
  const removed = removeRow(draft, draft.rows[1].ref);
  if (!removed.success) throw new Error("remove");
  renderVariants(removed.data);
  expect(screen.getByText("5 de 100 variantes")).toBeTruthy();
  expect(screen.getByText("Se quitará")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "Seleccionar M / Negro" }).props.accessibilityState.disabled).toBe(true);
  fireEvent.press(screen.getByRole("button", { name: "Deshacer" }));
  expect(screen.getByText("6 de 100 variantes")).toBeTruthy();
  expect(checked("M / Negro")).toBe(false);
});

test("a deactivated variant is shown as such and is never selected by a chip", () => {
  const product = { id: productId, name: "Polo", description: null, hidden: false, photos: [], currency: "PEN" as const, qrCode: id(1), createdAt: "", updatedAt: "", structureVersion: 1, categories: [],
    options: [{ id: id(1), name: "Talla", values: named(10, ["S", "M"]) }],
    variants: named(10, ["S", "M"]).map((value, index) => ({ id: id(100 + index), combination: [{ optionId: id(1), valueId: value.id }], sku: null, salePrice: { amount: 10, currency: "PEN" as const }, purchasePrice: null, volumePrices: [], qrCode: id(200 + index), status: index === 1 ? "inactive" : "active", stock: 2, hasOrders: false, photoId: null })) };
  renderVariants(draftFromProduct(product));
  expect(screen.getByText("2 de 100 variantes · 1 desactivada")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Todas" }));
  expect([checked("S"), checked("M")]).toEqual([true, false]);
  expect(screen.getByRole("checkbox", { name: "Seleccionar M" }).props.accessibilityState.disabled).toBe(true);
});

function Capture({ onEditor }: { onEditor: (editor: ReturnType<typeof useProductEditor>) => void }) {
  onEditor(useProductEditor());
  return null;
}

test("a bulk price edit on the variant of a product that had no options survives the save", async () => {
  const simple = { id: productId, name: "Camisa", currency: "PEN", photos: [], structureVersion: 1, categories: [], options: [],
    variants: [{ id: id(40), qrCode: id(50), combination: [], salePrice: { amount: 20, currency: "PEN" }, stock: 1, status: "active", volumePrices: [], hasOrders: false, photoId: null }] };
  mockLoad.mockResolvedValue(ok(simple));
  mockSave.mockResolvedValue(ok({ product: simple, catalogEmptied: false }));
  let editor!: ReturnType<typeof useProductEditor>;
  render(<ProductEditorProvider upload={jest.fn() as never}><ProductManagementScreen /><Capture onEditor={(value) => { editor = value; }} /></ProductEditorProvider>);
  await screen.findByLabelText("Nombre *");
  const withTalla = must(addOption(editor.draft!, { id: id(1), name: "Talla", values: named(10, ["S", "M"]), valueForExistingVariants: id(10) }));
  const edited = applyBulk(withTalla, [withTalla.rows[0].ref], { salePrice: 50 }).draft;
  act(() => editor.setDraft(edited));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  expect(mockSave.mock.calls[0][0].draft.rows.find((row: { id: string | null }) => row.id === id(40)).salePrice).toBe(50);
});

test("a save rejected because a marked value now has orders shows the reason on the value in Opciones", async () => {
  const colorId = id(20);
  const saved = { id: productId, name: "Camisa", currency: "PEN", photos: [], structureVersion: 1, categories: [], options: [{ id: colorId, name: "Color", values: [{ id: id(30), name: "Negro" }, { id: id(31), name: "Azul" }] }],
    variants: [30, 31].map((value, index) => ({ id: id(40 + index), qrCode: id(50 + index), combination: [{ optionId: colorId, valueId: id(value) }], salePrice: { amount: 20, currency: "PEN" }, stock: 0, status: "active", volumePrices: [], hasOrders: false, photoId: null })) };
  mockLoad.mockResolvedValue(ok(saved));
  mockSave.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [{ scope: "variant", variantId: id(41), field: "id", reason: "VARIANT_HAS_ORDERS" }] }));
  let editor!: ReturnType<typeof useProductEditor>;
  let showOptions: (show: boolean) => void = () => {};
  function Gate() { const [show, setShow] = useState(false); useEffect(() => { showOptions = setShow; }, []); return show ? <OptionsScreen /> : null; }
  render(<ProductEditorProvider upload={jest.fn() as never}><ProductManagementScreen /><Capture onEditor={(value) => { editor = value; }} /><Gate /></ProductEditorProvider>);
  await screen.findByLabelText("Nombre *");
  const marked = removeValue(editor.draft!, id(31));
  if (!marked.success) throw new Error("mark");
  act(() => editor.setDraft(marked.data));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  expect(await screen.findByText("Revisa las opciones y valores marcados.")).toBeTruthy();
  expect(screen.queryByText("Revisa esta variante.")).toBeNull();
  act(() => showOptions(true));
  fireEvent.press(screen.getByRole("button", { name: "Editar Color" }));
  expect(screen.getByText("No se puede eliminar «Azul»: ahora tiene pedidos o stock.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Deshacer" }));
  expect(screen.queryByText("No se puede eliminar «Azul»: ahora tiene pedidos o stock.")).toBeNull();
});

test("a cleared base price does not block saving once the product has options", async () => {
  const simple = { id: productId, name: "Camisa", currency: "PEN", photos: [], structureVersion: 1, categories: [], options: [],
    variants: [{ id: id(40), qrCode: id(50), combination: [], salePrice: { amount: 20, currency: "PEN" }, stock: 1, status: "active", volumePrices: [], hasOrders: false, photoId: null }] };
  mockLoad.mockResolvedValue(ok(simple));
  mockSave.mockResolvedValue(ok({ product: simple, catalogEmptied: false }));
  let editor!: ReturnType<typeof useProductEditor>;
  render(<ProductEditorProvider upload={jest.fn() as never}><ProductManagementScreen /><Capture onEditor={(value) => { editor = value; }} /></ProductEditorProvider>);
  fireEvent.changeText(await screen.findByLabelText(/Precio de venta/), "");
  act(() => editor.setDraft(must(addOption(editor.draft!, { id: id(1), name: "Talla", values: named(10, ["S", "M"]), valueForExistingVariants: id(10) }))));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  expect(mockSave).toHaveBeenCalledTimes(1);
});

const typePrice = (value: string) => fireEvent.changeText(screen.getByLabelText(/Precio de venta/), value);

test("Desactivar variante is not styled as the destructive Eliminar variante", () => {
  const full = savedProduct();
  const empty: EditorDraft = { ...full, rows: full.rows.map((row) => ({ ...row, stock: 0, original: { sku: null, salePrice: 39.9, purchasePrice: null, stock: 0, volumePrices: [], photoId: null } })) };
  renderSaved(empty);
  open("S / Negro");
  expect(screen.getByRole("button", { name: "Eliminar variante" })).toHaveStyle({ backgroundColor: Colors.light.destructive });
  expect(screen.getByRole("button", { name: "Desactivar variante" })).not.toHaveStyle({ backgroundColor: Colors.light.destructive });
  expect(screen.getByRole("button", { name: "Desactivar variante" })).toHaveStyle({ backgroundColor: Colors.light.secondary });
});

test("after Guardar variante the confirmation reads as success and the editor offers Cerrar instead of Cancelar", async () => {
  const draft = savedProduct();
  mockUpdate.mockResolvedValue(answered(draft, 0, { stock: 7 }));
  renderSaved(draft);
  open("S / Negro");
  expect(screen.getByRole("button", { name: "Cancelar" })).toBeTruthy();
  typeStock("7");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  const notice = await screen.findByText("Variante guardada.");
  expect(notice).toHaveStyle({ color: Colors.light.success });
  expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
  expect(screen.getByRole("button", { name: "Editar S / Negro" }).props.accessibilityState.expanded).toBe(false);
});

test("Variante guardada disappears while the fields differ from the saved values", async () => {
  const draft = savedProduct();
  mockUpdate.mockResolvedValue(answered(draft, 0, { stock: 7 }));
  renderSaved(draft);
  open("S / Negro");
  typeStock("7");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(await screen.findByText("Variante guardada.")).toBeTruthy();
  typeStock("8");
  expect(screen.queryByText("Variante guardada.")).toBeNull();
});

test("the bulk actions bar also shows while a row is expanded and chips select variants", () => {
  renderSaved();
  open("S / Negro");
  expect(screen.queryByRole("button", { name: "Editar precio" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "L" }));
  expect(screen.getAllByText("2 seleccionadas").length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Editar precio" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Editar stock" })).toBeTruthy();
});

test("the Seleccionar heading says what selecting is for", () => {
  renderSaved();
  expect(screen.getByText("Selecciona variantes para cambiar su precio, stock o foto a la vez")).toBeTruthy();
});

test("an invalid price on a saved row is flagged on leaving the field and disables Guardar variante", async () => {
  renderSaved();
  open("S / Negro");
  typeStock("7");
  expect(screen.getByRole("button", { name: "Guardar variante" }).props.accessibilityState.disabled).toBe(false);
  typePrice("0");
  fireEvent(screen.getByLabelText(/Precio de venta/), "blur");
  expect(screen.getByText("Ingresa un precio mayor que cero, con hasta dos decimales.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Guardar variante" }).props.accessibilityState.disabled).toBe(true);
  expect(mockUpdate).not.toHaveBeenCalled();
  typePrice("12.50");
  expect(screen.queryByText("Ingresa un precio mayor que cero, con hasta dos decimales.")).toBeNull();
  expect(screen.getByRole("button", { name: "Guardar variante" }).props.accessibilityState.disabled).toBe(false);
});

// Volume prices of the expanded rows (T8)
const priceField = () => screen.getByLabelText("Precio de venta *") as unknown as { props: { value: string } };
const pendingTiers = (ref: string, tiers: { minQuantity: number; unitPrice: number }[]) => act(() => mockEditor.setRowTiers(ref, tiers));

test("the link under Precio de venta of a saved row opens the volume prices screen with the row and its typed price", () => {
  const draft = savedProduct();
  renderSaved(draft);
  open("S / Negro");
  expect(screen.getByRole("link", { name: "Agregar precios por volumen" })).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "45");
  fireEvent.press(screen.getByRole("link", { name: "Agregar precios por volumen" }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/products/[productId]/volume-prices", params: { productId, target: draft.rows[0].ref, scope: "row", salePrice: "45" } });
});

test("returning from the volume prices screen leaves the same row expanded with its typed price and the link updated", () => {
  const draft = savedProduct();
  renderSaved(draft);
  open("S / Negro");
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "45");
  pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 30 }]);
  expect(screen.getByRole("button", { name: "Editar S / Negro" }).props.accessibilityState.expanded).toBe(true);
  expect(priceField().props.value).toBe("45");
  expect(screen.getByRole("link", { name: "Precios por volumen, 1 tramo" })).toBeTruthy();
});

test("changing only the tiers enables Guardar variante, sends only the tiers and collapsing asks to discard", async () => {
  const draft = savedProduct();
  mockUpdate.mockResolvedValue(answered(draft, 0, { volumePrices: [{ minQuantity: 10, unitPrice: { amount: 30, currency: "PEN" } }] }));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    renderSaved(draft);
    open("S / Negro");
    expect(screen.getByRole("button", { name: "Guardar variante" }).props.accessibilityState.disabled).toBe(true);
    pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 30 }]);
    expect(screen.getByRole("button", { name: "Guardar variante" }).props.accessibilityState.disabled).toBe(false);
    fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
    expect(alert).toHaveBeenCalledWith("¿Descartar cambios?", "Se perderán los cambios que no guardaste.", expect.anything(), expect.anything());
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
    expect(mockUpdate).toHaveBeenCalledWith(productId, id(100), { volumePrices: [{ minQuantity: 10, unitPrice: 30 }] });
    expect(await screen.findByText("Variante guardada.")).toBeTruthy();
    expect(mockEditor.rowTiers).toEqual({});
    expect(mockEditor.draft!.rows[0].volumePrices).toEqual([{ minQuantity: 10, unitPrice: 30 }]);
  } finally { alert.mockRestore(); }
});

test("a price not above a tier is refused before sending, under Precio de venta", async () => {
  const draft = savedProduct();
  renderSaved(draft);
  open("S / Negro");
  pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 30 }]);
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "30");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(screen.getByText("Debe ser mayor que el precio desde 10 unidades (S/ 30.00).")).toBeTruthy();
});

test("core refusing the sale price because of a tier shows the tier it named under Precio de venta", async () => {
  mockUpdate.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [{ field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minQuantity: 10, minimum: 8 }] }));
  renderSaved();
  open("S / Negro");
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "7");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(await screen.findByText("Debe ser mayor que el precio desde 10 unidades (S/ 8.00).")).toBeTruthy();
});

test("Aplicar of a «Nueva» row refuses a price below its tier and applies the tiers with the row", () => {
  const draft = polo();
  renderSaved(draft, detailOf(draft));
  open("S / Negro");
  pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 30 }]);
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "25");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(screen.getByText("Debe ser mayor que el precio desde 10 unidades (S/ 30.00).")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Aplicar" })).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "40");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(mockEditor.draft!.rows[0].volumePrices).toEqual([{ minQuantity: 10, unitPrice: 30 }]);
  expect(mockEditor.rowTiers).toEqual({});
});

test("deactivating a row keeps the volume prices typed for it and still asks to discard", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    const draft = savedProduct();
    mockStatus.mockResolvedValue(answered(draft, 0, { status: "inactive" }));
    renderSaved(draft);
    open("S / Negro");
    pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 30 }]);
    fireEvent.press(screen.getByRole("button", { name: "Desactivar variante" }));
    await act(async () => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Desactivar")!.onPress!(); });
    expect(mockStatus).toHaveBeenCalledWith(productId, id(100), "inactive");
    expect(mockEditor.draft!.rows[0].status).toBe("inactive");
    expect(mockEditor.rowTiers[draft.rows[0].ref]).toEqual([{ minQuantity: 10, unitPrice: 30 }]);
    alert.mockClear();
    fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
    expect(alert).toHaveBeenCalledWith("¿Descartar cambios?", "Se perderán los cambios que no guardaste.", expect.anything(), expect.anything());
  } finally { alert.mockRestore(); }
});

test("a saved row's link turns into «revisa 1 tramo» when the price is not above a tier, until the price is edited", async () => {
  const draft = savedProduct();
  renderSaved(draft);
  open("S / Negro");
  pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 30 }]);
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "30");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" })).toBeTruthy();
  expect(screen.getByText("Precios por volumen · revisa 1 tramo")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "45");
  expect(screen.getByRole("link", { name: "Precios por volumen, 1 tramo" })).toBeTruthy();
});

test("a tier core refused turns the row's link into «revisa 1 tramo»; looking at the tiers keeps it and only new tiers clear it", async () => {
  mockUpdate.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [{ field: "volumePrices", reason: "NOT_DECREASING", tierIndex: 1 }] }));
  const draft = savedProduct();
  renderSaved(draft);
  open("S / Negro");
  pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 30 }]);
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" })).toBeTruthy();
  expect(screen.getByText("Revisa los precios por volumen.")).toBeTruthy();
  fireEvent.press(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" }));
  expect(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" })).toBeTruthy();
  pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 25 }]);
  expect(screen.getByRole("link", { name: "Precios por volumen, 1 tramo" })).toBeTruthy();
});

test("a «Nueva» row's link turns into «revisa 1 tramo» when Aplicar refuses a price below its tier", () => {
  const draft = polo();
  renderSaved(draft, detailOf(draft));
  open("S / Negro");
  pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 30 }]);
  fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "25");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" })).toBeTruthy();
  fireEvent.press(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" }));
  expect(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" })).toBeTruthy();
  expect(screen.getByText("Debe ser mayor que el precio desde 10 unidades (S/ 30.00).")).toBeTruthy();
  pendingTiers(draft.rows[0].ref, [{ minQuantity: 10, unitPrice: 20 }]);
  expect(screen.getByRole("link", { name: "Precios por volumen, 1 tramo" })).toBeTruthy();
  expect(screen.queryByText(/Debe ser mayor que el precio desde/)).toBeNull();
});

/** A saved product with two colors; «Negro» has a tier at S/ 8.00 from 10 units. */
const withTier = () => {
  const colorId = id(20);
  return { id: productId, name: "Camisa", currency: "PEN", photos: [], structureVersion: 1, hidden: false, categories: [], options: [{ id: colorId, name: "Color", values: [{ id: id(30), name: "Negro" }, { id: id(31), name: "Azul" }] }],
    variants: [30, 31].map((value, index) => ({ id: id(40 + index), qrCode: id(50 + index), combination: [{ optionId: colorId, valueId: id(value) }], salePrice: { amount: 20, currency: "PEN" }, stock: 3, status: "active",
      volumePrices: index === 0 ? [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }] : [], hasOrders: false, photoId: null })) };
};

async function bulkPriceBelowTier() {
  mockLoad.mockResolvedValue(ok(withTier()));
  let editor!: ReturnType<typeof useProductEditor>;
  render(<ProductEditorProvider upload={jest.fn() as never}><ProductManagementScreen /><Capture onEditor={(value) => { editor = value; }} /><VariantsScreen /></ProductEditorProvider>);
  await screen.findByLabelText("Nombre *");
  act(() => editor.setDraft(applyBulk(editor.draft!, editor.draft!.rows.map((row) => row.ref), { salePrice: 7 }).draft));
}

test("Guardar with a bulk price below a tier marks the collapsed row, announces and sends nothing", async () => {
  const scroll = jest.spyOn(FlatList.prototype, "scrollToIndex").mockImplementation(() => {});
  try {
    await bulkPriceBelowTier();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByText("No se guardó: revisa 1 variante marcada.")).toBeTruthy();
    expect(screen.getByText("Precio por debajo de un precio por volumen (S/ 8.00 desde 10 unidades)")).toBeTruthy();
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ index: 0 }));
  } finally { scroll.mockRestore(); }
});

test("expanding the row marked by Guardar shows the price error under Precio de venta and «revisa 1 tramo», not the collapsed text", async () => {
  const scroll = jest.spyOn(FlatList.prototype, "scrollToIndex").mockImplementation(() => {});
  try {
    await bulkPriceBelowTier();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
    open("Negro");
    expect(screen.getAllByText("Debe ser mayor que el precio desde 10 unidades (S/ 8.00).")).toHaveLength(1);
    expect(screen.queryByText("Precio por debajo de un precio por volumen (S/ 8.00 desde 10 unidades)")).toBeNull();
    expect(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" })).toBeTruthy();
    expect(screen.getByText("Precios por volumen · revisa 1 tramo")).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText("Precio de venta *"), "10");
    expect(screen.queryByText("Debe ser mayor que el precio desde 10 unidades (S/ 8.00).")).toBeNull();
    expect(screen.getByRole("link", { name: "Precios por volumen, 1 tramo" })).toBeTruthy();
  } finally { scroll.mockRestore(); }
});

test("core's SALE_PRICE_NOT_ABOVE_VOLUME_PRICE marks the same row", async () => {
  mockLoad.mockResolvedValue(ok(withTier()));
  mockSave.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [{ scope: "variant", variantId: id(40), field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minQuantity: 10, minimum: 8 }] }));
  let editor!: ReturnType<typeof useProductEditor>;
  render(<ProductEditorProvider upload={jest.fn() as never}><ProductManagementScreen /><Capture onEditor={(value) => { editor = value; }} /><VariantsScreen /></ProductEditorProvider>);
  await screen.findByLabelText("Nombre *");
  act(() => editor.setDraft(setRow(editor.draft!, editor.draft!.rows[1].ref, { stock: 4 })));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(await screen.findByText("No se guardó: revisa 1 variante marcada.")).toBeTruthy();
  expect(screen.getByText("Precio por debajo de un precio por volumen (S/ 8.00 desde 10 unidades)")).toBeTruthy();
});

test("an unscoped zod issue on a tier of a product with options shows the form message", async () => {
  mockLoad.mockResolvedValue(ok(withTier()));
  mockSave.mockResolvedValue(err({ code: "INVALID_INPUT", message: "x", issues: [{ field: "variants.0.volumePrices.0.unitPrice", reason: "INVALID_TYPE" }] }));
  let editor!: ReturnType<typeof useProductEditor>;
  render(<ProductEditorProvider upload={jest.fn() as never}><ProductManagementScreen /><Capture onEditor={(value) => { editor = value; }} /></ProductEditorProvider>);
  await screen.findByLabelText("Nombre *");
  act(() => editor.setDraft(setRow(editor.draft!, editor.draft!.rows[1].ref, { stock: 4 })));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  expect(await screen.findByText("Revisa los datos del producto.")).toBeTruthy();
});

test("the list scrolls to the first mark but not when a mark is removed", async () => {
  const scroll = jest.spyOn(FlatList.prototype, "scrollToIndex").mockImplementation(() => {});
  try {
    mockLoad.mockResolvedValue(ok({ ...withTier(), variants: withTier().variants.map((variant) => ({ ...variant, volumePrices: [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }] })) }));
    let editor!: ReturnType<typeof useProductEditor>;
    render(<ProductEditorProvider upload={jest.fn() as never}><ProductManagementScreen /><Capture onEditor={(value) => { editor = value; }} /><VariantsScreen /></ProductEditorProvider>);
    await screen.findByLabelText("Nombre *");
    act(() => editor.setDraft(applyBulk(editor.draft!, editor.draft!.rows.map((row) => row.ref), { salePrice: 7 }).draft));
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ index: 0 }));
    scroll.mockClear();
    const [, second] = editor.draft!.rows;
    act(() => editor.setErrors({ ...editor.errors, rows: { [second.ref]: editor.errors.rows[second.ref] } }));
    expect(scroll).not.toHaveBeenCalled();
  } finally { scroll.mockRestore(); }
});

// Photo per variant (T3)
const photoIds = [id(801), id(802), id(803)];
const seedPhotos = (count = 3) => act(() => mockEditor.photos.reset(photoIds.slice(0, count).map((photoId, index) => ({ id: photoId, url: `https://cdn.example/${index + 1}.jpg` }))));
const choosePhotoFor = (...names: string[]) => { for (const name of names) fireEvent.press(screen.getByRole("checkbox", { name: `Seleccionar ${name}` })); fireEvent.press(screen.getByRole("button", { name: "Elegir foto" })); };

test("Elegir foto in the menu opens the sheet for the selected variants", () => {
  renderSaved();
  seedPhotos();
  fireEvent.press(screen.getByRole("button", { name: "Negro" }));
  fireEvent.press(screen.getByRole("button", { name: "Elegir foto" }));
  expect(screen.getByRole("header", { name: "Elegir foto" })).toBeTruthy();
  expect(screen.getByText("Para 3 variantes")).toBeTruthy();
  expect(screen.getByText("Aplicar a las 3 seleccionadas (color Negro).")).toBeTruthy();
});

test("reads Selecciona variantes para cambiar su precio, stock o foto a la vez", () => {
  renderSaved();
  expect(screen.getByText("Selecciona variantes para cambiar su precio, stock o foto a la vez")).toBeTruthy();
});

test("shows the chosen photo thumbnail on each row when the product has photos", () => {
  const draft = savedProduct();
  renderSaved({ ...draft, rows: draft.rows.map((row, index) => index === 0 ? { ...row, photoId: photoIds[1] } : row) });
  expect(screen.queryAllByTestId("variant-photo", { includeHiddenElements: true })).toHaveLength(0);
  seedPhotos();
  expect(screen.getAllByTestId("variant-photo", { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getAllByTestId("variant-photo-empty")).toHaveLength(5);
  expect(screen.getByRole("button", { name: "Editar S / Negro, foto 2 de 3" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Editar M / Negro, sin foto elegida" })).toBeTruthy();
});

test("a chosen photo marked in Fotos is dimmed and named with its mark", () => {
  const draft = savedProduct();
  renderSaved({ ...draft, rows: draft.rows.map((row, index) => index === 0 ? { ...row, photoId: photoIds[1] } : row) });
  seedPhotos();
  act(() => mockEditor.photos.general.mark(photoIds[1]));
  expect(screen.getByRole("button", { name: "Editar S / Negro, foto 2 de 3, se eliminará al guardar" })).toBeTruthy();
});

test("Aplicar keeps the chosen photo pending until Guardar", () => {
  renderSaved();
  seedPhotos();
  choosePhotoFor("S / Negro");
  expect(screen.getByText("Para S / Negro")).toBeTruthy();
  expect(screen.queryByText(/Aplicar a las/)).toBeNull();
  expect(screen.getByRole("radio", { name: "Sin foto" }).props.accessibilityState.checked).toBe(true);
  fireEvent.press(screen.getByRole("radio", { name: "Foto 1 de 3, principal" }));
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(screen.queryByText("Para S / Negro")).toBeNull();
  expect(mockEditor.draft!.rows[0].photoId).toBe(photoIds[0]);
  expect(mockEditor.draft!.rows[1].photoId).toBeNull();
  expect(mockEditor.dirty).toBe(true);
  expect(mockSave).not.toHaveBeenCalled();
  expect(checked("S / Negro")).toBe(true);
});

test("Sin foto and Aplicar clear the choice of the selected variants", () => {
  const draft = savedProduct();
  renderSaved({ ...draft, rows: draft.rows.map((row, index) => index === 0 ? { ...row, photoId: photoIds[1] } : row) });
  seedPhotos();
  choosePhotoFor("S / Negro");
  expect(screen.getByRole("radio", { name: "Foto 2 de 3" }).props.accessibilityState.checked).toBe(true);
  fireEvent.press(screen.getByRole("radio", { name: "Sin foto" }));
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(mockEditor.draft!.rows[0].photoId).toBeNull();
  expect(screen.getByRole("button", { name: "Editar S / Negro, sin foto elegida" })).toBeTruthy();
});

test("Hacer principal on a chosen photo keeps the rows on that photo", () => {
  const draft = savedProduct();
  renderSaved({ ...draft, rows: draft.rows.map((row, index) => index === 0 ? { ...row, photoId: photoIds[1] } : row) });
  seedPhotos();
  act(() => mockEditor.photos.general.makePrimary(photoIds[1]));
  expect(screen.getByRole("button", { name: "Editar S / Negro, foto 1 de 3" })).toBeTruthy();
  expect(mockEditor.draft!.rows[0].photoId).toBe(photoIds[1]);
});

test("a product without photos shows no thumbnails on its rows", () => {
  renderSaved();
  expect(screen.queryAllByTestId("variant-photo-empty")).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Editar S / Negro" })).toBeTruthy();
});

test("a row marked PHOTO_NOT_FOUND keeps its error text", () => {
  renderSaved();
  act(() => mockEditor.setErrors({ ...mockEditor.errors, rows: { [mockEditor.draft!.rows[0].ref]: "La foto elegida ya no está en el producto. Recarga el producto para ver sus fotos actuales." } }));
  expect(screen.getByText("La foto elegida ya no está en el producto. Recarga el producto para ver sus fotos actuales.")).toBeTruthy();
});

test("upload progress in Fotos does not re-render the variant rows", async () => {
  const pending: ((answer: unknown) => void)[] = [];
  mockUploadImage.mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
  const draft = savedProduct();
  renderSaved({ ...draft, rows: draft.rows.map((row, index) => ({ ...row, photoId: photoIds[index % 2] })) });
  seedPhotos(2);
  expect(mockImageRender).toHaveBeenCalled();
  await act(async () => { mockEditor.photos.general.add([1, 2, 3].map((n) => ({ uri: `file:///p${n}.jpg`, width: 10, height: 10 }))); });
  mockImageRender.mockClear();
  // The first upload fails and the waiting third one starts: the field changes, the thumbnails do not.
  await act(async () => { pending[0]({ success: false, error: { code: "NETWORK", message: "x" } }); });
  expect(pending).toHaveLength(3);
  expect(mockImageRender).not.toHaveBeenCalled();
});

test("Guardar variante does not save a pending chosen photo and blocks Eliminar variante", async () => {
  const draft = savedProduct();
  const zero = { ...draft, rows: draft.rows.map((row) => ({ ...row, stock: 0, original: { ...row.original!, stock: 0 } })) };
  renderSaved(zero);
  seedPhotos();
  act(() => mockEditor.setDraft(applyBulk(mockEditor.draft!, [zero.rows[0].ref], { photoId: photoIds[0] }).draft));
  open("S / Negro, foto 1 de 3");
  expect(screen.queryByRole("button", { name: "Eliminar variante" })).toBeNull();
  expect(screen.getByText("Guarda o descarta los cambios del producto para eliminar esta variante.")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText(/Precio de venta/), "50");
  mockUpdate.mockResolvedValue(answered(zero, 0, { salePrice: { amount: 50, currency: "PEN" }, photoId: null }));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(mockUpdate).toHaveBeenCalledWith(productId, id(100), { salePrice: 50 });
  expect(mockEditor.draft!.rows[0].photoId).toBe(photoIds[0]);
  expect(mockEditor.draft!.rows[0].original?.photoId).toBeNull();
});

/** The variants of a business with two warehouses: 4 units of each variant in «Principal» and 1 in «Surco». */
async function renderInWarehouses(draft: EditorDraft) {
  mockPlaces = branchesOn;
  mockStockRead.mockResolvedValue(ok({ warehouses: branchesOn.warehouses, variants: draft.rows.map((row) => ({ variantId: row.id, units: [{ warehouseId: "w1", quantity: 4 }, { warehouseId: "w2", quantity: 1 }] })) }));
  renderSaved(draft);
  await act(async () => {});
}
const summed = () => { const draft = savedProduct(); return { ...draft, rows: draft.rows.map((row) => ({ ...row, stock: 5, original: { ...row.original!, stock: 5 } })) }; };
const pick = (name: string) => {
  fireEvent.press(screen.getByTestId("warehouse-picker"));
  fireEvent.press(screen.getByRole("button", { name: new RegExp(`^${name}: \\d+$`) }));
};

test("«Todos los almacenes» sums the variants and writes no stock", async () => {
  await renderInWarehouses(summed());
  expect(screen.getByText("Stock total")).toBeTruthy();
  expect(screen.getByText("30")).toBeTruthy();
  open("S / Negro");
  expect(screen.getByLabelText("Stock total").props.editable).toBe(false);
  expect(screen.getByText("Elige un almacén para cambiarlo")).toBeTruthy();
  fireEvent.press(screen.getByRole("checkbox", { name: "Seleccionar S / Negro" }));
  expect(screen.getByRole("button", { name: "Editar stock" }).props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(screen.getByLabelText(/Precio de venta/), "50");
  mockUpdate.mockResolvedValue(answered(summed(), 0, { salePrice: { amount: 50, currency: "PEN" } }));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(mockUpdate).toHaveBeenCalledWith(productId, id(100), { salePrice: 50 });
});

test("the chosen warehouse scopes the list, the total and the count that is saved", async () => {
  await renderInWarehouses(summed());
  pick("Surco");
  expect(screen.getByText("Stock en Surco")).toBeTruthy();
  expect(screen.getByText("6")).toBeTruthy();
  open("S / Negro");
  expect(screen.getByText("5 en todos los almacenes")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Stock en Surco"), "8");
  mockUpdate.mockResolvedValue(ok(detailOf(summed(), (index) => ({ stock: index === 0 ? 8 : 1 }))));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
  expect(mockUpdate).toHaveBeenCalledWith(productId, id(100), { stock: 8, warehouseId: "w2" });
});

test("a count typed in an open row is discarded only after asking, and never moves to the other warehouse", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const answer = (text: string) => act(() => (alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[]).find((button) => button.text === text)!.onPress?.());
  try {
    await renderInWarehouses(summed());
    pick("Surco");
    open("S / Negro");
    fireEvent.changeText(screen.getByLabelText(/Precio de venta/), "50");
    fireEvent.changeText(screen.getByLabelText("Stock en Surco"), "8");
    pick("Principal");
    answer("Seguir editando");
    expect(screen.getByLabelText("Stock en Surco").props.value).toBe("8");
    pick("Principal");
    answer("Descartar y cambiar");
    expect(screen.getByLabelText("Stock en Principal").props.value).toBe("4");
    expect(screen.getByLabelText(/Precio de venta/).props.value).toBe("50");
    // Core answers a save without stock with the units of every warehouse.
    mockUpdate.mockResolvedValue(answered(summed(), 0, { salePrice: { amount: 50, currency: "PEN" } }));
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar variante" })));
    expect(mockUpdate).toHaveBeenCalledWith(productId, id(100), { salePrice: 50, warehouseId: "w1" });
    expect(mockEditor.draft!.rows.map((row) => row.stock)).toEqual([4, 4, 4, 4, 4, 4]);
  } finally { alert.mockRestore(); }
});

test("a status change keeps the counts of the chosen warehouse", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    const draft = savedProduct();
    // Core answers a status change with the units of every warehouse.
    mockStatus.mockResolvedValue(ok(detailOf(draft, (index) => ({ stock: 99, ...(index === 0 ? { status: "inactive" } : {}) }))));
    await renderInWarehouses(draft);
    act(() => mockEditor.setWarehouse({ id: "w1", name: "Principal" }));
    open("S / Negro");
    fireEvent.press(screen.getByRole("button", { name: "Desactivar variante" }));
    await act(async () => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Desactivar")!.onPress!(); });
    expect(mockEditor.draft!.rows[0]).toMatchObject({ status: "inactive", stock: 4 });
    expect(mockEditor.detail!.variants.map((variant) => variant.stock)).toEqual(draft.rows.map((row) => row.stock));
  } finally { alert.mockRestore(); }
});

test("deactivating a variant with a warehouse chosen keeps that warehouse's count on screen, not the sum", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    // Core answers a status change with the units of every warehouse: 5, of which «Surco» has 1.
    mockStatus.mockResolvedValue(answered(summed(), 0, { status: "inactive" }));
    await renderInWarehouses(summed());
    pick("Surco");
    open("S / Negro");
    fireEvent.press(screen.getByRole("button", { name: "Desactivar variante" }));
    await act(async () => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Desactivar")!.onPress!(); });
    expect(await screen.findByText("Variante desactivada.")).toBeTruthy();
    expect(mockEditor.draft!.rows[0]).toMatchObject({ status: "inactive", stock: 1 });
    expect(mockEditor.detail!.variants[0]!.stock).toBe(1);
    expect(screen.queryByText("5 en stock")).toBeNull();
  } finally { alert.mockRestore(); }
});

test("deleting a variant keeps the counts of the chosen warehouse", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    const draft = summed();
    await renderInWarehouses(draft);
    act(() => mockEditor.recount((variantId) => variantId === id(100) ? 0 : 1, false));
    act(() => mockEditor.setWarehouse({ id: "w2", name: "Surco" }));
    open("S / Negro");
    // Core answers a deletion with the units of every warehouse.
    const after = detailOf(draft);
    mockDelete.mockResolvedValue(ok({ ...after, variants: after.variants.slice(1) }));
    fireEvent.press(screen.getByRole("button", { name: "Eliminar variante" }));
    await act(async () => { (alert.mock.calls[0][2] as { text: string; onPress?: () => void }[]).find((button) => button.text === "Eliminar variante")!.onPress!(); });
    expect(mockEditor.draft!.rows.map((row) => row.stock)).toEqual([1, 1, 1, 1, 1]);
  } finally { alert.mockRestore(); }
});
