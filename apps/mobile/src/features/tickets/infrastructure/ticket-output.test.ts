import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { ticketOutput } from "@mobile/features/tickets/infrastructure/ticket-output";

const mockWrite = jest.fn();
const mockDelete = jest.fn();
let mockStored = true;
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  Directory: class { get exists() { return mockStored; } delete = mockDelete; create = jest.fn(); },
  File: class { uri: string; constructor(_folder: unknown, name: string) { this.uri = `file:///cache/tickets/${name}`; } create = jest.fn(); write = mockWrite; },
}));
jest.mock("expo-print", () => ({ printAsync: jest.fn() }));
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn() }));

const ticket = { fileName: "ticket-1042.pdf", pdf: "JVBERg==" };
beforeEach(() => { jest.resetAllMocks(); mockStored = true; });

test("the ticket is printed from a file with its name, which stays after the print screen opens", async () => {
  expect(await ticketOutput.print(ticket)).toMatchObject({ success: true });
  expect(mockWrite).toHaveBeenCalledWith("JVBERg==", { encoding: "base64" });
  expect(Print.printAsync).toHaveBeenCalledWith({ uri: "file:///cache/tickets/ticket-1042.pdf" });
  // Only the earlier ticket is removed, before writing this one.
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

test("closing the print screen is not a failure", async () => {
  jest.mocked(Print.printAsync).mockRejectedValue(Object.assign(new Error("closed"), { code: "ERR_PRINT_INCOMPLETE" }));
  expect(await ticketOutput.print(ticket)).toMatchObject({ success: true });
  jest.mocked(Print.printAsync).mockRejectedValue(new Error("no printer service"));
  expect(await ticketOutput.print(ticket)).toMatchObject({ success: false, error: { code: "FAILED" } });
});

test("the shared PDF carries the ticket's name, after the earlier one is removed", async () => {
  expect(await ticketOutput.share(ticket)).toMatchObject({ success: true });
  expect(mockDelete).toHaveBeenCalled();
  expect(mockWrite).toHaveBeenCalledWith("JVBERg==", { encoding: "base64" });
  expect(Sharing.shareAsync).toHaveBeenCalledWith("file:///cache/tickets/ticket-1042.pdf", expect.objectContaining({ mimeType: "application/pdf" }));
});

test("another file name is neither written, printed nor shared", async () => {
  expect(await ticketOutput.print({ fileName: "../secret.pdf", pdf: "JVBERg==" })).toMatchObject({ success: false });
  expect(Print.printAsync).not.toHaveBeenCalled();
  expect(await ticketOutput.share({ fileName: "../secret.pdf", pdf: "JVBERg==" })).toMatchObject({ success: false });
  expect(mockWrite).not.toHaveBeenCalled();
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
});

test("the earlier tickets are removed only when there are some", () => {
  mockStored = false;
  ticketOutput.clear();
  expect(mockDelete).not.toHaveBeenCalled();
});
