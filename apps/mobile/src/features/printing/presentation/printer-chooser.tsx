import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { Button } from "@mobile/components/ui/button";
import { ThemedText } from "@mobile/components/themed-text";
import { printing, type PrinterDiscovery, type PrinterSelection, type SelectPrinterError } from "@mobile/features/printing/composition";
import { discoveryProblemText, printerSummary, selectionFailureText } from "@mobile/features/printing/presentation/printer-text";
import type { Result } from "@shared/result";

/** What the chooser needs from the print session; `PrintProvider` supplies it. */
export type ChooserSession = Readonly<{
  selection: PrinterSelection | null;
  preferenceWarning: string | null;
  /** Makes the printer the chosen one of the session; `isCurrent` turns false when the chooser closes. */
  choose: (candidate: PrinterSelection, isCurrent: () => boolean) => Promise<Result<PrinterSelection, SelectPrinterError>>;
}>;
export const ChooserSessionContext = createContext<ChooserSession | null>(null);

const empty: PrinterDiscovery = { printers: [], problems: [] };

/**
 * Content of the printer chooser, without a modal: the screen that shows it decides where.
 * It searches as soon as it appears. `onClose` receives the printer just chosen, or null when the seller left.
 */
export function PrinterChooser({ onClose }: Readonly<{ onClose: (chosen: PrinterSelection | null) => void }>) {
  const { t } = useTranslation();
  const session = useContext(ChooserSessionContext);
  if (!session) throw new Error("PrintProvider is required");
  const mounted = useRef(true);
  const searchRevision = useRef(0);
  const available = Platform.OS === "android";
  const [discovery, setDiscovery] = useState<PrinterDiscovery>(empty);
  const [searching, setSearching] = useState(available);
  const [error, setError] = useState<string | null>(null);

  const runSearch = () => {
    const revision = ++searchRevision.current;
    const isLatest = () => mounted.current && searchRevision.current === revision;
    const show = (found: PrinterDiscovery) => { if (isLatest()) setDiscovery(found); };
    void printing.discoverPrinters(show).then(show)
      .catch(() => { if (isLatest()) setError(t('printerSearchError')); })
      .finally(() => { if (isLatest()) setSearching(false); });
  };
  const searchAgain = () => {
    setSearching(true);
    setError(null);
    setDiscovery(empty);
    runSearch();
  };
  useEffect(() => {
    mounted.current = true;
    if (available) runSearch();
    return () => { mounted.current = false; };
    // The search starts once per appearance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = (candidate: PrinterSelection) => {
    void session.choose(candidate, () => mounted.current).then((result) => {
      if (!mounted.current) return;
      if (result.success) onClose(result.data);
      else setError(selectionFailureText(result.error)?.text ?? null);
    });
  };

  const current = session.selection ? printing.describe(session.selection) : null;
  const { printers, problems } = discovery;
  return <ScrollView contentContainerStyle={styles.content}>
    <ThemedText type="subtitle">{t('labelPrinter')}</ThemedText>
    {!available ? <ThemedText>{t('printingUnavailableDevice')}</ThemedText> : <>
      {current ? <ThemedText>{t('currentPrinter', { name: printerSummary(current) })}</ThemedText> : null}
      {session.preferenceWarning ? <ThemedText accessibilityRole="alert">{session.preferenceWarning}</ThemedText> : null}
      {error ? <ThemedText accessibilityRole="alert">{error}</ThemedText> : null}
      {problems.map((problem) => <ThemedText key={problem.code} accessibilityRole="alert">{discoveryProblemText(problem).text}</ThemedText>)}
      {printers.length === 0 && problems.length === 0 && !searching && !error ? <ThemedText>{t('noPrintersFound')}</ThemedText> : null}
      {printers.map((candidate) => <Button key={candidate.printer.id} variant="secondary" onPress={() => choose(candidate)}>{candidate.printer.displayName}</Button>)}
      <Button onPress={searchAgain} loading={searching}>{t('searchAgain')}</Button>
    </>}
    <Button variant="ghost" onPress={() => onClose(null)}>{t('cancel')}</Button>
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { padding: 24, paddingTop: 64, gap: 16 },
});
