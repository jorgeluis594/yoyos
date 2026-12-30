import { AppState, Linking, Modal, type AppStateStatus } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { bag, poloBlackM, soldOutBag } from "../testing/sale-fixtures";
import { InStoreSaleProvider, useInStoreSale, type InStoreSale } from "./sale-provider";
import { ScanButton } from "./scan-button";
import { ScanScreen } from "./scan-screen";
import "@mobile/i18n";

const mockLookUp = jest.fn();
const mockHaptics = jest.fn();
const mockRequestPermission = jest.fn();
const mockReadPermission = jest.fn();
let mockPermission: { status: string; granted: boolean; canAskAgain: boolean };
let mockCamera: { onBarcodeScanned: (result: unknown) => void; onMountError: () => void } | null = null;
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), useIsFocused: () => true }));
jest.mock("expo-camera", () => ({
  useCameraPermissions: () => [mockPermission, mockRequestPermission, mockReadPermission],
  CameraView: (props: typeof mockCamera) => {
    mockCamera = props;
    return null;
  },
}));
jest.mock("expo-haptics", () => ({ NotificationFeedbackType: { Success: "success", Error: "error" }, notificationAsync: (kind: string) => mockHaptics(kind) }));
jest.mock("../scan-composition", () => ({ lookUpCode: (...args: unknown[]) => mockLookUp(...args) }));
jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => jest.requireActual("@mobile/features/branches/testing/places-mock"));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: ["orders.sell"], features: ["in_store_sales"], company: { id: "company", country: "PE" }, user: { id: "seller", name: "Rosa" } } }) }));
jest.mock("@mobile/features/cash-register/ui-composition", () => jest.requireActual("../testing/composition-mock").cashRegister);
jest.mock("../composition", () => jest.requireActual("../testing/composition-mock"));

const appListeners: ((state: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
  appListeners.push(listener as (state: AppStateStatus) => void);
  return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
});

beforeEach(() => {
  jest.useFakeTimers();
  appListeners.length = 0;
  mockCamera = null;
  mockPermission = { status: "granted", granted: true, canAskAgain: true };
  for (const mock of [mockLookUp, mockHaptics, mockRequestPermission, mockReadPermission]) mock.mockReset();
});
afterEach(() => { jest.useRealTimers(); });

const heldRef: { current: InStoreSale | null } = { current: null };
const hold = (value: InStoreSale) => { heldRef.current = value; };
function Probe({ onSale }: Readonly<{ onSale: (value: InStoreSale) => void }>) {
  onSale(useInStoreSale());
  return null;
}
const sale = () => heldRef.current!;
const tree = (camera: boolean) => <InStoreSaleProvider><Probe onSale={hold} />{camera ? <ScanScreen /> : <ScanButton />}</InStoreSaleProvider>;

async function openCamera() {
  const view = render(tree(true));
  await act(async () => {});
  const area = view.queryByTestId("scan-area");
  if (area) fireEvent(area, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } } });
  return view;
}

/** The camera sees this code in the middle of the frame for half a second. */
async function scan(code: string, type = "qr") {
  for (let passed = 0; passed < 500; passed += 100) {
    await act(async () => {
      mockCamera!.onBarcodeScanned({ data: code, raw: code, type, bounds: { origin: { x: 180, y: 280 }, size: { width: 40, height: 40 } } });
      jest.advanceTimersByTime(100);
    });
  }
}

test("a read adds its product, vibrates and shows it with its units", async () => {
  mockLookUp.mockResolvedValue(ok({ status: "sellable", variant: bag }));
  const view = await openCamera();
  await scan("SKU-1");
  expect(mockLookUp).toHaveBeenCalledTimes(1);
  expect(mockHaptics).toHaveBeenCalledWith("success");
  expect(view.getByText("Bolso tote")).toBeOnTheScreen();
  expect(view.getByText("1 producto")).toBeOnTheScreen();
  expect(sale().pending).toBe(0);
  fireEvent.press(view.getByRole("button", { name: "Quitar una unidad de Bolso tote" }));
  expect(view.queryByText("Bolso tote")).toBeNull();
  expect(sale().lines).toHaveLength(0);
});

test("a code outside the frame is not read", async () => {
  const view = await openCamera();
  await act(async () => {
    mockCamera!.onBarcodeScanned({ data: "SKU-1", type: "qr", bounds: { origin: { x: 0, y: 0 }, size: { width: 20, height: 20 } } });
    jest.advanceTimersByTime(1_000);
  });
  expect(mockLookUp).not.toHaveBeenCalled();
  expect(view.getByText("Apunta al código del producto.")).toBeOnTheScreen();
});

