import i18n from "@mobile/i18n";
import type { LabelPaper, PrinterDescription } from "@mobile/features/printing/domain/printing";

/** `list` names a printer offered in the chooser; `chosen` the one the seller already picked. */
export const printerName = (printer: PrinterDescription, place: "list" | "chosen") =>
  printer.model ?? i18n.t(place === "list" ? "printerUnidentified" : "printerGenericName");

export function printerConnectionText({ connection }: PrinterDescription): string {
  if (connection.kind !== "bluetooth") return i18n.t(connection.kind === "wifi" ? "printerConnectionWifi" : "printerConnectionNetwork", { address: connection.address });
  // The announced name only helps to tell apart a printer that reports no model.
  return connection.name ? i18n.t("printerConnectionBluetoothNamed", { name: connection.name }) : i18n.t("printerConnectionBluetooth");
}

/** The chosen printer in one line. */
export const printerSummary = (printer: PrinterDescription) =>
  `${printerName(printer, "chosen")} · ${printer.connection.kind === "bluetooth" ? i18n.t("printerConnectionBluetooth") : printer.connection.address}`;

/** Which labels to load for a printer; the app cannot detect their size. */
export const printerLabelsText = (paper: LabelPaper | null) =>
  paper ? i18n.t(paper.format.widthMm === 100 ? "printerLabelsSheet" : "printerLabelsRoll") : null;

export type PrinterFailureText = Readonly<{ text: string; offersSettings: boolean }>;
const plain = (text: string): PrinterFailureText => ({ text, offersSettings: false });
const withSettings = (text: string): PrinterFailureText => ({ text, offersSettings: true });

/** Reason of a label that did not go out. Null when the failure keeps the text its screen already shows. */
export function printFailureText(
  failure: Readonly<{ code: string; outcome: "not-sent" | "unknown" }>,
  context: Readonly<{ connection: PrinterDescription["connection"]["kind"] | null; platform: string }>,
): PrinterFailureText | null {
  switch (failure.code) {
    case "PRINTER_NOT_RESPONDING": return context.platform === "ios" && context.connection === "network"
      ? withSettings(`${i18n.t("printerNotResponding")} ${i18n.t("printerCheckLocalNetwork")}`) : plain(i18n.t("printerNotResponding"));
    case "BLUETOOTH_CONNECTION_FAILED": return plain(i18n.t("printerBluetoothFailed"));
    case "BLUETOOTH_PERMISSION_DENIED": return withSettings(i18n.t("printerBluetoothPermission"));
    case "CONNECTION_LOST": return plain(i18n.t("printerConnectionLost"));
    case "DELIVERY_UNCONFIRMED": return plain(i18n.t("printerDeliveryUnconfirmed"));
    case "LABEL_IMAGE_UNREADABLE": case "RENDER_FAILED": return plain(i18n.t("printerLabelNotPrepared"));
    case "LABEL_CONTENT_OVERFLOW": return plain(i18n.t("printerLabelOverflow"));
    case "LABEL_NOT_SUPPORTED_BY_PRINTER": return plain(i18n.t("printerLabelNeedsBrother"));
    case "PRINTER_BUSY": return plain(i18n.t("printerBusyElsewhere"));
    // The Brother can report these three with an uncertain outcome: they name the cause and never say what came out.
    case "PAPER_EMPTY": return plain(i18n.t("printerNoLabels"));
    case "COVER_OPEN": return plain(i18n.t("printerCoverOpen"));
    // Only the Brother reports it, and order labels use its 62 mm roll.
    case "PAPER_MISMATCH": return plain(i18n.t("printerWrongRoll"));
    default: return null;
  }
}

/** Why a printer chosen or typed by the seller was not accepted; null for a choice the seller abandoned. */
export function selectionFailureText(failure: Readonly<{ code: string }>, address = ""): PrinterFailureText | null {
  switch (failure.code) {
    case "OPERATION_CANCELLED": return null;
    case "INVALID_ADDRESS": return plain(i18n.t("printerInvalidAddress"));
    case "NOT_LOCAL_ADDRESS": return plain(i18n.t("printerNotLocalAddress"));
    case "OTHER_PRINTER_ADDRESS": return plain(i18n.t("printerOtherAddress"));
    case "PRINTER_NOT_RESPONDING": return plain(i18n.t("printerAddressNotResponding", { address }));
    case "PRINTER_BUSY": return plain(i18n.t("printerBusyElsewhere"));
    case "BLUETOOTH_CONNECTION_FAILED": return plain(i18n.t("printerBluetoothFailed"));
    case "BLUETOOTH_PERMISSION_DENIED": return withSettings(i18n.t("printerBluetoothPermission"));
    case "PRINTING_UNAVAILABLE": return plain(i18n.t("printingUnavailableDevice"));
    case "STORE_PRINTER_NOT_SAVED": return plain(i18n.t("storePrinterNotSaved"));
    case "BRANCH_NOT_ALLOWED": return plain(i18n.t("saleBranch.noLongerThere"));
    default: return plain(i18n.t("printerSelectionError"));
  }
}

export function discoveryProblemText(problem: Readonly<{ code: string }>): PrinterFailureText {
  switch (problem.code) {
    case "BLUETOOTH_PERMISSION_DENIED": return withSettings(i18n.t("printerBluetoothPermission"));
    case "LOCATION_PERMISSION_DENIED": return withSettings(i18n.t("printerLocationPermission"));
    case "BLUETOOTH_OFF": return plain(i18n.t("printerBluetoothOff"));
    case "PERMISSION_DENIED": return withSettings(i18n.t("printerPermissionError"));
    case "NO_LOCAL_NETWORK": return plain(i18n.t("printerNoLocalNetwork"));
    case "IDENTITY_NOT_REPORTED": return plain(i18n.t("printerIdentityError"));
    case "PRINTING_UNAVAILABLE": return plain(i18n.t("printingUnavailableDevice"));
    default: return plain(i18n.t("printerSearchError"));
  }
}
