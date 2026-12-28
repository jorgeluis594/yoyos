import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { request } from "@mobile/composition/auth";
import { readCurrentBranch } from "@mobile/composition/branches";
import { createChooseProductPrinter } from "@mobile/features/printing/application/choose-product-printer";
import type { PrintingDiagnostic } from "@mobile/features/printing/application/contracts";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import { createStorePrinter } from "@mobile/features/printing/application/store-printer";
import { createLabelPrinterApi } from "@mobile/features/printing/infrastructure/label-printer-api";
import { brotherAdapter, parseBrotherSelection } from "@mobile/features/printing/infrastructure/brother-adapter";
import { createPrinterPreference } from "@mobile/features/printing/infrastructure/printer-preference";
import { temporaryDocuments } from "@mobile/features/printing/infrastructure/temporary-documents";
import { parseTsplSelection, tsplAdapter } from "@mobile/features/printing/infrastructure/tspl/tspl-adapter";

const reportDiagnostic = ({ event, ...fields }: PrintingDiagnostic) => console.warn(`[printing] ${event}`, fields);

export const printing = createPrintingOperations({
  adapters: Platform.OS === "android" ? [brotherAdapter, tsplAdapter] : Platform.OS === "ios" ? [tsplAdapter] : [],
  // An iPhone has no way to reach the Brother, and still has to name the store's.
  describeOnly: Platform.OS === "ios" ? [brotherAdapter] : [],
  preferences: createPrinterPreference(SecureStore, (selection) => parseBrotherSelection(selection) !== null || parseTsplSelection(selection) !== null),
  temporaryDocuments,
  refreshStoreAddress: (found) => storePrinter.refreshAddress(found),
  reportDiagnostic,
});

/** The printer every phone of the store uses, kept on the server. */
export const storePrinter = createStorePrinter({
  api: createLabelPrinterApi(request), toLabelPrinter: printing.toLabelPrinter, fromLabelPrinter: printing.fromLabelPrinter, reportDiagnostic,
});

/** The printer of one product label: the store's when it can print it, the phone's otherwise. */
export const chooseProductPrinter = createChooseProductPrinter({
  readCurrentBranch, readStorePrinter: storePrinter.read, phonePrinter: printing.phonePrinter, usability: printing.usability, paperFor: printing.paperFor,
});

export const cleanOldPrintDocuments = temporaryDocuments.removeOrphans;
export type { ConnectError, DiscoveryProblem, FindPrinterError, PrinterUsability, PrintExecution, PrinterDiscovery, SelectPrinterError, SelectionResult, PrintFailure, PrintOutcome, PrintStage, PrintTarget } from "@mobile/features/printing/application/contracts";
export type { ProductPrinterChoice, ProductPrinterError } from "@mobile/features/printing/application/choose-product-printer";
export type { StorePrinterState } from "@mobile/features/printing/application/store-printer";
export type { CopyCount, LabelFormat, LabelPaper, LabelPurpose, PrinterDescription, PrinterSelection, PrintReceipt } from "@mobile/features/printing/domain/printing";
export { labelImageName, makeCopyCount } from "@mobile/features/printing/domain/printing";
