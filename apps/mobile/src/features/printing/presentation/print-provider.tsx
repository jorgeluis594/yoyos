import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Modal, Platform, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { err, ok } from "@shared/functional";
import { Button } from "@mobile/components/ui/button";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { cleanOldPrintDocuments, printing, type LabelPaper, type LabelPurpose, type PrintExecution, type PrinterDescription, type PrintStage, type PrinterSelection } from "@mobile/features/printing/composition";
import { createNoticeStore, NoticeStoreContext, PrintNoticeStack } from "@mobile/features/printing/presentation/print-notice-stack";
import { PrinterChooser, type PrinterChooserHandle, type PrinterChooserTarget } from "@mobile/features/printing/presentation/printer-chooser";
import translations from '@mobile/i18n';

type AttemptResult =
  | Readonly<{ status: "completed" }>
  | Readonly<{ status: "selection-required" }>
  /** The chosen printer has no paper for this label; nothing was sent. */
  | Readonly<{ status: "incompatible" }>
  | Readonly<{ status: "failed"; message: string; outcome: "not-sent" | "unknown" }>;
export type PrintWork = (execution: PrintExecution) => Promise<AttemptResult>;
export type PrintAttempt = Readonly<{ purpose: LabelPurpose; run: PrintWork }>;
type Notice =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "preparing" | PrintStage | "selecting-printer"; id: number }>
  | Readonly<{ status: "succeeded" | "incompatible"; id: number }>
  | Readonly<{ status: "failed"; id: number; message: string; outcome: "not-sent" | "unknown" }>;
