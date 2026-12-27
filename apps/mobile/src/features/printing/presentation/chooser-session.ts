import { createContext } from "react";
import type { PrinterSelection, SelectPrinterError } from "@mobile/features/printing/composition";
import type { Result } from "@shared/result";

/** What the chooser needs from the print session; `PrintProvider` supplies it. */
export type ChooserSession = Readonly<{
  selection: PrinterSelection | null;
  preferenceWarning: string | null;
  /** Makes the printer the chosen one of the session; `isCurrent` turns false when the chooser closes. */
  choose: (candidate: PrinterSelection, isCurrent: () => boolean) => Promise<Result<PrinterSelection, SelectPrinterError>>;
}>;
export const ChooserSessionContext = createContext<ChooserSession | null>(null);
