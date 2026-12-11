import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Alert, type AlertButton } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { addOption, createDraft, type EditorDraft } from "@shared/product-variants";
import OptionsScreen from "@mobile/features/products/presentation/options-screen";
import ValuePhotosScreen from "@mobile/features/products/presentation/value-photos-screen";
import { ProductEditorProvider, useProductEditor } from "@mobile/features/products/presentation/product-editor-state";
import type { SavedOptions } from "@mobile/features/products/presentation/use-photo-field";

const mockPrevent = jest.fn();
const mockDispatch = jest.fn();
const mockPush = jest.fn();
let mockOpen: (route: boolean) => void = () => {};
let mockUuid = 0;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [colorId, redId, blueId] = [id(1), id(10), id(11)];
const mockBack = jest.fn(() => mockOpen(false));
let mockFocus: () => void = () => {};

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: () => mockBack(), push: (target: unknown) => { mockPush(target); mockOpen(true); } }),
  useNavigation: () => ({ dispatch: mockDispatch }),
  useFocusEffect: (callback: () => void) => { mockFocus = callback; },
  useLocalSearchParams: () => ({ valueId: "00000000-0000-4000-8000-000000000010", name: "Rojo" }),
}));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (prevent: boolean, callback: unknown) => mockPrevent(prevent, callback) }));
jest.mock("expo-crypto", () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(1000 + ++mockUuid).padStart(12, "0")}` }));
jest.mock("expo-image-picker", () => ({ requestCameraPermissionsAsync: jest.fn(), launchCameraAsync: jest.fn(), launchImageLibraryAsync: jest.fn() }));
jest.mock("@mobile/shared/infrastructure/jpeg-fitting", () => ({ fitJpeg: async (uri: string) => ({ success: true, data: uri }) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

type Answer = ReturnType<typeof ok<{ id: string; url: string }>> | ReturnType<typeof err<{ code: string; message: string; http?: { status: number } }>>;
type Job = { uri: string; signal: AbortSignal; resolve: (answer: Answer) => void };
let jobs: Job[] = [];
const upload = jest.fn((uri: string, { signal }: { signal: AbortSignal }) => new Promise<Answer>((resolve) => {
  jobs.push({ uri, signal, resolve });
  signal.addEventListener("abort", () => resolve(err({ code: "ABORTED", message: "aborted" })));
}));
const done = (n: number) => ok({ id: id(800 + n), url: `https://cdn.example/${n}.jpg` });
const tooHeavy = err({ code: "PAYLOAD_TOO_LARGE", message: "heavy", http: { status: 413 } });
const asset = (name: string) => ({ uri: `file:///${name}.jpg`, width: 100, height: 100 });

const must = (edit: ReturnType<typeof addOption>) => { if (!edit.success) throw new Error(edit.error.code); return edit.data; };
const base = { sku: null, salePrice: 10, purchasePrice: null, stock: 0, volumePrices: [] };
const colors = () => must(addOption(createDraft(base), { id: colorId, name: "Color", values: [{ id: redId, name: "Rojo" }, { id: blueId, name: "Azul" }] }));
const saved = (photos: Readonly<Record<string, number>> = {}): SavedOptions => [{ id: colorId, name: "Color", values: [redId, blueId].map((valueId, index) => ({ id: valueId, name: index === 0 ? "Rojo" : "Azul", photos: Array.from({ length: photos[valueId] ?? 0 }, (_, n) => ({ id: id(700 + n), url: `https://cdn.example/s${n}.jpg` })) })) }];

