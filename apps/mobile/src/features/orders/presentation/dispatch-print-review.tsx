/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Button } from "@mobile/components/ui/button";
import { ListRow } from "@mobile/components/ui/list-row";
import { ThemedText } from "@mobile/components/themed-text";
import { orders } from "@mobile/features/orders/composition";
import { dispatchPrinting } from "@mobile/features/orders/composition-dispatch-printing";
import { applyDispatchFit, prepareDispatchLabels } from "@mobile/features/orders/application/order-printing";
import { resolveUnknown, runDispatchBatch, type DispatchBatchEnd, type DispatchPrintEntry } from "@mobile/features/orders/application/dispatch-print-batch";
import type { DispatchLabel, DispatchLabelExclusion, DispatchLabelPreparation } from "@shared/dispatch-label/types";
import type { LabelPaper } from "@mobile/features/printing/composition";
import { usePrint } from "@mobile/features/printing/presentation/print-provider";
import { PrinterChooser, printerSummary, printFailureText, type PrinterChooserHandle } from "@mobile/features/printing/ui-composition";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

type Reference = Readonly<{ id: string; number: number }>;
type Preparation = DispatchLabelPreparation<Readonly<{ message: string }>>;
type Phase =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "preparing" }>
  | Readonly<{ kind: "sender-error"; selected: readonly Reference[] }>
  | Readonly<{ kind: "review"; results: readonly Preparation[] }>
  | Readonly<{ kind: "batch"; entries: readonly DispatchPrintEntry[]; running: boolean; end: DispatchBatchEnd | null; printerChanged?: boolean }>;
type Fit = Readonly<{ paper: LabelPaper; fits: (label: DispatchLabel) => boolean }>;

const DispatchPrintContext = createContext<Readonly<{ open: (selected: readonly Reference[]) => void; active: boolean; show: () => void }> | null>(null);

/** In-memory dispatch print state above Ventas; it is dropped when the company or user changes. */
export function DispatchPrintProvider({ children }: { children: ReactNode }) {
  const { state } = useAccess();
  const key = state.status === "ready" ? `${state.user.id}:${state.company.id}` : "signed-out";
  return <DispatchPrintSession key={key} ready={state.status === "ready"}>{children}</DispatchPrintSession>;
}

