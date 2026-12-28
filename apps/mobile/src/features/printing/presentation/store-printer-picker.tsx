import type { ReactNode, Ref } from "react";
import { useTranslation } from "react-i18next";
import { ok } from "@shared/functional";
import { ThemedText } from "@mobile/components/themed-text";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useToast } from "@mobile/components/ui/toast";
import { printing, storePrinter, type PrinterSelection, type StorePrinterState } from "@mobile/features/printing/composition";
import { usePrint } from "@mobile/features/printing/presentation/print-provider";
import { PrinterChooser, type PrinterChooserHandle } from "@mobile/features/printing/presentation/printer-chooser";
import { printerLabelsText, printerSummary } from "@mobile/features/printing/presentation/printer-text";

type Props = Readonly<{
  /** Both null with branches off. */
  branch: Readonly<{ branchId: string | null; name: string | null }>;
  /** The store's printer of that branch. */
  current: PrinterSelection | null;
  onSaved: (state: StorePrinterState) => void;
  onClose: (chosen: PrinterSelection | null) => void;
  /** Why the picker is shown, and what else can be done, above the list. */
  notice?: (savePending: boolean) => ReactNode;
  /** A problem the notice already tells. */
  said?: string | null;
  embedded?: boolean;
  ref?: Ref<PrinterChooserHandle>;
}>;

const summaryOf = (selection: PrinterSelection) => {
  const description = printing.describe(selection);
  return description ? printerSummary(description) : selection.printer.displayName;
};

/** The chooser that saves the printer of the whole store, with the same rules wherever it is shown. */
export function StorePrinterPicker({ branch, current, onSaved, onClose, notice, said, embedded, ref }: Props) {
  const { t } = useTranslation();
  const toast = useToast();
  const { known: phonePrinter } = usePrint().phoneChooser;
  // The phone's printer is offered only to a store that has none, and only if the store can keep it.
  const offered = !current && phonePrinter && printing.usability(phonePrinter) === "usable" && printing.toLabelPrinter(phonePrinter)
    ? { selection: phonePrinter, title: t("storePrinterUsedOnPhone", { printer: summaryOf(phonePrinter) }), action: t("storePrinterUseForStore") }
    : undefined;
  const unusable = current && printing.usability(current) === "not-on-this-phone" ? current : null;
  // Replacing a printer this phone cannot use would leave the phones that can without it.
  const confirmChoice = unusable ? (candidate: PrinterSelection) => new Promise<boolean>((resolve) => showConfirmation({
    title: t("storePrinterConfirmTitle"),
    description: t("storePrinterConfirmBody", { current: summaryOf(unusable), next: summaryOf(candidate) }),
    confirmLabel: t("storePrinterConfirm"),
    cancelLabel: t("storePrinterKeep"),
    onConfirm: () => resolve(true),
    onCancel: () => resolve(false),
  })) : undefined;
  const save = async (prepared: PrinterSelection) => {
    const saved = await storePrinter.save(branch.branchId, prepared);
    if (!saved.success) return saved;
    toast({ tone: "success", message: branch.name ? t("storePrinterSavedBranch", { branch: branch.name }) : t("storePrinterSavedStore") });
    onSaved(saved.data);
    return ok(prepared);
  };

  return <PrinterChooser ref={ref} embedded={embedded} purpose="dispatch" allowsAddress known={current} save={save} onClose={onClose}
    title={t("storePrinter")} said={said} offered={offered} confirmChoice={confirmChoice}
    rowNote={(selection) => printerLabelsText(printing.paperFor(selection, "dispatch"))}
    intro={(savePending) => <>
      {notice?.(savePending)}
      <ThemedText>{branch.name ? t("storePrinterForBranch", { branch: branch.name }) : t("storePrinterForStore")}</ThemedText>
      <ThemedText>{t("storePrinterLoadLabels")}</ThemedText>
    </>} />;
}