let editor!: ReturnType<typeof useProductEditor>;
function Capture({ onEditor }: { onEditor: (value: ReturnType<typeof useProductEditor>) => void }) { onEditor(useProductEditor()); return null; }
function Seed({ draft, options = saved(), rejected = [], children }: { draft: EditorDraft; options?: SavedOptions; rejected?: readonly object[]; children: ReactNode }) {
  const current = useProductEditor();
  useEffect(() => {
    current.reset(draft, "PEN");
    current.photos.reset([], options);
    if (rejected.length > 0) current.photos.rejectValues(rejected as never);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return current.draft ? <>{children}</> : null;
}
/** «Opciones» with «Fotos de Rojo» opened over it by the router mock. */
function Flow() {
  const [photos, setPhotos] = useState(false);
  useEffect(() => { mockOpen = setPhotos; }, []);
  return <><OptionsScreen />{photos ? <ValuePhotosScreen /> : null}<Capture onEditor={(value) => { editor = value; }} /></>;
}
const renderOptions = (options: SavedOptions = saved(), rejected: readonly object[] = []) => render(
  <ProductEditorProvider upload={(...args) => upload(...args)}><Seed draft={colors()} options={options} rejected={rejected}><Flow /></Seed></ProductEditorProvider>,
);
const addTo = async (valueId: string, ...names: string[]) => { await act(async () => { editor.photos.value(valueId).add(names.map(asset)); }); };
const headerDone = () => screen.getAllByRole("button", { name: "Listo" })[0];
const confirm = (alert: jest.SpyInstance, label: string) => (alert.mock.calls.at(-1)?.[2] as AlertButton[]).find((button) => button.text === label)?.onPress?.();

beforeEach(() => { jest.clearAllMocks(); jobs = []; mockUuid = 0; mockOpen = () => {}; });

test("Opciones header Listo stays enabled and shows the wait message while a Rojo photo uploads", async () => {
  renderOptions();
  await addTo(redId, "a");
  expect(headerDone().props.accessibilityState.disabled).toBe(false);
  fireEvent.press(headerDone());
  expect(screen.getByText("Espera a que terminen de subir las fotos de Rojo.")).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
  await act(async () => jobs[0]!.resolve(done(1)));
  expect(screen.queryByText("Espera a que terminen de subir las fotos de Rojo.")).toBeNull();
  fireEvent.press(headerDone());
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(editor.photos.session.applied[redId]?.photos).toHaveLength(1);
});

test("Opciones header Listo stays enabled with a failed Rojo photo and says to retry or remove it", async () => {
  renderOptions();
  await addTo(redId, "a", "b");
  await act(async () => jobs[0]!.resolve(tooHeavy));
  fireEvent.press(headerDone());
  expect(screen.getByText("Reintenta o quita las fotos de Rojo que no se subieron.")).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
});

test("Opciones header Listo stays disabled for an option name error", async () => {
  renderOptions();
  await addTo(redId, "a");
  fireEvent.press(screen.getByRole("button", { name: "Editar Color" }));
  fireEvent.changeText(screen.getByLabelText("Nombre de la opción"), "");
  expect(headerDone().props.accessibilityState.disabled).toBe(true);
});

test("X with a value photo asks to discard and cancels the upload", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    renderOptions();
    expect(mockPrevent).toHaveBeenLastCalledWith(false, expect.any(Function));
    await addTo(redId, "a");
    expect(mockPrevent).toHaveBeenLastCalledWith(true, expect.any(Function));
    (mockPrevent.mock.lastCall![1] as (event: { data: { action: unknown } }) => void)({ data: { action: { type: "GO_BACK" } } });
    expect(alert).toHaveBeenCalledWith("¿Descartar cambios?", "Se perderán los cambios que no guardaste.", expect.anything(), expect.anything());
    await act(async () => { confirm(alert, "Descartar"); });
    expect(jobs[0]!.signal.aborted).toBe(true);
    expect(editor.photos.session.working).toBeNull();
    expect(editor.photos.session.applied[redId]?.photos ?? []).toHaveLength(0);
    expect(mockDispatch).toHaveBeenCalled();
  } finally { alert.mockRestore(); }
});