function DispatchPrintSession({ children, ready }: { children: ReactNode; ready: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const { printer, paperFor, phoneChooser } = usePrint();
  const printerName = printer ? printerSummary(printer) : null;
  const paper = paperFor("dispatch");
  const paperNotice = paper ? t(paper.format.widthMm === 100 ? 'dispatchSizeNotice' : 'dispatchRollNotice') : null;
  // The chooser takes the place of the sheet's content: iOS does not reliably present a modal over another.
  const [choosing, setChoosing] = useState(false);
  const chooser = useRef<PrinterChooserHandle>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [hidden, setHidden] = useState(false);
  const alive = useRef(true);
  const stopRequested = useRef(false);
  const [numbers, setNumbers] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const open = (selected: readonly Reference[]) => {
    if (!ready || !selected.length || phase.kind === "batch") return;
    setHidden(false);
    setChoosing(false);
    setNumbers(new Map(selected.map(({ id, number }) => [id, number])));
    setPhase({ kind: "preparing" });
    void (async () => {
      // The sender is read on every open so a change made on the web shows up in the next review.
      const sender = await dispatchPrinting.readSender();
      if (!sender.success) { if (alive.current) setPhase({ kind: "sender-error", selected }); return; }
      const results = await prepareDispatchLabels(selected.map(({ id }) => id), {
        sender: sender.data, readOrder: async (id) => { const read = await orders.get(id); return read.success ? read : { success: false, error: { message: read.error.message } }; },
      });
      if (alive.current) setPhase({ kind: "review", results });
    })().catch(() => { if (alive.current) setPhase({ kind: "idle" }); });
  };

  // One measure per paper; a change of printer checks the same prepared orders again, without reading them.
  const reviewing = phase.kind === "review";
  useEffect(() => {
    if (!reviewing || !paper) return;
    let current = true;
    void dispatchPrinting.createFit(paper)
      .then((fits) => { if (current) setFit({ paper, fits }); })
      .catch(() => { if (current) setPhase({ kind: "idle" }); });
    return () => { current = false; };
  }, [reviewing, paper]);

  const run = (entries: readonly DispatchPrintEntry[]) => {
    stopRequested.current = false;
    setPhase({ kind: "batch", entries, running: true, end: null });
    void dispatchPrinting.phonePrinter().then((saved) => runDispatchBatch({
      entries, target: saved.success && saved.data ? { source: "phone", selection: saved.data } : null,
      reserve: dispatchPrinting.reserve, render: dispatchPrinting.render,
      execution: { isSessionCurrent: () => alive.current, onStage: () => undefined },
      shouldStop: () => stopRequested.current || !alive.current,
      onChange: (changed) => { if (alive.current) setPhase({ kind: "batch", entries: changed, running: true, end: null }); },
    })).then((result) => { if (alive.current) setPhase({ kind: "batch", entries: result.entries, running: false, end: result.end }); });
  };

  const name = (orderId: string) => `#${numbers.get(orderId) ?? ""}`;
  const reason = (exclusion: DispatchLabelExclusion) => exclusion.code === "MISSING_DATA"
    ? t('dispatchMissingData', { fields: exclusion.fields.map((field) => t(`dispatchField_${field}`)).join(", ") }) : t(`dispatchExcluded_${exclusion.code}`);
  // A batch keeps its progress while hidden; only an explicit discard drops it.
  const close = () => (phase.kind === "batch" ? setHidden(true) : setPhase({ kind: "idle" }));
  const dismiss = () => (choosing ? setChoosing(false) : close());
  const chosen = (selection: unknown) => {
    setChoosing(false);
    if (selection) setPhase((current) => (current.kind === "batch" ? { ...current, printerChanged: true } : current));
  };

  // Without a printer there is no paper to check against; with one, the list waits for its measure.
  const results = phase.kind === "review" ? phase.results : null;
  const fits = paper && fit?.paper === paper ? fit.fits : null;
  const measuring = paper !== null && fits === null;
  const review = useMemo(() => (results && !measuring ? applyDispatchFit(results, fits) : null), [results, measuring, fits]);
  const readyEntries = () => review?.ready.map(({ orderId, label }): DispatchPrintEntry => ({ orderId, label, state: { status: "pending" } })) ?? [];
  const resolve = (orderId: string, printed: boolean) => setPhase((current) => (current.kind === "batch"
    ? { ...current, ...resolveUnknown(current.entries, orderId, printed, current.end) } : current));

  const failureText = (error: Readonly<{ code: string; message: string; outcome: "not-sent" | "unknown" }>) => {
    const known = printFailureText(error, { connection: printer?.connection.kind ?? null, platform: Platform.OS });
    return <>
      <ThemedText type="small">{known?.text ?? error.message}</ThemedText>
      {known?.offersSettings ? <Button variant="ghost" onPress={() => void Linking.openSettings()}>{t('dispatchOpenSettings')}</Button> : null}
    </>;
  };

  const body = () => {
    if (phase.kind === "preparing" || (phase.kind === "review" && !review)) return <ThemedText themeColor="textSecondary">{t('dispatchPreparing')}</ThemedText>;
    if (phase.kind === "sender-error") return <>
      <ThemedText accessibilityRole="alert">{t('dispatchSenderError')}</ThemedText>
      <Button variant="secondary" onPress={() => open(phase.selected)}>{t('dispatchSenderRetry')}</Button>
    </>;
    if (review) return <>
      <View style={[styles.notice, review.excluded.length ? { backgroundColor: theme.warningSurface } : { backgroundColor: theme.successSurface }]}>
        <ThemedText type="smallBold" accessibilityRole="summary" style={{ color: review.excluded.length ? theme.warning : theme.success }}>
          {t('dispatchReviewSummary', { ready: review.ready.length, blocked: review.excluded.length })}
        </ThemedText>
      </View>
      {review.excluded.length ? <BoundedList>
        {review.excluded.map((r, index) => <View key={r.orderId} style={index ? [styles.separator, { borderColor: theme.border }] : null}>
          <ListRow title={name(r.orderId)} description={r.status === "read-error" ? t('dispatchReadError') : reason(r.exclusion)}
            onPress={() => { close(); router.push(`/orders/${r.orderId}`); }} />
        </View>)}
      </BoundedList> : null}
      {review.excluded.length ? <ThemedText type="small" themeColor="textSecondary">{t('dispatchReprepareHint')}</ThemedText> : null}
      <View style={[styles.printer, { borderColor: theme.border }]}>
        <View style={styles.grow}>
          <ThemedText type="small" themeColor="textSecondary">{t('printer')}</ThemedText>
          <ThemedText type="smallBold">{printerName ?? t('noPrinterSelected')}</ThemedText>
        </View>
        <Button variant="secondary" onPress={() => setChoosing(true)}>{printerName ? t('changePrinter') : t('choosePrinterAction')}</Button>
      </View>
      {paperNotice ? <ThemedText type="small" themeColor="textSecondary">{paperNotice}</ThemedText> : null}
    </>;
    if (phase.kind === "batch") {
      const unresolved = phase.entries.some((e) => e.state.status === "unknown");
      const counts = { done: confirmedCount(phase.entries), count: phase.entries.length };
      // Only the Brother confirms a print: one label merely delivered keeps the whole batch from claiming it.
      const sent = printer?.completion === "sent" || phase.entries.some((e) => e.state.status === "confirmed" && e.state.receipt.confirmation === "delivered");
      const check = sent || phase.entries.some((e) => e.state.status === "confirmed-by-user");
      return <>
        <ThemedText type="smallBold" accessibilityLiveRegion="polite">{t(sent ? 'dispatchProgressSent' : 'dispatchProgress', counts)}</ThemedText>
        {phase.end === "busy" ? <ThemedText accessibilityRole="alert">{t('dispatchBusy')}</ThemedText> : null}
        {phase.end === "selection-required" && !printer ? <ThemedText accessibilityRole="alert">{t('dispatchSelectPrinter')}</ThemedText> : null}
        {phase.end === "failed" ? <ThemedText accessibilityRole="alert">{t('dispatchFailed')}</ThemedText> : null}
        {phase.end === "stopped" ? <ThemedText>{t('dispatchStopped')}</ThemedText> : null}
        {phase.end === "completed" ? <ThemedText>{check ? t('dispatchCompletedCheck', counts) : t('dispatchCompleted')}</ThemedText> : null}
        {unresolved ? <ThemedText accessibilityRole="alert">{t('dispatchUnknownHint')}</ThemedText> : null}
        {phase.printerChanged && printerName ? <View style={[styles.notice, { backgroundColor: theme.warningSurface }]} accessibilityLiveRegion="polite">
          <ThemedText type="smallBold">{printerName}</ThemedText>
          {paperNotice ? <ThemedText type="small">{paperNotice}</ThemedText> : null}
        </View> : null}
        <BoundedList>
          {phase.entries.map((entry, index) => <View key={entry.orderId} style={[styles.row, index ? [styles.separator, { borderColor: theme.border }] : null]}>
            <View>
              <ThemedText type="smallBold">{name(entry.orderId)} · {entry.label.recipient.name}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">{t(`dispatchState_${entry.state.status}`)}</ThemedText>
              {entry.state.status === "not-sent" || entry.state.status === "unknown" ? failureText(entry.state.error) : null}
            </View>
            {entry.state.status === "unknown" && !phase.running ? <View style={styles.actions}>
              <Button variant="secondary" onPress={() => resolve(entry.orderId, true)}>{t('dispatchMarkPrinted')}</Button>
              <Button variant="secondary" onPress={() => resolve(entry.orderId, false)}>{t('dispatchResend')}</Button>
            </View> : null}
          </View>)}
        </BoundedList>
      </>;
    }
    return null;
  };

  const footer = () => {
    // Without a printer the button opens the chooser and sends nothing.
    if (review?.ready.length) return <Button onPress={() => (printer ? run(readyEntries()) : setChoosing(true))}>{t('dispatchPrint', { count: review.ready.length })}</Button>;
    if (phase.kind !== "batch") return null;
    if (phase.running) return <Button variant="secondary" onPress={() => { stopRequested.current = true; }}>{t('dispatchStop')}</Button>;
    const unresolved = phase.entries.some((e) => e.state.status === "unknown");
    return <View style={styles.actions}>
      <Button variant="ghost" onPress={() => setPhase({ kind: "idle" })}>{t('dispatchDiscard')}</Button>
      {phase.end === "failed" || phase.end === "selection-required" ? <Button variant="secondary" onPress={() => setChoosing(true)}>{t('choosePrinterAction')}</Button> : null}
      {phase.end !== "completed" && confirmedCount(phase.entries) < phase.entries.length ? <Button disabled={unresolved} onPress={() => run(phase.entries)}>{t('dispatchContinue')}</Button> : null}
    </View>;
  };

  return <DispatchPrintContext.Provider value={{ open, active: phase.kind === "batch", show: () => setHidden(false) }}>
    {children}
    <Modal visible={phase.kind !== "idle" && !hidden} transparent animationType="slide"
      onRequestClose={() => { if (!chooser.current?.goBack()) dismiss(); }}>
      <KeyboardAvoidingView style={styles.scrim} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('close')} style={styles.dismiss} onPress={dismiss} />
        <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          {choosing ? <PrinterChooser ref={chooser} embedded purpose="dispatch" allowsAddress {...phoneChooser} onClose={chosen} /> : <>
            <View style={styles.header}>
              <ThemedText type="subtitle" accessibilityRole="header" style={styles.grow}>{t('dispatchTitle')}</ThemedText>
              <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={close}
                style={({ pressed }) => [styles.iconAction, { backgroundColor: pressed ? theme.accent : "transparent" }]}>
                <SymbolView name={{ ios: "xmark", android: "close" }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.body}>{body()}</ScrollView>
            {review?.ready.length || phase.kind === "batch" ? <View style={styles.footer}>{footer()}</View> : null}
          </>}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  </DispatchPrintContext.Provider>;
}

