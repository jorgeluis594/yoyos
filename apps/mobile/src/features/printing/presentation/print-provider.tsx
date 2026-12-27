import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Modal, Platform, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { err, ok } from "@shared/functional";
import { Button } from "@mobile/components/ui/button";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { cleanOldPrintDocuments, printing, type LabelPaper, type LabelPurpose, type PrintExecution, type PrinterDescription, type PrintStage, type PrinterSelection } from "@mobile/features/printing/composition";
import { ChooserSessionContext, PrinterChooser, type ChooserSession } from "@mobile/features/printing/presentation/printer-chooser";
import translations from '@mobile/i18n';

type AttemptResult =
  | Readonly<{ status: "completed" }>
  | Readonly<{ status: "selection-required" }>
  | Readonly<{ status: "failed"; message: string; outcome: "not-sent" | "unknown" }>;
export type PrintWork = (execution: PrintExecution) => Promise<AttemptResult>;
export type PrintAttempt = Readonly<{ purpose: LabelPurpose; run: PrintWork }>;
type Notice =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "preparing" | PrintStage | "selecting-printer"; id: number }>
  | Readonly<{ status: "succeeded"; id: number }>
  | Readonly<{ status: "failed"; id: number; message: string; outcome: "not-sent" | "unknown" }>;
type PrintContextValue = Readonly<{
  startAttempt: (attempt: PrintAttempt) => void;
  showPrinterPicker: () => void;
  dismissNotice: () => void;
  printer: PrinterDescription | null;
  /** Paper the chosen printer uses for the purpose; null without a printer or when it cannot print it. */
  paperFor: (purpose: LabelPurpose) => LabelPaper | null;
}>;

const PrintContext = createContext<PrintContextValue | null>(null);

export function PrintProvider({ children }: { children: ReactNode }) {
  const { state } = useAccess();
  const sessionKey = state.status === "ready" ? `${state.user.id}:${state.company.id}` : null;
  useEffect(() => { void cleanOldPrintDocuments(); }, []);
  return <PrintSession key={sessionKey ?? "signed-out"} sessionKey={sessionKey}>{children}</PrintSession>;
}

