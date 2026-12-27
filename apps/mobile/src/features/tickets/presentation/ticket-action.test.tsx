import { AppState, type AppStateStatus } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { TicketAction } from "@mobile/features/tickets/presentation/ticket-action";
import "@mobile/i18n";

const file = { fileName: "ticket-1042.pdf", pdf: "JVBERg==" };
const mockPrepare = jest.fn();
const mockPrint = jest.fn();
const mockShare = jest.fn();
jest.mock("@mobile/features/tickets/composition", () => ({ tickets: {
  prepare: (...args: unknown[]) => mockPrepare(...args), print: (...args: unknown[]) => mockPrint(...args), share: (...args: unknown[]) => mockShare(...args),
} }));
let loseFocus: () => void;
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => () => void) => jest.requireActual("react").useEffect(() => {
  const cleanup = callback();
  loseFocus = cleanup;
  return cleanup;
}, [callback]) }));

let toBackground: () => void;
beforeEach(() => {
  [mockPrepare, mockPrint, mockShare].forEach((mock) => mock.mockReset());
  mockPrint.mockResolvedValue(ok(undefined));
  mockShare.mockResolvedValue(ok(undefined));
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    toBackground = () => listener("background" as AppStateStatus);
    return { remove: jest.fn() } as never;
  });
});

/** Holds the download until the test answers it. */
function pendingDownload() {
  let answer: () => void = () => undefined;
  mockPrepare.mockImplementation(() => new Promise((resolve) => { answer = () => resolve(ok(file)); }));
  return () => act(async () => answer());
}

async function choose(screen: ReturnType<typeof render>, option: "Imprimir" | "Compartir") {
  fireEvent.press(screen.getByRole("button", { name: "Imprimir o compartir" }));
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: option })); });
}

test.each([["Imprimir", mockPrint], ["Compartir", mockShare]] as const)("%s opens the phone's screen with the ticket and says nothing", async (option, opened) => {
  mockPrepare.mockResolvedValue(ok(file));
  const screen = render(<TicketAction orderId="order-1" />);
  await choose(screen, option);
  expect(opened).toHaveBeenCalledWith(file);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Imprimir o compartir" })).toBeEnabled();
});

test("while the ticket is prepared the button takes no other tap", async () => {
  const answer = pendingDownload();
  const screen = render(<TicketAction orderId="order-1" />);
  await choose(screen, "Imprimir");
  expect(screen.getByRole("button", { name: "Preparando ticket…" })).toBeDisabled();
  await answer();
  expect(mockPrint).toHaveBeenCalledTimes(1);
});

test.each([
  ["another sale", (screen: ReturnType<typeof render>) => screen.rerender(<TicketAction orderId="order-2" />)],
  ["leaving the screen", (screen: ReturnType<typeof render>) => screen.unmount()],
  ["going to the background", () => act(() => toBackground())],
] as const)("%s cancels the ticket being prepared", async (_reason, interrupt) => {
  const answer = pendingDownload();
  const screen = render(<TicketAction orderId="order-1" />);
  await choose(screen, "Compartir");
  interrupt(screen);
  await answer();
  expect(mockPrepare.mock.calls[0][2].aborted).toBe(true);
  expect(mockShare).not.toHaveBeenCalled();
});

test.each([
  ["NO_CONNECTION", "No se pudo preparar el ticket. Revisa tu conexión e inténtalo de nuevo."],
  ["INVOICING_UNAVAILABLE", "No se puede preparar el ticket porque la facturación electrónica está desactivada."],
  ["FAILED", "No se pudo preparar el ticket. Inténtalo de nuevo."],
] as const)("a ticket that fails with %s says why and can be asked again", async (code, text) => {
  mockPrepare.mockResolvedValue(err({ code, message: code }));
  const screen = render(<TicketAction orderId="order-1" />);
  await choose(screen, "Imprimir");
  expect(screen.getByRole("alert")).toHaveTextContent(text);
  expect(mockPrint).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Imprimir o compartir" })).toBeEnabled();
});

test("a failure is gone when the person comes back to the screen", async () => {
  mockPrepare.mockResolvedValue(err({ code: "FAILED", message: "FAILED" }));
  const screen = render(<TicketAction orderId="order-1" />);
  await choose(screen, "Imprimir");
  expect(screen.getByRole("alert")).toBeTruthy();
  // The screen stays mounted under the one pushed over it.
  act(() => loseFocus());
  expect(screen.queryByRole("alert")).toBeNull();
});
