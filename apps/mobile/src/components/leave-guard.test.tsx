import { Alert } from "react-native";
import { act, render } from "@testing-library/react-native";
import { LeaveGuardProvider, useLeaveGuard, type LeaveGuard } from "@mobile/components/leave-guard";

const mockDispatch = jest.fn();
const mockUsePreventRemove = jest.fn();
jest.mock("expo-router", () => ({ useNavigation: () => ({ dispatch: mockDispatch }) }));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (...args: unknown[]) => mockUsePreventRemove(...args) }));

type Held = (event: { data: { action: unknown } }) => void;
const action = { type: "GO_BACK" };

function Screen({ guard }: { guard: LeaveGuard | null }) {
  useLeaveGuard(guard);
  return null;
}

test("back holds the screen until the guard answers leave, asking once", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const onLeave = jest.fn(async () => "leave" as const);
  const guard = { title: "¿Salir?", description: "Se pierde.", confirmLabel: "Salir", cancelLabel: "Seguir", onLeave };
  render(<LeaveGuardProvider><Screen guard={guard} /></LeaveGuardProvider>);
  const [prevented, held] = mockUsePreventRemove.mock.calls.at(-1) as [boolean, Held];
  expect(prevented).toBe(true);

  await act(async () => { held({ data: { action } }); held({ data: { action } }); });
  expect(alert).toHaveBeenCalledTimes(1);
  expect(mockDispatch).not.toHaveBeenCalled();
  const leave = (alert.mock.calls[0][2] as { text: string; onPress: () => void }[])[1];
  await act(async () => { leave.onPress(); });
  expect(onLeave).toHaveBeenCalledTimes(1);
  expect(mockDispatch).toHaveBeenCalledWith(action);
});