test("a code that could not be looked up adds nothing and is not repeated by itself", async () => {
  mockLookUp.mockResolvedValue(err({ code: "UNAVAILABLE", message: "offline" }));
  const view = await openCamera();
  await scan("7501234");
  await scan("7501234");
  expect(mockLookUp).toHaveBeenCalledTimes(1);
  expect(mockHaptics.mock.calls).toEqual([["error"]]);
  expect(view.getByText("No pudimos buscar el código 7501234. Escanéalo de nuevo.")).toBeOnTheScreen();
  expect(sale().lines).toHaveLength(0);
  expect(sale().pending).toBe(0);
});

test.each([
  ["an unknown code", ok(null), "No existe un producto con el código ABC-10."],
  ["a deactivated product", ok({ status: "deactivated", name: "Polo oversize" }), "Polo oversize está desactivado y no se vende."],
  ["a sold-out product", ok({ status: "sellable", variant: soldOutBag }), "Bolso agotado está agotado."],
])("%s adds nothing and says why", async (_case, answer, reason) => {
  mockLookUp.mockResolvedValue(answer);
  const view = await openCamera();
  await scan("ABC-10");
  expect(view.getByText(reason)).toBeOnTheScreen();
  expect(sale().lines).toHaveLength(0);
});

test("a read that adds nothing after the camera was closed cancels the waiting charge", async () => {
  let answer: (value: unknown) => void = () => {};
  mockLookUp.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const view = await openCamera();
  act(() => sale().pick(bag));
  await scan("ABC-10");
  view.rerender(tree(false));
  act(() => sale().requestCharge());
  expect(sale().charge).toBe("waiting");
  await act(async () => answer(ok(null)));
  expect(sale().charge).toBe("idle");
  expect(sale().notices).toEqual(["No existe un producto con el código ABC-10."]);
});

test("the camera does not open again while a read is pending, so its outcome is seen on the sale", async () => {
  let answer: (value: unknown) => void = () => {};
  mockLookUp.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const view = await openCamera();
  await scan("ABC-10");
  view.rerender(tree(false));
  expect(view.getByRole("button", { name: "Escanear código" })).toBeDisabled();
  await act(async () => answer(ok(null)));
  expect(sale().notices).toEqual(["No existe un producto con el código ABC-10."]);
  expect(view.getByRole("button", { name: "Escanear código" })).toBeEnabled();
});

test("the quantity of the card can be cleared and written again", async () => {
  mockLookUp.mockResolvedValue(ok({ status: "sellable", variant: bag }));
  const view = await openCamera();
  await scan("SKU-1");
  const field = () => view.getByLabelText("Cantidad de Bolso tote");
  fireEvent.changeText(field(), "");
  expect(field().props.value).toBe("");
  fireEvent.changeText(field(), "0");
  expect(sale().lines[0]?.quantity).toBe(1);
  fireEvent.changeText(field(), "5");
  expect(sale().lines[0]?.quantity).toBe(5);
});

test("a cleared quantity does not pass to the next product", async () => {
  mockLookUp.mockResolvedValueOnce(ok({ status: "sellable", variant: bag })).mockResolvedValueOnce(ok({ status: "sellable", variant: poloBlackM }));
  const view = await openCamera();
  await scan("SKU-1");
  fireEvent.changeText(view.getByLabelText("Cantidad de Bolso tote"), "");
  await scan("SKU-3");
  expect(view.getByLabelText("Cantidad de Polo oversize · Negro · M").props.value).toBe("1");
});

test("a code reported without its place, as iPhone does with Code 39, is read", async () => {
  mockLookUp.mockResolvedValue(ok({ status: "sellable", variant: bag }));
  await openCamera();
  await act(async () => {
    mockCamera!.onBarcodeScanned({ data: "SKU-1", type: "code39" });
    jest.advanceTimersByTime(500);
  });
  expect(sale().lines).toHaveLength(1);
});

test("a very long code does not fill the screen", async () => {
  mockLookUp.mockResolvedValue(ok(null));
  const view = await openCamera();
  await scan("x".repeat(2_000));
  expect(view.getByText(/^No existe un producto con el código x/).props.numberOfLines).toBe(5);
});

test("the camera is off in the background and comes back with the app", async () => {
  const view = await openCamera();
  expect(view.getByTestId("scan-area")).toBeOnTheScreen();
  await act(async () => appListeners.forEach((listener) => listener("background")));
  expect(view.queryByTestId("scan-area")).toBeNull();
  await act(async () => appListeners.forEach((listener) => listener("active")));
  expect(view.getByTestId("scan-area")).toBeOnTheScreen();
  expect(mockReadPermission).toHaveBeenCalled();
});