const confirmedCount = (entries: readonly DispatchPrintEntry[]) =>
  entries.filter((e) => e.state.status === "confirmed" || e.state.status === "confirmed-by-user").length;

/** Bordered list capped at about three and a half rows so a partly visible row signals that it scrolls. */
function BoundedList({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.list, { borderColor: theme.border }]}>
    <ScrollView nestedScrollEnabled style={styles.listScroll}>{children}</ScrollView>
  </View>;
}

export function useDispatchPrint() {
  const value = useContext(DispatchPrintContext);
  if (!value) throw new Error("DispatchPrintProvider is required");
  return value;
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0, 0, 0, 0.5)" },
  dismiss: { flex: 1 },
  sheet: { maxHeight: "85%", borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay, borderWidth: tokens.sizing.borderWidth, borderBottomWidth: 0 },
  header: { minHeight: tokens.layout.appHeaderMinHeight, flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingLeft: tokens.spacing["4"], paddingRight: tokens.spacing["1"] },
  iconAction: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, borderRadius: tokens.sizing.touchTargetMinSize / 2, alignItems: "center", justifyContent: "center" },
  body: { gap: tokens.spacing["4"], paddingHorizontal: tokens.spacing["4"], paddingBottom: tokens.spacing["4"] },
  footer: { paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["2"], paddingBottom: tokens.spacing["4"] },
  notice: { borderRadius: tokens.radius.control, padding: tokens.spacing["3"] },
  list: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, overflow: "hidden" },
  listScroll: { maxHeight: tokens.sizing.listRowMobileMinHeight * 1.2 * 3.5 },
  separator: { borderTopWidth: tokens.sizing.borderWidth },
  row: { gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"] },
  printer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: tokens.spacing["3"], borderTopWidth: tokens.sizing.borderWidth, paddingTop: tokens.spacing["4"] },
  grow: { flex: 1, minWidth: 0 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
});
