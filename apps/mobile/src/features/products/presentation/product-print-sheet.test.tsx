import "@mobile/i18n";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Platform } from "react-native";
import { ProductPrintSheet } from "@mobile/features/products/presentation/product-print-sheet";
import type { OptionId, OptionValueId, Product, VariantId, VariantQrCode } from "@mobile/features/products/domain/product";

jest.mock("@mobile/composition/auth", () => ({ request: jest.fn() }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/products/composition", () => ({ productPrinting: {} }));
const brother = { printer: { id: "serial:1", adapterId: "brother", displayName: "Brother", model: "QL-810W" }, locator: "l" };
const mockChoose = jest.fn();
const mockShowPicker = jest.fn();
jest.mock("@mobile/features/printing/presentation/print-provider", () => ({ usePrint: () => ({
  showPrinterPicker: mockShowPicker, chooseProductPrinter: mockChoose, phoneChooser: { known: null },
  describe: () => ({ model: "Brother QL-810W", connection: { kind: "wifi", address: "192.168.1.40" }, completion: "printed" }),
}) }));
const chooses = (data: object | null) => mockChoose.mockResolvedValue({ success: true, data });

const talla = "talla" as OptionId;
const sizes = { S: "s" as OptionValueId, L: "l" as OptionValueId };
const variant = (id: string, size: keyof typeof sizes, status: "active" | "inactive") => ({
  id: id as VariantId, qrCode: `${id}-qr` as VariantQrCode, combination: [{ optionId: talla, valueId: sizes[size] }], sku: `POLO-${size}`,
  salePrice: { amount: 20, currency: "PEN" as const }, stock: 1, status, volumePrices: [], hasOrders: false, photoId: null,
});
const product: Product = { id: "p" as Product["id"], name: "Polo", currency: "PEN", photos: [], structureVersion: 1, hidden: false, categories: [],
  options: [{ id: talla, name: "Talla", values: [{ id: sizes.S, name: "S" }, { id: sizes.L, name: "L" }] }],
  variants: [variant("v1", "S", "active"), variant("v2", "L", "inactive")] };

const originalPlatform = Platform.OS;
// Product labels print from Android only.
beforeEach(() => { Platform.OS = "android"; jest.clearAllMocks(); chooses({ source: "phone", selection: brother }); });
afterEach(() => { Platform.OS = originalPlatform; });

test("opened from a variant preselects it and lists inactive ones marked", async () => {
  const onPrint = jest.fn();
  render(<ProductPrintSheet visible product={product} initialVariantId={"v2" as VariantId} unsavedChanges={false} onClose={jest.fn()} onPrint={onPrint} />);
  expect(screen.getByRole("radio", { name: "L · Desactivada" }).props.accessibilityState.checked).toBe(true);
  expect(screen.getByRole("radio", { name: "S" }).props.accessibilityState.checked).toBe(false);
  expect(screen.getByText("Desactivada")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Imprimir" }));
  expect(onPrint).toHaveBeenCalledWith("v2", 1);
  await act(async () => {});
});

test("without a preselected variant nothing is chosen until the seller picks one", async () => {
  render(<ProductPrintSheet visible product={product} unsavedChanges={false} onClose={jest.fn()} onPrint={jest.fn()} />);
  expect(screen.getByRole("button", { name: "Imprimir" }).props.accessibilityState.disabled).toBe(true);
  await act(async () => {});
});

const sheet = <ProductPrintSheet visible product={product} initialVariantId={"v1" as VariantId} unsavedChanges={false} onClose={jest.fn()} onPrint={jest.fn()} />;
const printDisabled = () => screen.getByRole("button", { name: "Imprimir" }).props.accessibilityState.disabled;

test("uses the store's printer when it can print product labels, without offering to change it", async () => {
  chooses({ source: "store", branchId: null, selection: brother });
  render(sheet);
  expect(await screen.findByText("Impresora de la tienda")).toBeTruthy();
  expect(screen.getByText("Brother QL-810W · 192.168.1.40")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cambiar" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Elegir impresora" })).toBeNull();
});

test("the phone's printer can be changed, and chosen when there is none", async () => {
  const view = render(sheet);
  fireEvent.press(await screen.findByRole("button", { name: "Cambiar" }));
  expect(mockShowPicker).toHaveBeenCalled();
  view.unmount();

  chooses(null);
  render(sheet);
  expect(await screen.findByRole("button", { name: "Elegir impresora" })).toBeTruthy();
  expect(screen.getByText("Sin impresora elegida")).toBeTruthy();
});

test("without a Brother on the phone and with the store unread, offers Reintentar and no chooser", async () => {
  mockChoose.mockResolvedValue({ success: false, error: { code: "STORE_PRINTER_UNREADABLE", message: "x" } });
  render(sheet);
  expect(await screen.findByText("No pudimos leer la impresora de la tienda.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Elegir impresora" })).toBeNull();
  chooses({ source: "store", branchId: null, selection: brother });
  fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Impresora de la tienda")).toBeTruthy();
});

test("on iPhone the sheet cannot print and asks for no printer", () => {
  Platform.OS = "ios";
  render(sheet);
  expect(screen.getByText("Esta etiqueta necesita la Brother QL-810W y un teléfono Android.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cambiar" })).toBeNull();
  expect(printDisabled()).toBe(true);
  expect(mockChoose).not.toHaveBeenCalled();
});