test("the permission is asked once, again while it can, and then in the settings", async () => {
  mockPermission = { status: "undetermined", granted: false, canAskAgain: true };
  await openCamera();
  expect(mockRequestPermission).toHaveBeenCalledTimes(1);

  mockPermission = { status: "denied", granted: false, canAskAgain: true };
  const denied = await openCamera();
  expect(denied.getByText("Para escanear, permite que Yoyos use la cámara.")).toBeOnTheScreen();
  fireEvent.press(denied.getByRole("button", { name: "Permitir cámara" }));
  expect(mockRequestPermission).toHaveBeenCalledTimes(2);

  mockPermission = { status: "denied", granted: false, canAskAgain: false };
  const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue();
  const blocked = await openCamera();
  fireEvent.press(blocked.getByRole("button", { name: "Abrir ajustes" }));
  expect(openSettings).toHaveBeenCalled();
});

test("a camera that does not start can be retried", async () => {
  const view = await openCamera();
  act(() => mockCamera!.onMountError());
  expect(view.getByText("No pudimos abrir la cámara.")).toBeOnTheScreen();
  fireEvent.press(view.getByRole("button", { name: "Reintentar" }));
  expect(view.getByTestId("scan-area")).toBeOnTheScreen();
});

const bagLookUp = () => mockLookUp.mockResolvedValue(ok({ status: "sellable", variant: bag }));
const field = (view: ReturnType<typeof render>) => view.getByLabelText("Cantidad de Bolso tote");
const asking = (view: ReturnType<typeof render>) => view.queryByRole("header", { name: "¿Cuántas unidades?" }) !== null;
const press = (view: ReturnType<typeof render>, name: string) => fireEvent.press(view.getByRole("button", { name }));
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
/** The camera keeps seeing the code for this long. */
async function keepInView(code: string, ms: number) {
  for (let passed = 0; passed < ms; passed += 500) await scan(code);
}
/** In the sheet, which is drawn over the card with the same field. */
const inSheet = (view: ReturnType<typeof render>) => view.getAllByLabelText("Cantidad de Bolso tote").at(-1)!;

// Gaps between the reports of a label that never moved, measured on an Android emulator: the detector skips it.
test("the gaps measured on a motionless label never add a second unit, they only ask", async () => {
  bagLookUp();
  const view = await openCamera();
  await scan("SKU-1");
  let questions = 0;
  for (const gap of [2_098, 1_750, 1_638, 2_780, 2_167, 4_367, 4_167, 3_233, 2_639, 2_709]) {
    await wait(gap - 100);
    await scan("SKU-1");
    if (view.queryByRole("button", { name: "Cancelar" })) {
      questions += 1;
      press(view, "Cancelar");
    }
  }
  expect(sale().lines.map((line) => line.quantity)).toEqual([1]);
  expect(questions).toBeGreaterThan(0);
});

test("a code held for more than 2.5 seconds asks the quantity, and cancelling keeps it", async () => {
  bagLookUp();
  const view = await openCamera();
  await keepInView("SKU-1", 2_500);
  expect(asking(view)).toBe(false);
  mockHaptics.mockClear();
  await keepInView("SKU-1", 1_000);
  expect(asking(view)).toBe(true);
  expect(mockHaptics.mock.calls).toEqual([["success"]]);
  expect(inSheet(view).props.value).toBe("1");
  fireEvent.changeText(inSheet(view), "4");
  press(view, "Cancelar");
  expect(sale().lines[0]?.quantity).toBe(1);
  // The label never left: it does not ask again.
  await keepInView("SKU-1", 8_000);
  expect(asking(view)).toBe(false);
  expect(mockLookUp).toHaveBeenCalledTimes(1);
});

test("back closes the question and keeps the quantity", async () => {
  bagLookUp();
  const view = await openCamera();
  await keepInView("SKU-1", 3_500);
  act(() => view.UNSAFE_getByType(Modal).props.onRequestClose());
  expect(asking(view)).toBe(false);
  expect(sale().lines[0]?.quantity).toBe(1);
});

