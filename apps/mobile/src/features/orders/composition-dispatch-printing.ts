import { readCurrentBranch, selectedBranch } from "@mobile/composition/branches";
import { orders } from "@mobile/features/orders/composition";
import { printing, storePrinter } from "@mobile/features/printing/composition";
import type { PrinterSelection } from "@mobile/features/printing/composition";
import { createDispatchLabelFit, renderDispatchLabel } from "@mobile/features/orders/infrastructure/dispatch-label-renderer";

export const dispatchPrinting = {
  readCurrentBranch,
  forgetBranch: selectedBranch.forget,
  /** Changing the branch in the setup dialog is also the answer of «Nueva venta». */
  rememberBranch: selectedBranch.save,
  readStorePrinter: storePrinter.read,
  /** Fresh read of the configured sender on every call; a failure is never replaced by the company name. */
  readSender: orders.getDispatchSender,
  readOrder: orders.get,
  usability: printing.usability,
  paperFor: (printer: PrinterSelection) => printing.paperFor(printer, "dispatch"),
  createFit: createDispatchLabelFit,
  reserve: printing.withPrinter,
  render: renderDispatchLabel,
};
