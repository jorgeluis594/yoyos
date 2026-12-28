import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import { brotherAdapter, parseBrotherSelection } from "@mobile/features/printing/infrastructure/brother-adapter";
import { createPrinterPreference } from "@mobile/features/printing/infrastructure/printer-preference";
import { temporaryDocuments } from "@mobile/features/printing/infrastructure/temporary-documents";
import { parseTsplSelection, tsplAdapter } from "@mobile/features/printing/infrastructure/tspl/tspl-adapter";

export const printing = createPrintingOperations({
  adapters: Platform.OS === "android" ? [brotherAdapter, tsplAdapter] : Platform.OS === "ios" ? [tsplAdapter] : [],
  preferences: createPrinterPreference(SecureStore, (selection) => parseBrotherSelection(selection) !== null || parseTsplSelection(selection) !== null),
  temporaryDocuments,
  // No print uses the store's printer yet.
  refreshStoreAddress: async () => undefined,
  reportDiagnostic: ({ event, ...fields }) => console.warn(`[printing] ${event}`, fields),
});

export const cleanOldPrintDocuments = temporaryDocuments.removeOrphans;
export type { ConnectError, DiscoveryProblem, FindPrinterError, PrintExecution, PrinterDiscovery, SelectPrinterError, SelectionResult, PrintFailure, PrintOutcome, PrintStage, PrintTarget } from "@mobile/features/printing/application/contracts";
export type { CopyCount, LabelFormat, LabelPaper, LabelPurpose, PrinterDescription, PrinterSelection, PrintReceipt } from "@mobile/features/printing/domain/printing";
export { labelImageName, makeCopyCount } from "@mobile/features/printing/domain/printing";
