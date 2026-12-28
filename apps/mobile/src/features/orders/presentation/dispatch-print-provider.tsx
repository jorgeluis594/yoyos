/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { usePathname, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ok } from "@shared/functional";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { isAnotherSheetOpen } from "@mobile/components/ui/modal";
import { useToast } from "@mobile/components/ui/toast";
import { useSignedInAccount } from "@mobile/composition/branches";
import { PlaceOptions } from "@mobile/features/branches/ui-composition";
import { runDispatchBatch } from "@mobile/features/orders/application/dispatch-print-batch";
import {
  attention, batchEnded, chooseBranch, close, continueBatch, discard, dismiss, fitCount, pairing, printerChosen, progress, readingEnded, resolve, retry, startPrint, stop,
  type DispatchPrintSession, type Reading,
} from "@mobile/features/orders/application/dispatch-print-session";
import { prepareDispatchPrint, resumeDispatchPrint, startOnPrinter } from "@mobile/features/orders/application/prepare-dispatch-print";
import { dispatchPrinting } from "@mobile/features/orders/composition-dispatch-printing";
import { DispatchPrintCard } from "@mobile/features/orders/presentation/dispatch-print-card";
import { DispatchPrinterSetup, DispatchPrintSheet, type AskedOrder, type DispatchPrintActions } from "@mobile/features/orders/presentation/dispatch-print-sheet";
import { doneText, progressText, summaryLine } from "@mobile/features/orders/presentation/dispatch-print-text";
import { printing } from "@mobile/features/printing/composition";
import { PrintNoticeSlot, printerName, printerSummary, type PrinterChooserHandle } from "@mobile/features/printing/ui-composition";
import { useCan } from "@mobile/features/users/ui-composition";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

export type OpenDispatchPrint = Readonly<{
  /** The screen the print belongs to, when it is not the current one. */
  origin?: string;
  /** Runs once, when the first label is sent or left uncertain. */
  onFirstLabel?: () => void;
}>;
type Running = Extract<DispatchPrintSession, { kind: "running" }>;
/** What was asked for on the tap, kept until the session is idle again. */
type Job = {
  orders: readonly AskedOrder[];
  origin: string;
  /** Where the tap happened; counts as the origin until the navigation to it happens. */
  startedAt: string;
  arrived: boolean;
  onFirstLabel?: () => void;
};

const DispatchPrintContext = createContext<Readonly<{
  open: (selected: readonly AskedOrder[], options?: OpenDispatchPrint) => void; active: boolean; show: () => void;
}> | null>(null);

/** In-memory dispatch print state above Ventas; it is dropped when the company or user changes. */
export function DispatchPrintProvider({ children }: { children: ReactNode }) {
  const account = useSignedInAccount();
  return <DispatchPrintScope key={account ?? "signed-out"} account={account}>{children}</DispatchPrintScope>;
}