test("confirming sets the quantity, and 0 takes the product out until it is chosen again", async () => {
  bagLookUp();
  const view = await openCamera();
  await keepInView("SKU-1", 3_500);
  fireEvent.changeText(inSheet(view), "");
  expect(view.getByRole("button", { name: "Confirmar" })).toBeDisabled();
  fireEvent.changeText(inSheet(view), "3");
  press(view, "Confirmar");
  expect(asking(view)).toBe(false);
  expect(sale().lines[0]?.quantity).toBe(3);
  expect(field(view).props.value).toBe("3");

  await wait(3_000);
  await scan("SKU-1");
  expect(inSheet(view).props.value).toBe("3");
  fireEvent.changeText(inSheet(view), "0");
  press(view, "Confirmar");
  expect(sale().lines).toHaveLength(0);

  await wait(3_000);
  await scan("SKU-1");
  expect(inSheet(view).props.value).toBe("0");
  expect(sale().lines).toHaveLength(0);
  fireEvent.changeText(inSheet(view), "2");
  press(view, "Confirmar");
  expect(sale().lines.map((line) => line.quantity)).toEqual([2]);
});

test("while the question is open the camera adds nothing, and afterwards another code is added", async () => {
  mockLookUp.mockImplementation(async ({ code }: { code: string }) => ok({ status: "sellable", variant: code === "SKU-3" ? poloBlackM : bag }));
  const view = await openCamera();
  await keepInView("SKU-1", 3_500);
  await keepInView("SKU-3", 1_000);
  expect(mockLookUp).toHaveBeenCalledTimes(1);
  expect(sale().lines).toHaveLength(1);
  press(view, "Cancelar");
  await scan("SKU-3");
  expect(sale().lines.map((line) => [line.variant.variantId, line.quantity])).toEqual([[poloBlackM.variantId, 1], [bag.variantId, 1]]);
});

test("the same product by another code asks, also after the camera is opened again", async () => {
  bagLookUp();
  const view = await openCamera();
  await scan("SKU-1");
  view.rerender(tree(false));
  view.rerender(tree(true));
  await act(async () => {});
  fireEvent(view.getByTestId("scan-area"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } } });
  await scan("https://yoyos.example/label");
  expect(asking(view)).toBe(true);
  expect(sale().lines[0]?.quantity).toBe(1);
});

test("a new sale starts clean", async () => {
  bagLookUp();
  const view = await openCamera();
  await scan("SKU-1");
  act(() => sale().emptySale());
  await wait(3_000);
  await scan("SKU-1");
  expect(asking(view)).toBe(false);
  expect(sale().lines.map((line) => line.quantity)).toEqual([1]);
});

test("a product added by tapping gets its unit on its first read", async () => {
  bagLookUp();
  const view = await openCamera();
  act(() => sale().pick(bag));
  await scan("SKU-1");
  expect(asking(view)).toBe(false);
  expect(sale().lines[0]?.quantity).toBe(2);
});

test("the question says when there are not enough units", async () => {
  bagLookUp();
  const view = await openCamera();
  await keepInView("SKU-1", 3_500);
  expect(view.queryByText("Solo hay 5 disponibles.")).toBeNull();
  fireEvent.changeText(inSheet(view), "6");
  expect(view.getByText("Solo hay 5 disponibles.")).toBeOnTheScreen();
});

test("a code whose read added nothing asks nothing when it stays", async () => {
  mockLookUp.mockResolvedValue(ok({ status: "sellable", variant: soldOutBag }));
  const view = await openCamera();
  await keepInView("SKU-2", 8_000);
  expect(asking(view)).toBe(false);
  expect(mockHaptics.mock.calls).toEqual([["error"]]);
  await wait(3_000);
  await scan("SKU-2");
  expect(mockLookUp).toHaveBeenCalledTimes(2);
});

test("a repeated read resolved after the camera closed changes nothing and the sale says to review it", async () => {
  bagLookUp();
  const view = await openCamera();
  await scan("SKU-1");
  let answer: (value: unknown) => void = () => {};
  mockLookUp.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  await wait(3_000);
  await scan("SKU-1");
  view.rerender(tree(false));
  await act(async () => answer(ok({ status: "sellable", variant: bag })));
  expect(sale().lines[0]?.quantity).toBe(1);
  expect(sale().notices).toEqual(["Revisa la cantidad de Bolso tote."]);
});

test("a second unit passed about 1.2 seconds after the first adds nothing and asks", async () => {
  bagLookUp();
  const view = await openCamera();
  await scan("SKU-1");
  await wait(1_100);
  await scan("SKU-1");
  expect(asking(view)).toBe(true);
  expect(sale().lines.map((line) => line.quantity)).toEqual([1]);
});

test("a label the detector skipped while the question was open does not ask again when it closes", async () => {
  bagLookUp();
  const view = await openCamera();
  await keepInView("SKU-1", 3_500);
  await wait(2_680);
  await scan("SKU-1");
  press(view, "Cancelar");
  await keepInView("SKU-1", 6_000);
  expect(asking(view)).toBe(false);
  expect(sale().lines.map((line) => line.quantity)).toEqual([1]);
});
