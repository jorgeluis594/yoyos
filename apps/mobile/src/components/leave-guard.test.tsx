import { Alert, Text } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import { LeaveGuardProvider, useConfirmLeave, useLeaveGuard, type LeaveGuard } from "@mobile/components/leave-guard";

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

beforeEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

test("asks again when the same guard is registered for new work after leaving", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const guard = { title: "¿Salir?", description: "Se pierde.", confirmLabel: "Salir", cancelLabel: "Seguir", onLeave: async () => "leave" as const };
  const answered = jest.fn();
  function Asker() {
    const confirmLeave = useConfirmLeave();
    return <Text onPress={() => void confirmLeave().then(answered)}>ask</Text>;
  }
  const tree = (registered: LeaveGuard | null) => <LeaveGuardProvider><Screen guard={registered} /><Asker /></LeaveGuardProvider>;
  const view = render(tree(guard));
  await act(async () => { fireEvent.press(view.getByText("ask")); });
  await act(async () => { (alert.mock.calls[0][2] as { onPress: () => void }[])[1].onPress(); });
  expect(answered).toHaveBeenCalledWith(true);
  view.rerender(tree(null));
  view.rerender(tree(guard));
  await act(async () => { fireEvent.press(view.getByText("ask")); });
  expect(alert).toHaveBeenCalledTimes(2);
});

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