function DispatchPrintScope({ children, account }: { children: ReactNode; account: string | null }) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const theme = useTheme();
  const toast = useToast();
  const everyBranch = useCan("branches.manage");
  // Events read and write this reference in the same call as the tap, so a second tap finds the new state.
  const current = useRef<DispatchPrintSession>({ kind: "idle" });
  const [session, setSession] = useState<DispatchPrintSession>({ kind: "idle" });
  const [shown, setShown] = useState(false);
  const [changingBranch, setChangingBranch] = useState(false);
  const [orders, setOrders] = useState<readonly AskedOrder[]>([]);
  const [fromList, setFromList] = useState(false);
  const job = useRef<Job | null>(null);
  const path = useRef(pathname);
  const alive = useRef(true);
  const chooser = useRef<PrinterChooserHandle>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    path.current = pathname;
    if (job.current && job.current.origin === pathname) job.current.arrived = true;
  }, [pathname]);

  const access = { account: account ?? "", everyBranch };
  const onOrigin = ({ origin, startedAt, arrived }: Job) => path.current === origin || (!arrived && path.current === startedAt);

  /** Applies one event. Answers the new session, or null when the event was not accepted. */
  const apply = (event: (from: DispatchPrintSession) => DispatchPrintSession): DispatchPrintSession | null => {
    if (!alive.current) return null;
    const previous = current.current;
    const next = event(previous);
    if (next === previous) return null;
    current.current = next;
    setSession(next);
    const asked = job.current;
    const batch = next.kind === "idle" ? next.completed : "batch" in next ? next.batch : null;
    if (batch?.touched && asked?.onFirstLabel) {
      const { onFirstLabel } = asked;
      asked.onFirstLabel = undefined;
      onFirstLabel();
    }
    if (next.kind === "idle") {
      setShown(false);
      setChangingBranch(false);
      if (next.completed) toast({ tone: "success", message: doneText(t, next.completed) });
    }
    // Opens by itself once, when something starts to wait and nothing of the person would be covered.
    const waits = attention(next);
    if (waits && waits !== attention(previous) && asked && onOrigin(asked) && !isAnotherSheetOpen()) setShown(true);
    return next;
  };

  const send = (running: Running) => {
    const branchId = running.place.branch?.id ?? null;
    void runDispatchBatch({
      entries: running.batch.entries, target: { source: "store", branchId, selection: running.printer },
      reserve: dispatchPrinting.reserve, render: dispatchPrinting.render,
      execution: { isSessionCurrent: () => alive.current, onStage: () => undefined },
      shouldStop: () => !alive.current || (current.current.kind === "running" && current.current.stopping),
      onChange: (entries) => { apply((from) => progress(from, entries)); },
      onPairing: () => { apply(pairing); },
    }).then(({ end, entries }) => { apply((from) => batchEnded(from, end, entries)); });
  };

  /** Runs the reading of a session just entered; its answer is dropped if the session moved on. */
  const read = (entered: DispatchPrintSession | null, work: (asked: Reading) => Promise<DispatchPrintSession>) => {
    if (entered?.kind !== "reading") return;
    void work(entered)
      .catch((): DispatchPrintSession => ({ kind: "read-failed", place: entered.place, batch: entered.batch }))
      .then((result) => {
        const next = apply((from) => readingEnded(from, entered, result));
        if (next?.kind === "running") send(next);
      });
  };
  const prepare = ({ place, batch }: Reading) => batch
    ? resumeDispatchPrint(batch, place, access, dispatchPrinting)
    : prepareDispatchPrint((job.current?.orders ?? []).map(({ id }) => id), place, access, dispatchPrinting);

  const open = (selected: readonly AskedOrder[], options: OpenDispatchPrint = {}) => {
    if (!account || !selected.length || current.current.kind !== "idle") return;
    const origin = options.origin ?? pathname;
    job.current = { orders: selected, origin, startedAt: pathname, arrived: origin === pathname, onFirstLabel: options.onFirstLabel };
    setOrders(selected);
    setFromList(origin !== `/orders/${selected[0].id}`);
    setShown(false);
    read(apply(startPrint), prepare);
  };

  const closeSheet = () => {
    setShown(false);
    setChangingBranch(false);
    apply(close);
  };
  /** Android back and a tap outside: they return from the address screen and never close over a save in flight. */
  const back = () => {
    if (changingBranch) return setChangingBranch(false);
    if (current.current.kind === "setup" && chooser.current?.goBack()) return;
    closeSheet();
  };
  /** The dialog gives way to the next step; it is not left while a choice is being saved. */
  const leaveDialog = (go: () => void) => {
    if (chooser.current?.goBack()) return;
    go();
  };
  const actions: DispatchPrintActions = {
    close: closeSheet,
    retry: () => leaveDialog(() => { setShown(false); read(apply(retry), prepare); }),
    resume: () => read(apply(continueBatch), prepare),
    stop: () => { setShown(true); apply(stop); },
    discard: () => { apply(discard); },
    dismiss: () => { apply(dismiss); },
    resolve: (orderId, printed) => { apply((from) => resolve(from, orderId, printed)); },
    chooseBranch: (branchId) => {
      const from = current.current;
      const options = from.kind === "asking-branch" ? from.options : from.kind === "setup" ? from.place.options : [];
      const branch = options.find((option) => option.id === branchId);
      setChangingBranch(false);
      if (!branch || (from.kind === "setup" && from.place.branch?.id === branchId)) return;
      void dispatchPrinting.rememberBranch(access.account, branchId).catch(() => undefined);
      setShown(false);
      read(apply((now) => chooseBranch(now, { branch, options })), prepare);
    },
    printerChosen: (printer) => {
      setShown(false);
      read(apply(printerChosen), async ({ place, batch }) => place && batch
        ? startOnPrinter(batch, place, ok({ branch: place.branch, printer }), access, dispatchPrinting)
        : { kind: "read-failed", place, batch });
    },
    openOrder: (orderId) => {
      setShown(false);
      apply(dismiss);
      router.push(`/orders/${orderId}`);
    },
  };
  const show = () => setShown(true);
  const visible = shown && session.kind !== "idle";

  const card = () => {
    if (visible || session.kind === "idle") return null;
    const view = { label: t("dispatchViewShort"), onPress: show };
    const stopAction = { label: t("dispatchStop"), onPress: actions.stop };
    if (session.kind === "reading") {
      const several = session.batch && fitCount(session.batch) > 1;
      return <DispatchPrintCard text={t("dispatchPreparing")} detail={session.batch ? progressText(t, session.batch, null) : null}
        view={several ? view : undefined} stop={several ? stopAction : undefined} />;
    }
    if (session.kind === "running") {
      const description = printing.describe(session.printer);
      const several = fitCount(session.batch) > 1;
      const branch = session.place.branch?.name;
      const text = session.stopping ? t("dispatchStopping") : session.pairing && description
        ? t("dispatchPairing", { printer: printerName(description, "chosen") }) : progressText(t, session.batch, description);
      return <DispatchPrintCard text={text} detail={[branch, description && printerSummary(description)].filter(Boolean).join(" · ")}
        view={several ? view : undefined} stop={several && !session.stopping ? stopAction : undefined} />;
    }
    const stoppedText = () => {
      if (session.kind !== "stopped") return "";
      const description = session.printer ? printing.describe(session.printer) : null;
      return `${t("dispatchStopped")} ${progressText(t, session.batch, description)}.`;
    };
    const text = session.kind === "summary" ? summaryLine(t, session.batch) : attention(session) ? t("dispatchAttention") : stoppedText();
    return <DispatchPrintCard text={text} view={view} />;
  };
  const placed = card();

  const content = () => {
    if (session.kind === "idle") return null;
    if (session.kind !== "setup") return <DispatchPrintSheet session={session} asked={orders} fromList={fromList} actions={actions} />;
    if (changingBranch) return <ScrollView contentContainerStyle={styles.places}>
      <ThemedText type="subtitle" accessibilityRole="header">{t("saleBranch.choose")}</ThemedText>
      <PlaceOptions options={session.place.options} value={session.place.branch?.id ?? null} onPress={actions.chooseBranch} />
      <Button variant="ghost" onPress={() => setChangingBranch(false)}>{t("cancel")}</Button>
    </ScrollView>;
    return <DispatchPrinterSetup session={session} actions={actions} chooser={chooser}
      onChangeBranch={() => leaveDialog(() => setChangingBranch(true))} />;
  };

  return <DispatchPrintContext.Provider value={{ open, active: session.kind !== "idle", show }}>
    {children}
    {placed ? <PrintNoticeSlot>{placed}</PrintNoticeSlot> : null}
    {/* One modal for the sheet and the dialog: iOS does not reliably present a modal over another. */}
    <Modal visible={visible} transparent animationType="slide" onRequestClose={back}>
      <KeyboardAvoidingView style={styles.scrim} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("close")} style={styles.dismiss} onPress={back} />
        <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          {content()}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  </DispatchPrintContext.Provider>;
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
  places: { gap: tokens.spacing["3"], padding: tokens.spacing["4"] },
});