test("back from Fotos de Rojo keeps the uploads in Opciones", async () => {
  renderOptions();
  fireEvent.press(screen.getByRole("button", { name: "Editar Color" }));
  fireEvent.press(screen.getByRole("button", { name: "Fotos de Rojo, sin fotos" }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/products/new/value-photos/[valueId]", params: { valueId: redId, name: "Rojo" } });
  expect(screen.getByRole("header", { name: "Fotos de Rojo" })).toBeTruthy();
  await addTo(redId, "a", "b");
  fireEvent.press(screen.getByRole("button", { name: "Volver" }));
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Hasta 8 fotos de Rojo")).toBeNull();
  expect(screen.getByRole("button", { name: "Fotos de Rojo, 2 fotos" })).toBeTruthy();
  expect(jobs.every((job) => !job.signal.aborted)).toBe(true);
});

test("the general field and value photos share two upload jobs", async () => {
  renderOptions();
  await act(async () => { editor.photos.general.add([asset("g1")]); });
  await addTo(redId, "r1", "r2");
  await addTo(blueId, "b1");
  expect(upload).toHaveBeenCalledTimes(2);
  await act(async () => jobs[0]!.resolve(done(1)));
  expect(upload).toHaveBeenCalledTimes(3);
  await act(async () => jobs[1]!.resolve(done(2)));
  await act(async () => jobs[2]!.resolve(done(3)));
  expect(upload).toHaveBeenCalledTimes(4);
});

test("the Rojo row shows «1 foto no se subió. Tócala para ver por qué.» after a failed upload", async () => {
  renderOptions();
  fireEvent.press(screen.getByRole("button", { name: "Editar Color" }));
  await addTo(redId, "a");
  expect(screen.queryByText("1 foto no se subió. Tócala para ver por qué.")).toBeNull();
  await act(async () => jobs[0]!.resolve(tooHeavy));
  expect(screen.getByText("1 foto no se subió. Tócala para ver por qué.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Fotos de Rojo, 1 foto no se subió" })).toBeTruthy();
});

test("a value photo the save refused shows its warning line on the Rojo row", () => {
  renderOptions(saved({ [redId]: 1 }), [{ scope: "value", field: "photoIds", valueId: redId, index: 0, reason: "PHOTO_NOT_FOUND" }]);
  fireEvent.press(screen.getByRole("button", { name: "Editar Color" }));
  expect(screen.getByText("No pudimos usar una foto. Tócala para quitarla o subirla de nuevo.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Fotos de Rojo, una foto no se pudo usar" })).toBeTruthy();
});

test("the value removal line adds «También sus fotos.» when Azul has photos", () => {
  renderOptions(saved({ [blueId]: 1 }));
  fireEvent.press(screen.getByRole("button", { name: "Editar Color" }));
  fireEvent.press(screen.getByRole("button", { name: "Eliminar «Azul»" }));
  expect(screen.getByText("Azul se quitará al guardar. También sus fotos.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Deshacer" }));
  fireEvent.press(screen.getByRole("button", { name: "Eliminar «Rojo»" }));
  expect(screen.getByText("Rojo se quitará al guardar")).toBeTruthy();
});

/** A new option typed in the card: its name and first value, whose photo button is pressed to learn the value id. */
const typeNewOption = (name: string, value: string) => {
  fireEvent.changeText(screen.getByLabelText("Nombre de la opción"), name);
  fireEvent.changeText(screen.getByLabelText("Agregar otro valor"), value);
};
const slotId = () => {
  fireEvent.press(screen.getAllByRole("button", { name: /^Fotos de .*(sin fotos|foto)/ }).at(-1)!);
  const params = (mockPush.mock.lastCall![0] as { params: { valueId: string } }).params;
  fireEvent.press(screen.getByRole("button", { name: "Volver" }));
  return params.valueId;
};
const renderEmpty = () => render(
  <ProductEditorProvider upload={(...args) => upload(...args)}><Seed draft={createDraft(base)} options={[]}><Flow /></Seed></ProductEditorProvider>,
);