type PrintContextValue = Readonly<{
  startAttempt: (attempt: PrintAttempt) => void;
  showPrinterPicker: () => void;
  dismissNotice: () => void;
  printer: PrinterDescription | null;
  /** Paper the chosen printer uses for the purpose; null without a printer or when it cannot print it. */
  paperFor: (purpose: LabelPurpose) => LabelPaper | null;
  /** To show the chooser of this phone's printer somewhere else. */
  phoneChooser: PrinterChooserTarget;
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
  const chooser = useRef<PrinterChooserHandle>(null);
  const [notice, setNotice] = useState<Notice>({ status: "idle" });
  // Only a choice made from the print notice may resume the label that waits in it.
  const [picker, setPicker] = useState<"notice" | "elsewhere" | null>(null);
  // Message of an earlier uncertain result of this label; only the seller's confirmation clears it.
  const [doubt, setDoubt] = useState<string | null>(null);
  const [selection, setSelection] = useState<PrinterSelection | null>(null);
  const [preferenceWarning, setPreferenceWarning] = useState<string | null>(null);
  const [confirmRetry, setConfirmRetry] = useState(false);
  const [notices] = useState(createNoticeStore);

  useEffect(() => {
    if (!sessionKey) return;
    const startedAt = selectionRevision.current;
    void printing.loadPhonePrinter().then((result) => {
      if (sessionRef.current !== sessionKey || selectionRevision.current !== startedAt) return;
      if (result.success) setSelection(result.data);
      else setPreferenceWarning(translations.t('printerPreferenceError'));
    });
    return () => { sessionRef.current = null; };
  }, [sessionKey]);

  const fail = (id: number, message: string, outcome: "not-sent" | "unknown") => {
    if (outcome === "unknown") setDoubt(message);
    setNotice({ status: "failed", id, message, outcome });
  };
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
        setPicker("notice");
      } else if (result.status === "completed") setNotice({ status: "succeeded", id });
      else if (result.status === "incompatible") setNotice({ status: "incompatible", id });
      else fail(id, result.message, result.outcome);
    }).catch(() => {
      if (sequence.current === id && sessionRef.current === key) fail(id, translations.t('printingError'), "unknown");
    });
  };
  const startAttempt = (attempt: PrintAttempt) => {
    if (!sessionKey) return;
    activeAttempt.current = attempt;
    setDoubt(null);
    setConfirmRetry(false);
    execute(++sequence.current, attempt, sessionKey);
  };
  /** Runs the waiting label again, keeping what is known about its earlier results. */
  const resume = () => {
    if (!sessionKey || !activeAttempt.current) return;
    setConfirmRetry(false);
    execute(++sequence.current, activeAttempt.current, sessionKey);
  };
  const showPrinterPicker = () => { if (sessionKey) setPicker("elsewhere"); };
  const dismissNotice = () => { sequence.current++; activeAttempt.current = null; setNotice({ status: "idle" }); setPicker(null); setDoubt(null); setConfirmRetry(false); };
  const save: PrinterChooserTarget["save"] = async (prepared) => {
    const revision = ++selectionRevision.current;
    const cancelled = () => err({ code: "OPERATION_CANCELLED", message: "The choice was abandoned" });
    if (sessionRef.current === null) return cancelled();
    const saved = await printing.savePhonePrinter(prepared);
    if (sessionRef.current === null || selectionRevision.current !== revision) return cancelled();
    setSelection(saved.selection);
    setPreferenceWarning(saved.persistence.status === "session-only" ? translations.t('printerSessionOnly') : null);
    return ok(saved.selection);
  };
  const closePicker = (chosen: PrinterSelection | null) => {
    setPicker(null);
    if (picker !== "notice") return;
    if (!chosen) {
      if (notice.status === "selecting-printer") dismissNotice();
      return;
    }
    const attempt = activeAttempt.current;
    if (notice.status === "idle" || notice.status === "succeeded" || !attempt || sequence.current !== notice.id) return;
    if (!printing.paperFor(chosen, attempt.purpose)) {
      setConfirmRetry(false);
      setNotice({ status: "incompatible", id: notice.id });
    } else if (doubt !== null) {
      setNotice({ status: "failed", id: notice.id, message: doubt, outcome: "unknown" });
      setConfirmRetry(true);
    } else resume();
  };
  const retryLatest = () => {
    if (notice.status !== "failed") return;
    if (doubt !== null && !confirmRetry) { setConfirmRetry(true); return; }
    setDoubt(null);
    resume();
  };

  const printer = selection ? printing.describe(selection) : null;
  const paperFor = (purpose: LabelPurpose) => selection ? printing.paperFor(selection, purpose) : null;
  const phoneChooser: PrinterChooserTarget = { known: selection, warning: preferenceWarning, save };

  return <PrintContext.Provider value={{ startAttempt, showPrinterPicker, dismissNotice, printer, paperFor, phoneChooser }}><NoticeStoreContext.Provider value={notices}>
    {children}
    <PrintNoticeStack store={notices}>{sessionKey && notice.status !== "idle" ? <ThemedView type="backgroundElement" style={styles.notice} accessibilityLiveRegion="polite" testID="print-notice">
      <ThemedText type="smallBold">{notice.status === "succeeded" ? t('printSent') : notice.status === "incompatible" ? t('printerLabelNeedsBrother') : notice.status === "failed" ? t('printFailed') : notice.status === "selecting-printer" ? t('choosePrinter') : t('preparingPrint')}</ThemedText>
      {notice.status === "failed" ? <ThemedText>{notice.message}</ThemedText> : notice.status === "succeeded" ? <ThemedText>{t('sdkConfirmed')}</ThemedText> : notice.status === "incompatible" ? null : <ThemedText themeColor="textSecondary">{notice.status === "sending" ? t('sendingToPrinter') : t('pleaseWait')}</ThemedText>}
      {doubt !== null && (notice.status === "failed" || notice.status === "incompatible") ? <ThemedText>{t('duplicatePrintWarning')}</ThemedText> : null}
      {confirmRetry ? <ThemedText>{t('confirmDuplicatePrint')}</ThemedText> : null}
      <View style={styles.row}>
        {notice.status === "failed" ? <Button onPress={retryLatest}>{confirmRetry ? t('confirmRetry') : t('retry')}</Button> : null}
        {notice.status === "failed" || notice.status === "selecting-printer" || notice.status === "incompatible" ? <Button variant="secondary" onPress={() => setPicker("notice")}>{t('choosePrinterAction')}</Button> : null}
        <Button variant="ghost" onPress={dismissNotice}>{t('close')}</Button>
      </View>
    </ThemedView> : null}</PrintNoticeStack>
    <Modal visible={picker !== null} animationType="slide" onRequestClose={() => { if (!chooser.current?.goBack()) closePicker(null); }}>
      {picker !== null ? <PrinterChooser ref={chooser} purpose="product" allowsAddress={false}
        emptyText={t(Platform.OS === "ios" ? 'printerLabelNeedsBrother' : 'noBrotherFound')} {...phoneChooser} onClose={closePicker} /> : null}
    </Modal>
  </NoticeStoreContext.Provider></PrintContext.Provider>;
}

export function usePrint() {
  const value = useContext(PrintContext);
  if (!value) throw new Error("PrintProvider is required");
  return value;
}

const styles = StyleSheet.create({
  notice: { borderRadius: 16, padding: 16, gap: 8, elevation: 8, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 10 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
