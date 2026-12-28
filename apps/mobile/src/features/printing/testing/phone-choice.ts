import { ok } from "@shared/functional";
import type { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrinterDiscovery } from "@mobile/features/printing/application/contracts";
import type { LabelPurpose, PrinterSelection } from "@mobile/features/printing/domain/printing";

type Operations = ReturnType<typeof createPrintingOperations>;

/** What the phone's chooser does: check the printer, then keep it on the phone. */
export async function choosePhonePrinter(operations: Operations, value: PrinterSelection, isCurrent: () => boolean = () => true) {
  const prepared = await operations.prepareChoice(value, isCurrent);
  return prepared.success ? ok(await operations.savePhonePrinter(prepared.data)) : prepared;
}

const current = async (operations: Operations) => {
  const saved = await operations.phonePrinter();
  return saved.success ? saved.data : null;
};

/** A search of the phone's chooser, which knows the printer saved on the phone. */
export const searchFromPhone = async (operations: Operations, onUpdate?: (discovery: PrinterDiscovery) => void, purpose: LabelPurpose = "dispatch") =>
  operations.discoverPrinters({ purpose, known: await current(operations), onUpdate });

export const findFromPhone = async (operations: Operations, input: Readonly<{ address: string; found: readonly PrinterSelection[] }>) =>
  operations.findPrinterAt({ ...input, known: await current(operations) });
