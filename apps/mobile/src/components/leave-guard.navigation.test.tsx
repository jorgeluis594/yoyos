import { useMemo, useState } from "react";
import { Alert, Text } from "react-native";
import { router, Stack, type Href } from "expo-router";
import { act, fireEvent, renderRouter, screen } from "expo-router/testing-library";
import { LeaveGuardProvider, useConfirmLeave, useLeaveGuard } from "@mobile/components/leave-guard";

// The router's query parser requires this package, which ships only ES modules that Jest does not transform here.
jest.mock("decode-uri-component", () => (value: string) => decodeURIComponent(value));

const onLeave = jest.fn();
const texts = { title: "¿Salir?", description: "Se pierde.", confirmLabel: "Salir", cancelLabel: "Seguir" };

/** Its guard is a new object on every render, and it re-renders while leaving. */
function Rerendering() {
  const [leftTimes, setLeftTimes] = useState(0);
  useLeaveGuard({ ...texts, onLeave: async () => { onLeave(); setLeftTimes(leftTimes + 1); return "leave"; } });
  return <Text>guarded {leftTimes}</Text>;
}

/** Pressing its text asks as a tapped notice does. */
function Memoized() {
  const confirmLeave = useConfirmLeave();
  useLeaveGuard(useMemo(() => ({ ...texts, onLeave: async () => { onLeave(); return "leave" as const; } }), []));
  return <Text onPress={() => void confirmLeave()}>guarded</Text>;
}

const renderGuarded = (Guarded: () => React.JSX.Element) => renderRouter({
  _layout: () => <LeaveGuardProvider><Stack /></LeaveGuardProvider>,
  index: () => <Text>home</Text>,
  "sale/_layout": () => <Stack />,
  "sale/index": Guarded,
  other: () => <Text>other</Text>,
});

const leaveAlert = async (alert: jest.SpyInstance, call: number) => {
  await act(async () => { (alert.mock.calls[call][2] as { onPress: () => void }[])[1].onPress(); });
};

beforeEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

test("back leaves after one question when the screen re-renders its guard while leaving", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const app = renderGuarded(Rerendering);
  await act(async () => { router.push("/sale" as Href); });

  await act(async () => { router.back(); });
  await leaveAlert(alert, 0);

  expect(app.getPathname()).toBe("/");
  expect(alert).toHaveBeenCalledTimes(1);
  expect(onLeave).toHaveBeenCalledTimes(1);
});

test("asks again on back after another screen was opened on top", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const app = renderGuarded(Memoized);
  await act(async () => { router.push("/sale" as Href); });
  // A notice asks, and its screen opens above the guarded one, which stays mounted.
  await act(async () => { fireEvent.press(screen.getByText("guarded")); });
  await leaveAlert(alert, 0);
  await act(async () => { router.push("/other" as Href); });
  await act(async () => { router.back(); });

  await act(async () => { router.back(); });

  expect(alert).toHaveBeenCalledTimes(2);
  expect(app.getPathname()).toBe("/sale");
});
