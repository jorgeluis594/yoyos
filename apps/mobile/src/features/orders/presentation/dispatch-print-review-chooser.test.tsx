import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from "react-native";
import { DispatchPrintProvider, useDispatchPrint } from "@mobile/features/orders/presentation/dispatch-print-review";
import { PrintProvider } from "@mobile/features/printing/presentation/print-provider";

// The review with the real chooser inside; dispatch-print-review.test.tsx replaces it with a stub.
jest.mock("@mobile/composition/auth", () => ({ request: jest.fn() }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/orders/composition", () => ({ orders: { get: async () => ({ success: false, error: { message: "offline" } }) } }));
jest.mock("@mobile/features/orders/composition-dispatch-printing", () => ({ dispatchPrinting: {
  readSender: async () => ({ success: true, data: { name: "Tienda", phone: null } }),
} }));
jest.mock("@mobile/features/printing/composition", () => ({
  printing: {
    loadPhonePrinter: async () => ({ success: true, data: null }),
    discoverPrinters: async () => ({ printers: [], problems: [] }),
  },
  cleanOldPrintDocuments: async () => undefined,
}));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({
  useAccess: () => ({ state: { status: "ready", permissions: [], user: { id: "user" }, company: { id: "company" } } }),
}));

const platform = Platform.OS;
beforeEach(() => { Platform.OS = "android"; });
afterEach(() => { Platform.OS = platform; });

function Trigger() {
  const { open } = useDispatchPrint();
  const { Pressable, Text } = jest.requireActual("react-native");
  return <Pressable accessibilityRole="button" onPress={() => open([{ id: "1", number: 1 }])}><Text>abrir</Text></Pressable>;
}
const press = async (text: string) => { await act(async () => { fireEvent.press(screen.getByText(text)); }); };
const back = async (text: string) => { await act(async () => { fireEvent(screen.getByText(text), "requestClose"); }); };
async function openChooser() {
  render(<PrintProvider><DispatchPrintProvider><Trigger /></DispatchPrintProvider></PrintProvider>);
  await press("abrir");
  await press("Elegir impresora");
}
/** Top space of the chooser, whose scroll view is the only one while it takes the sheet. */
const paddingTop = () => {
  const style = StyleSheet.flatten(screen.UNSAFE_getByType(ScrollView).props.contentContainerStyle);
  return style.paddingTop ?? style.padding;
};

test("Android back goes from the address screen to the list, then to the review, then closes it", async () => {
  await openChooser();
  await press("Escribir dirección IP");
  await back("Volver a la lista");
  expect(screen.queryByText("Volver a la lista")).toBeNull();
  await back("Buscar de nuevo");
  expect(screen.queryByText("Buscar de nuevo")).toBeNull();
  await back("Elegir impresora");
  expect(screen.queryByText("Elegir impresora")).toBeNull();
});

test("the chooser inside the sheet uses the spacing of the sheet", async () => {
  await openChooser();
  expect(paddingTop()).toBe(16);
  await press("Escribir dirección IP");
  expect(paddingTop()).toBe(16);
});

test.each([["android", "height"], ["ios", "padding"]] as const)("on %s the address form of the sheet moves above the keyboard", async (os, behavior) => {
  Platform.OS = os;
  await openChooser();
  await press("Escribir dirección IP");
  const avoiding = screen.UNSAFE_getByType(KeyboardAvoidingView);
  expect(avoiding.props.behavior).toBe(behavior);
  expect(avoiding.findAll((node) => node.props.children === "Usar esta impresora").length).toBeGreaterThan(0);
});
