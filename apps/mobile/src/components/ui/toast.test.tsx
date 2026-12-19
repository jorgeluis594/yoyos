import "@mobile/i18n";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo, Pressable, Text } from "react-native";
import { ToastProvider, useToast } from "@/components/ui/toast";

jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

function Trigger({ tone }: { tone?: "success" | "error" | "info" }) {
  const showToast = useToast();
  return <Pressable accessibilityRole="button" accessibilityLabel="Mostrar" onPress={() => showToast({ message: "Ajuste guardado.", ...(tone ? { tone } : {}) })}><Text>Mostrar</Text></Pressable>;
}

beforeEach(() => { jest.useFakeTimers(); jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {}); });
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test("the toast announces its message to screen readers", async () => {
  await render(<ToastProvider><Trigger /></ToastProvider>);
  await fireEvent.press(screen.getByRole("button", { name: "Mostrar" }));
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Ajuste guardado.");
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.getByText("Ajuste guardado.")).toBeTruthy();
});

test("the toast closes by itself, later for an error", async () => {
  await render(<ToastProvider><Trigger tone="error" /></ToastProvider>);
  await fireEvent.press(screen.getByRole("button", { name: "Mostrar" }));
  await act(async () => { jest.advanceTimersByTime(4500); });
  expect(screen.queryByText("Ajuste guardado.")).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(2000); });
  expect(screen.queryByText("Ajuste guardado.")).toBeNull();
});