test("Eliminar on a new option with a value photo asks to discard and cancels the upload", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    renderEmpty();
    typeNewOption("Color", "Rojo");
    await addTo(slotId(), "a");
    fireEvent.press(screen.getByRole("button", { name: "Eliminar" }));
    expect(alert).toHaveBeenLastCalledWith("¿Descartar cambios?", expect.any(String), expect.anything(), expect.anything());
    await act(async () => { confirm(alert, "Descartar"); });
    expect(jobs[0]!.signal.aborted).toBe(true);
    mockBack.mockClear();
    fireEvent.press(headerDone());
    expect(mockBack).toHaveBeenCalled();
    expect(editor.photos.hasAppliedChanges).toBe(false);
  } finally { alert.mockRestore(); }
});

test("removing a new option's value with a photo asks to discard and cancels the upload", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    renderEmpty();
    typeNewOption("Color", "Rojo");
    await addTo(slotId(), "a");
    fireEvent.press(screen.getByRole("button", { name: "Eliminar «Rojo»" }));
    await act(async () => { confirm(alert, "Descartar"); });
    expect(jobs[0]!.signal.aborted).toBe(true);
    expect(screen.queryByRole("button", { name: /Fotos de Rojo/ })).toBeNull();
  } finally { alert.mockRestore(); }
});

test("Quitar las opciones also drops the value photos and cancels their uploads", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    renderOptions();
    fireEvent.press(screen.getByRole("button", { name: "Editar Color" }));
    await addTo(redId, "a");
    fireEvent.press(screen.getByRole("button", { name: "Eliminar" }));
    await act(async () => { confirm(alert, "Quitar opciones"); });
    expect(jobs[0]!.signal.aborted).toBe(true);
    fireEvent.press(headerDone());
    expect(editor.photos.hasAppliedChanges).toBe(false);
  } finally { alert.mockRestore(); }
});

test("clearing a new option's value keeps its photo button and photos and blocks Listo", async () => {
  renderEmpty();
  typeNewOption("Color", "Rojo");
  const id = slotId();
  await addTo(id, "a");
  await act(async () => jobs[0]!.resolve(done(1)));
  fireEvent.changeText(screen.getByLabelText("Rojo"), "");
  expect(screen.getByLabelText("Valores")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Fotos de este valor, 1 foto" })).toBeTruthy();
  expect(headerDone().props.accessibilityState.disabled).toBe(true);
});

test("Listo waits for an upload on a new option's value", async () => {
  renderEmpty();
  typeNewOption("Color", "Rojo");
  await addTo(slotId(), "a");
  mockBack.mockClear();
  fireEvent.press(headerDone());
  expect(screen.getByText("Espera a que terminen de subir las fotos de Rojo.")).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
});

test("Listo blocked by a Color photo keeps the new option being typed", async () => {
  renderOptions();
  await addTo(redId, "a");
  fireEvent.press(screen.getByRole("button", { name: "Agregar otra opción" }));
  typeNewOption("Talla", "S");
  fireEvent.press(headerDone());
  expect(screen.getByText("Espera a que terminen de subir las fotos de Rojo.")).toBeTruthy();
  expect(screen.getByText("Talla")).toBeTruthy();
  expect(screen.getByLabelText("Nombre de la opción").props.value).toBe("Color");
});

test("back from Fotos de Rojo returns focus to Rojo's photo button", async () => {
  jest.useFakeTimers();
  const focus = jest.spyOn(AccessibilityInfo, "setAccessibilityFocus").mockImplementation(() => {});
  jest.spyOn(jest.requireActual("react-native"), "findNodeHandle").mockReturnValue(42);
  try {
    renderOptions();
    fireEvent.press(screen.getByRole("button", { name: "Editar Color" }));
    fireEvent.press(screen.getByRole("button", { name: "Fotos de Rojo, sin fotos" }));
    fireEvent.press(screen.getByRole("button", { name: "Volver" }));
    act(() => mockFocus());
    act(() => { jest.advanceTimersByTime(300); });
    expect(focus).toHaveBeenCalledWith(42);
  } finally { jest.useRealTimers(); jest.restoreAllMocks(); }
});
