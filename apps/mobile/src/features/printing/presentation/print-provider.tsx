import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { err, ok } from "@shared/functional";
import { Button } from "@mobile/components/ui/button";
import { Modal } from "@mobile/components/ui/modal";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { useSignedInAccount } from "@mobile/composition/branches";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useCan } from "@mobile/features/users/ui-composition";
import { chooseProductPrinter, cleanOldPrintDocuments, printing, type LabelPaper, type LabelPurpose, type PrintExecution, type PrintTarget, type ProductPrinterChoice, type PrinterDescription, type PrintStage, type PrinterSelection } from "@mobile/features/printing/composition";
import { createNoticeStore, NoticeStoreContext, PrintNoticeStack } from "@mobile/features/printing/presentation/print-notice-stack";
import { PrinterChooser, type PrinterChooserHandle, type PrinterChooserTarget } from "@mobile/features/printing/presentation/printer-chooser";
import translations from '@mobile/i18n';

type AttemptResult =
  | Readonly<{ status: "completed" }>
  | Readonly<{ status: "selection-required" }>
  /** `printerSource` says whose printer it was for; only the phone's can be chosen again from the notice. */
  | Readonly<{ status: "failed"; message: string; outcome: "not-sent" | "unknown"; printerSource: PrintTarget["source"] | null }>;
export type PrintWork = (execution: PrintExecution, choosePrinter: () => Promise<ProductPrinterChoice>) => Promise<AttemptResult>;
export type PrintAttempt = Readonly<{ run: PrintWork }>;
type Notice =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "preparing" | PrintStage | "selecting-printer"; id: number }>
  | Readonly<{ status: "succeeded"; id: number }>
  | Readonly<{ status: "failed"; id: number; message: string; outcome: "not-sent" | "unknown"; printerSource: PrintTarget["source"] | null }>;
type PrintContextValue = Readonly<{
  startAttempt: (attempt: PrintAttempt) => void;
  showPrinterPicker: () => void;
  dismissNotice: () => void;
  printer: PrinterDescription | null;
  /** Paper the chosen printer uses for the purpose; null without a printer or when it cannot print it. */
  paperFor: (purpose: LabelPurpose) => LabelPaper | null;
  describe: (selection: PrinterSelection) => PrinterDescription | null;
  /** The printer a product label would use now for this person. */
  chooseProductPrinter: () => Promise<ProductPrinterChoice>;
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
  const account = useSignedInAccount();
  const dispatches = useCan("orders.dispatch");
  const everyBranch = useCan("branches.manage");
  const chooseForPerson = useCallback(() => chooseProductPrinter({ account, dispatches, everyBranch }), [account, dispatches, everyBranch]);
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

  const fail = (id: number, message: string, outcome: "not-sent" | "unknown", printerSource: PrintTarget["source"] | null) => {
    if (outcome === "unknown") setDoubt(message);
    setNotice({ status: "failed", id, message, outcome, printerSource });
  };
  const execute = (id: number, attempt: PrintAttempt, key: string) => {
    if (sequence.current !== id || sessionRef.current !== key) return;
    setNotice({ status: "preparing", id });
    const execution: PrintExecution = {
      isSessionCurrent: () => sessionRef.current === key,
      onStage: (stage) => { if (sequence.current === id && sessionRef.current === key) setNotice({ status: stage, id }); },
    };
    void attempt.run(execution, chooseForPerson).then((result) => {
      if (sequence.current !== id || sessionRef.current !== key) return;
      if (result.status === "selection-required") {
        setNotice({ status: "selecting-printer", id });
        setPicker("notice");
      } else if (result.status === "completed") setNotice({ status: "succeeded", id });
      else fail(id, result.message, result.outcome, result.printerSource);
    }).catch(() => {
      if (sequence.current === id && sessionRef.current === key) fail(id, translations.t('printingError'), "unknown", null);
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
    if (notice.status === "idle" || notice.status === "succeeded" || !activeAttempt.current || sequence.current !== notice.id) return;
    if (doubt !== null) {
      setNotice({ status: "failed", id: notice.id, message: doubt, outcome: "unknown", printerSource: "phone" });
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

  return <PrintContext.Provider value={{ startAttempt, showPrinterPicker, dismissNotice, printer, paperFor, describe: printing.describe, chooseProductPrinter: chooseForPerson, phoneChooser }}><NoticeStoreContext.Provider value={notices}>
    {children}
    <PrintNoticeStack store={notices}>{sessionKey && notice.status !== "idle" ? <ThemedView type="backgroundElement" style={styles.notice} accessibilityLiveRegion="polite" testID="print-notice">
      <ThemedText type="smallBold">{notice.status === "succeeded" ? t('printSent') : notice.status === "failed" ? t('printFailed') : notice.status === "selecting-printer" ? t('choosePrinter') : t('preparingPrint')}</ThemedText>
      {notice.status === "failed" ? <ThemedText>{notice.message}</ThemedText> : notice.status === "succeeded" ? <ThemedText>{t('sdkConfirmed')}</ThemedText> : <ThemedText themeColor="textSecondary">{notice.status === "sending" ? t('sendingToPrinter') : t('pleaseWait')}</ThemedText>}
      {doubt !== null && notice.status === "failed" ? <ThemedText>{t('duplicatePrintWarning')}</ThemedText> : null}
      {confirmRetry ? <ThemedText>{t('confirmDuplicatePrint')}</ThemedText> : null}
      <View style={styles.row}>
        {notice.status === "failed" ? <Button onPress={retryLatest}>{confirmRetry ? t('confirmRetry') : t('retry')}</Button> : null}
        {notice.status === "selecting-printer" || (notice.status === "failed" && notice.printerSource === "phone") ? <Button variant="secondary" onPress={() => setPicker("notice")}>{t('choosePrinterAction')}</Button> : null}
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
