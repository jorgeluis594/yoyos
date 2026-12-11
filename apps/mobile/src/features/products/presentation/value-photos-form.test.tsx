import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { ok, err } from "@shared/functional";
import ProductManagementScreen from "@mobile/features/products/presentation/product-management-screen";
import { ProductEditorProvider, useProductEditor } from "@mobile/features/products/presentation/product-editor-state";

const mockLoadProduct = jest.fn();
const mockSaveProduct = jest.fn();
const mockUpload = jest.fn();
const mockGuard = jest.fn();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [productId, colorId, redId, blueId] = [id(1), id(20), id(21), id(22)];
const savedPhoto = { id: id(700), url: "https://cdn.example/rojo.jpg" };
const product = {
  id: productId, name: "Camisa", currency: "PEN", photos: [], structureVersion: 1, hidden: false, categories: [],
  options: [{ id: colorId, name: "Color", values: [{ id: redId, name: "Rojo", photos: [savedPhoto] }, { id: blueId, name: "Azul", photos: [] }] }],
  variants: [redId, blueId].map((valueId, index) => ({
    id: id(40 + index), qrCode: id(50 + index), combination: [{ optionId: colorId, valueId }], salePrice: { amount: 20, currency: "PEN" }, stock: 1, status: "active", volumePrices: [], hasOrders: false,
  })),
};

jest.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock("expo-router", () => ({ useLocalSearchParams: () => ({ productId: "00000000-0000-4000-8000-000000000001" }), useRouter: () => ({ replace: jest.fn(), push: jest.fn(), canGoBack: () => false, back: jest.fn() }) }));
jest.mock("@mobile/shared/infrastructure/jpeg-fitting", () => ({ fitJpeg: async (uri: string) => ({ success: true, data: uri }) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready" } }) }));
jest.mock("@mobile/features/products/composition", () => ({
  products: {
    loadProduct: (...args: unknown[]) => mockLoadProduct(...args), loadCategories: async () => ({ success: true, data: [] }),
    saveProduct: (...args: unknown[]) => mockSaveProduct(...args), uploadImage: (...args: unknown[]) => mockUpload(...args),
  },
  productPrinting: { printProductLabel: jest.fn() },
}));
jest.mock("@mobile/features/printing/presentation/print-provider", () => ({ usePrint: () => ({ startAttempt: jest.fn() }) }));
jest.mock("@mobile/features/products/presentation/use-product-navigation-guard", () => ({ useProductNavigationGuard: (dirty: boolean) => { mockGuard(dirty); return jest.fn(); } }));
jest.mock("@mobile/features/products/presentation/draft-guard", () => ({ useProductDraft: () => ({ discardVersion: 0 }) }));

let editor!: ReturnType<typeof useProductEditor>;
function Capture({ onEditor }: { onEditor: (value: ReturnType<typeof useProductEditor>) => void }) { onEditor(useProductEditor()); return null; }
const renderForm = async () => {
  mockLoadProduct.mockResolvedValue(ok(product));
  render(<ProductEditorProvider upload={(...args) => mockUpload(...args)}><ProductManagementScreen /><Capture onEditor={(value) => { editor = value; }} /></ProductEditorProvider>);
  await screen.findByLabelText("Nombre *");
};
/** The option editor's way: open the copy, change a value's photos, apply it. */
const editValue = async (change: () => void | Promise<void>) => {
  act(() => editor.photos.openWorking());
  await act(async () => { await change(); });
  act(() => editor.photos.applyWorking());
};
const guard = () => mockGuard.mock.lastCall?.[0];

beforeEach(() => { jest.clearAllMocks(); });

test("saving sends photoIds only for the values whose photos changed", async () => {
  mockUpload.mockResolvedValue(ok({ id: id(800), url: "https://cdn.example/azul.jpg" }));
  mockSaveProduct.mockResolvedValue(ok({ product, catalogEmptied: false }));
  await renderForm();
  await editValue(() => { editor.photos.value(blueId).add([{ uri: "file:///a.jpg", width: 10, height: 10 }]); });
  expect(guard()).toBe(true);
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar" })); });
  expect(mockSaveProduct).toHaveBeenCalledTimes(1);
  expect(mockSaveProduct.mock.calls[0][0].valuePhotos).toEqual({ [redId]: { kind: "untouched" }, [blueId]: { kind: "set", photoIds: [id(800)] } });
});

test("marking a saved Rojo photo and undoing it leaves the product form without unsaved changes", async () => {
  await renderForm();
  expect(guard()).toBe(false);
  const key = () => editor.photos.session.working![redId]!.photos[0]!.key;
  await editValue(() => { editor.photos.value(redId).mark(key()); });
  expect(guard()).toBe(true);
  await editValue(() => { editor.photos.value(redId).undo(key()); });
  expect(guard()).toBe(false);
});

test("a save rejected for a Rojo photo shows the form message and marks Rojo's row", async () => {
  mockUpload.mockResolvedValue(ok({ id: id(800), url: "https://cdn.example/rojo2.jpg" }));
  mockSaveProduct.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [{ scope: "value", field: "photoIds", optionIndex: 0, valueIndex: 0, valueId: redId, index: 1, reason: "PHOTO_NOT_FOUND" }] }));
  await renderForm();
  await editValue(() => { editor.photos.value(redId).add([{ uri: "file:///a.jpg", width: 10, height: 10 }]); });
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar" })); });
  expect(mockSaveProduct.mock.calls[0][0].valuePhotos[redId]).toEqual({ kind: "set", photoIds: [savedPhoto.id, id(800)] });
  expect(screen.getByText("No pudimos usar una foto de Rojo. Quítala o súbela de nuevo.")).toBeTruthy();
  const photos = editor.photos.session.applied[redId]!.photos;
  expect(photos.map((photo) => photo.kind !== "uploading" && photo.kind !== "failed" && photo.rejected)).toEqual([false, true]);
  expect(screen.getByLabelText("Nombre *")).toBeTruthy();
});

test("a save refused for more than 8 photos in a value names the value", async () => {
  mockSaveProduct.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [{ scope: "value", field: "photoIds", optionIndex: 0, valueIndex: 1, valueId: blueId, reason: "TOO_MANY_PHOTOS", maximum: 8 }] }));
  await renderForm();
  fireEvent.changeText(screen.getByLabelText("Nombre *"), "Camisa nueva");
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar" })); });
  expect(screen.getByText("Azul puede tener hasta 8 fotos. Quita alguna y guarda de nuevo.")).toBeTruthy();
});