function PrintSession({ children, sessionKey }: { children: ReactNode; sessionKey: string | null }) {
  const { t } = useTranslation();
  const sessionRef = useRef(sessionKey);
  const sequence = useRef(0);
  const selectionRevision = useRef(0);
  const activeAttempt = useRef<PrintAttempt | null>(null);
  const [notice, setNotice] = useState<Notice>({ status: "idle" });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selection, setSelection] = useState<PrinterSelection | null>(null);
  const [preferenceWarning, setPreferenceWarning] = useState<string | null>(null);
  const [confirmRetry, setConfirmRetry] = useState(false);

  useEffect(() => {
    if (!sessionKey) return;
    const startedAt = selectionRevision.current;
    void printing.loadPrinterPreference().then((result) => {
      if (sessionRef.current !== sessionKey || selectionRevision.current !== startedAt) return;
      if (result.success) setSelection(result.data);
      else setPreferenceWarning(translations.t('printerPreferenceError'));
    });
    return () => { sessionRef.current = null; };
  }, [sessionKey]);

  const execute = (id: number, attempt: PrintAttempt, key: string) => {
    if (sequence.current !== id || sessionRef.current !== key) return;
    setNotice({ status: "preparing", id });
    const execution: PrintExecution = {
      isSessionCurrent: () => sessionRef.current === key,
      onStage: (stage) => { if (sequence.current === id && sessionRef.current === key) setNotice({ status: stage, id }); },
    };
    void attempt.run(execution).then((result) => {
      if (sequence.current !== id || sessionRef.current !== key) return;
      if (result.status === "selection-required") {
        setNotice({ status: "selecting-printer", id });
        setPickerOpen(true);
      } else if (result.status === "completed") setNotice({ status: "succeeded", id });
      else setNotice({ status: "failed", id, message: result.message, outcome: result.outcome });
    }).catch(() => {
      if (sequence.current === id && sessionRef.current === key) setNotice({ status: "failed", id, message: translations.t('printingError'), outcome: "unknown" });
    });
  };
  const startAttempt = (attempt: PrintAttempt) => {
    if (!sessionKey) return;
    activeAttempt.current = attempt;
    setConfirmRetry(false);
    execute(++sequence.current, attempt, sessionKey);
  };
  const showPrinterPicker = () => { if (sessionKey && Platform.OS === "android") setPickerOpen(true); };
  const dismissNotice = () => { sequence.current++; activeAttempt.current = null; setNotice({ status: "idle" }); setPickerOpen(false); setConfirmRetry(false); };
  const choose: ChooserSession["choose"] = async (candidate, isCurrent) => {
    const revision = ++selectionRevision.current;
    const isLatest = () => sessionRef.current !== null && selectionRevision.current === revision;
    const result = await printing.selectPrinter(candidate, () => isCurrent() && isLatest());
    if (!result.success) return result;
    if (!isLatest()) return err({ code: "OPERATION_CANCELLED", message: "Another printer was chosen" });
    setSelection(result.data.selection);
    setPreferenceWarning(result.data.persistence.status === "session-only" ? translations.t('printerSessionOnly') : null);
    return ok(result.data.selection);
  };
  const closePicker = (chosen: PrinterSelection | null) => {
    setPickerOpen(false);
    if (!chosen) {
      if (notice.status === "selecting-printer") dismissNotice();
    } else if (notice.status === "selecting-printer") {
      if (sequence.current === notice.id && activeAttempt.current && sessionRef.current) execute(notice.id, activeAttempt.current, sessionRef.current);
    } else if (notice.status === "failed" && sequence.current === notice.id && activeAttempt.current) {
      if (notice.outcome === "unknown") setConfirmRetry(true);
      else startAttempt(activeAttempt.current);
    }
  };
  const retryLatest = () => {
    if (notice.status !== "failed" || !activeAttempt.current) return;
    if (notice.outcome === "unknown" && !confirmRetry) { setConfirmRetry(true); return; }
    startAttempt(activeAttempt.current);
  };

  const printer = selection ? printing.describe(selection) : null;
  const paperFor = (purpose: LabelPurpose) => selection ? printing.paperFor(selection, purpose) : null;
  const chooserSession: ChooserSession = { selection, preferenceWarning, choose };

  return <PrintContext.Provider value={{ startAttempt, showPrinterPicker, dismissNotice, printer, paperFor }}><ChooserSessionContext.Provider value={chooserSession}>
    {children}
    {sessionKey && notice.status !== "idle" ? <ThemedView type="backgroundElement" style={styles.notice} accessibilityLiveRegion="polite" testID="print-notice">
      <ThemedText type="smallBold">{notice.status === "succeeded" ? t('printSent') : notice.status === "failed" ? t('printFailed') : notice.status === "selecting-printer" ? t('choosePrinter') : t('preparingPrint')}</ThemedText>
      {notice.status === "failed" ? <ThemedText>{notice.message}</ThemedText> : notice.status === "succeeded" ? <ThemedText>{t('sdkConfirmed')}</ThemedText> : <ThemedText themeColor="textSecondary">{notice.status === "sending" ? t('sendingToPrinter') : t('pleaseWait')}</ThemedText>}
      {notice.status === "failed" && notice.outcome === "unknown" ? <ThemedText>{t('duplicatePrintWarning')}</ThemedText> : null}
      {confirmRetry ? <ThemedText>{t('confirmDuplicatePrint')}</ThemedText> : null}
      <View style={styles.row}>
        {notice.status === "failed" ? <Button onPress={retryLatest}>{confirmRetry ? t('confirmRetry') : t('retry')}</Button> : null}
        {notice.status === "failed" || notice.status === "selecting-printer" ? <Button variant="secondary" onPress={showPrinterPicker}>{t('choosePrinterAction')}</Button> : null}
        <Button variant="ghost" onPress={dismissNotice}>{t('close')}</Button>
      </View>
    </ThemedView> : null}
    <Modal visible={pickerOpen} animationType="slide" onRequestClose={() => closePicker(null)}>
      {pickerOpen ? <PrinterChooser onClose={closePicker} /> : null}
    </Modal>
  </ChooserSessionContext.Provider></PrintContext.Provider>;
}

export function usePrint() {
  const value = useContext(PrintContext);
  if (!value) throw new Error("PrintProvider is required");
  return value;
}

const styles = StyleSheet.create({
  notice: { position: "absolute", left: 12, right: 12, bottom: 24, borderRadius: 16, padding: 16, gap: 8, elevation: 8, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 10 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
