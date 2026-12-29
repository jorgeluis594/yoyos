import i18n from "@mobile/i18n";
import { discoveryProblemText, printerConnectionText, printerName, printerSummary, printFailureText, selectionFailureText } from "@mobile/features/printing/presentation/printer-text";

const printFailures = ["PRINTER_NOT_RESPONDING", "BLUETOOTH_CONNECTION_FAILED", "BLUETOOTH_PERMISSION_DENIED", "CONNECTION_LOST", "DELIVERY_UNCONFIRMED",
  "LABEL_CONTENT_OVERFLOW", "LABEL_NOT_SUPPORTED_BY_PRINTER", "PRINTER_BUSY", "PAPER_EMPTY", "COVER_OPEN", "PAPER_MISMATCH", "LABEL_IMAGE_UNREADABLE", "RENDER_FAILED"];
const selectionFailures = ["INVALID_ADDRESS", "NOT_LOCAL_ADDRESS", "OTHER_PRINTER_ADDRESS", "PRINTER_NOT_RESPONDING", "PRINTER_BUSY", "BLUETOOTH_CONNECTION_FAILED", "BLUETOOTH_PERMISSION_DENIED"];
const problems = ["BLUETOOTH_PERMISSION_DENIED", "LOCATION_PERMISSION_DENIED", "BLUETOOTH_OFF", "PERMISSION_DENIED", "NO_LOCAL_NETWORK", "IDENTITY_NOT_REPORTED", "DISCOVERY_FAILED", "PRINTING_UNAVAILABLE"];
const context = { connection: "network", platform: "android" } as const;
const all = () => [
  ...printFailures.map((code) => printFailureText({ code, outcome: "not-sent" }, context)?.text),
  ...selectionFailures.map((code) => selectionFailureText({ code }, "192.168.1.50")?.text),
  ...problems.map((code) => discoveryProblemText({ code }).text),
];

afterEach(() => i18n.changeLanguage("es"));

test("every failure has its own text in Spanish and Portuguese", async () => {
  const spanish = all();
  await i18n.changeLanguage("pt-BR");
  const portuguese = all();
  expect(spanish.every((text) => typeof text === "string" && !text.startsWith("printer"))).toBe(true);
  portuguese.forEach((text, index) => expect(text).not.toBe(spanish[index]));
});

test("on iPhone a silent network printer suggests the local network permission and offers the settings", () => {
  const failure = { code: "PRINTER_NOT_RESPONDING", outcome: "not-sent" } as const;
  expect(printFailureText(failure, context)).toEqual({ text: "La impresora no responde. Puede estar apagada o haber cambiado de dirección.", offersSettings: false });
  const iphone = printFailureText(failure, { connection: "network", platform: "ios" });
  expect(iphone?.offersSettings).toBe(true);
  expect(iphone?.text).toContain("Revisa también que Yoyos tenga permiso de red local.");
});

test("a Brother failure without a new reason keeps the text its screen shows", () => {
  for (const [code, text] of [["PAPER_EMPTY", "La impresora no tiene etiquetas."], ["COVER_OPEN", "Cierra la tapa de la impresora."],
    ["PAPER_MISMATCH", "Coloca el rollo de 62 × 100 mm (DK-11202)."]]) expect(printFailureText({ code, outcome: "unknown" }, context)?.text).toBe(text);
  expect(printFailureText({ code: "COMMUNICATION_FAILED", outcome: "unknown" }, context)).toBeNull();
  expect(printFailureText({ code: "DEVICE_ERROR", outcome: "not-sent" }, context)).toBeNull();
  expect(selectionFailureText({ code: "OPERATION_CANCELLED" })).toBeNull();
});

test("names a printer and its connection", () => {
  const unidentified = { model: null, connection: { kind: "bluetooth", address: "00:11:22:33:44:55", name: "BT-Printer" }, completion: "sent" } as const;
  expect(printerName(unidentified, "list")).toBe("Impresora sin identificar");
  expect(printerSummary(unidentified)).toBe("Impresora de etiquetas · Bluetooth");
  expect(printerConnectionText(unidentified)).toBe("Bluetooth · BT-Printer");
  expect(printerConnectionText({ ...unidentified, connection: { kind: "network", address: "192.168.1.50" } })).toBe("Red · 192.168.1.50");
});
