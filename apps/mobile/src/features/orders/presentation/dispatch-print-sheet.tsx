/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import type { ReactNode, Ref } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ListRow } from "@mobile/components/ui/list-row";
import { PlaceOptions } from "@mobile/features/branches/ui-composition";
import { attention, hasToSend, hasUnknown, type DispatchPrintBatch, type DispatchPrintSession } from "@mobile/features/orders/application/dispatch-print-session";
import { doneText, missingOrders, missingTexts, noneSurelySent, progressText } from "@mobile/features/orders/presentation/dispatch-print-text";
import { printing, type PrinterDescription, type PrinterSelection } from "@mobile/features/printing/composition";
import { discoveryProblemText, printerName, printerSummary, printFailureText, StorePrinterPicker, type PrinterChooserHandle, type PrinterFailureText } from "@mobile/features/printing/ui-composition";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

export type AskedOrder = Readonly<{ id: string; number: number }>;
type Session = Exclude<DispatchPrintSession, { kind: "idle" }>;
type Setup = Extract<Session, { kind: "setup" }>;
export type DispatchPrintActions = Readonly<{
  close: () => void;
  retry: () => void;
  resume: () => void;
  stop: () => void;
  discard: () => void;
  dismiss: () => void;
  resolve: (orderId: string, printed: boolean) => void;
  chooseBranch: (branchId: string) => void;
  printerChosen: (printer: PrinterSelection) => void;
  openOrder: (orderId: string) => void;
}>;

/** Content of the batch sheet. The setup dialog is `DispatchPrinterSetup`, which takes its place. */
export function DispatchPrintSheet({ session, asked, fromList, actions }: Readonly<{
  session: Exclude<Session, Setup>; asked: readonly AskedOrder[]; fromList: boolean; actions: DispatchPrintActions;
}>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const number = (orderId: string) => `#${asked.find((order) => order.id === orderId)?.number ?? ""}`;
  const description = "printer" in session && session.printer ? printing.describe(session.printer) : null;
  const discardButton = <Button variant="ghost" onPress={actions.discard}>{t("dispatchDiscard")}</Button>;

  /** The uncertain rows come first so their buttons are in view; labels are still sent in the order of the batch. */
  const labels = (batch: DispatchPrintBatch) => <BoundedList>
    {[...batch.entries].sort((a, b) => Number(b.state.status === "unknown") - Number(a.state.status === "unknown")).map((entry, index) => <View key={entry.orderId} style={[styles.row, index ? [styles.separator, { borderColor: theme.border }] : null]}>
      <View>
        <ThemedText type="smallBold">{number(entry.orderId)} · {entry.label.recipient.name}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {entry.state.status === "does-not-fit" ? t("dispatchExcluded_LABEL_CONTENT_OVERFLOW") : t(`dispatchState_${entry.state.status}`)}
        </ThemedText>
        {entry.state.status === "not-sent" || entry.state.status === "unknown" ? <FailureText error={entry.state.error} description={description} /> : null}
      </View>
      {entry.state.status === "unknown" && session.kind === "stopped" ? <View style={styles.actions}>
        <Button variant="secondary" onPress={() => actions.resolve(entry.orderId, true)}>{t("dispatchMarkPrinted")}</Button>
        <Button variant="secondary" onPress={() => actions.resolve(entry.orderId, false)}>{t("dispatchResend")}</Button>
      </View> : null}
    </View>)}
  </BoundedList>;

  const summary = (batch: DispatchPrintBatch) => {
    const missing = missingOrders(t, batch, asked);
    const single = asked.length === 1 ? missing[0] : undefined;
    if (single) return <>
      {/* An uncertain label may have come out: saying it was not printed invites a duplicate. */}
      {hasUnknown(batch) ? missingTexts(t, batch).map((text) => <ThemedText key={text} type="smallBold">{text}</ThemedText>) : <>
        <ThemedText type="smallBold">{t("dispatchNotPrintedOrder", { number: single.number })}</ThemedText>
        <ThemedText>{single.reason}</ThemedText>
      </>}
      {fromList ? <Button variant="secondary" onPress={() => actions.openOrder(single.id)}>{t("dispatchOpenOrder")}</Button> : null}
    </>;
    return <>
      {noneSurelySent(batch) ? null : <ThemedText type="smallBold">{doneText(t, batch)}</ThemedText>}
      {missingTexts(t, batch).map((text) => <ThemedText key={text}>{text}</ThemedText>)}
      {missing.length ? <BoundedList>
        {missing.map((order, index) => <View key={order.id} style={index ? [styles.separator, { borderColor: theme.border }] : null}>
          <ListRow title={`#${order.number}`} description={order.reason} onPress={() => actions.openOrder(order.id)} />
        </View>)}
      </BoundedList> : null}
    </>;
  };

  const body = () => {
    switch (session.kind) {
      case "reading": return <>
        <ThemedText themeColor="textSecondary" accessibilityLiveRegion="polite">{t("dispatchPreparing")}</ThemedText>
        {session.batch ? <>
          <ThemedText type="smallBold">{progressText(t, session.batch, description)}</ThemedText>
          {labels(session.batch)}
        </> : null}
      </>;
      case "asking-branch": return <>
        <ThemedText type="smallBold">{t("saleBranch.choose")}</ThemedText>
        <PlaceOptions options={session.options} value={null} onPress={actions.chooseBranch} />
      </>;
      case "no-branch": return <>
        <ThemedText accessibilityRole="alert">{t("saleBranch.none")}</ThemedText>
        <ThemedText themeColor="textSecondary">{t("saleBranch.noneHint")}</ThemedText>
      </>;
      case "read-failed": return <>
        <ThemedText accessibilityRole="alert">{[t("dispatchReadFailed"), session.batch?.touched ? null : t("dispatchNothingPrinted")].filter(Boolean).join(" ")}</ThemedText>
        <Button onPress={actions.retry}>{t("retry")}</Button>
      </>;
      case "running": return <>
        <ThemedText type="smallBold" accessibilityLiveRegion="polite">
          {session.stopping ? t("dispatchStopping") : session.pairing && description
            ? t("dispatchPairing", { printer: printerName(description, "chosen") }) : progressText(t, session.batch, description)}
        </ThemedText>
        {labels(session.batch)}
      </>;
      case "stopped": return <>
        <ThemedText type="smallBold" accessibilityLiveRegion="polite">{t(attention(session) ? "dispatchFailed" : "dispatchStopped")}</ThemedText>
        <ThemedText>{progressText(t, session.batch, description)}</ThemedText>
        {session.cause.kind === "failure" && session.cause.error.code === "PRINTER_BUSY" ? <ThemedText accessibilityRole="alert">{t("dispatchBusy")}</ThemedText> : null}
        {hasUnknown(session.batch) ? <ThemedText accessibilityRole="alert">{t("dispatchUnknownHint")}</ThemedText> : null}
        {labels(session.batch)}
      </>;
      case "summary": return summary(session.batch);
    }
  };

  const footer = () => {
    switch (session.kind) {
      case "reading": return session.batch ? <Button variant="secondary" onPress={actions.stop}>{t("dispatchStop")}</Button> : null;
      case "running": return <Button variant="secondary" disabled={session.stopping} onPress={actions.stop}>{t("dispatchStop")}</Button>;
      case "asking-branch": case "no-branch": case "read-failed": return session.batch ? discardButton : null;
      case "stopped": return <View style={styles.actions}>
        {discardButton}
        {hasToSend(session.batch) || hasUnknown(session.batch)
          ? <Button disabled={hasUnknown(session.batch)} onPress={actions.resume}>{t("dispatchContinue")}</Button> : null}
      </View>;
      case "summary": return <Button onPress={actions.dismiss}>{t("close")}</Button>;
    }
  };
  const buttons = footer();

  return <>
    <View style={styles.header}>
      <ThemedText type="subtitle" accessibilityRole="header" style={styles.grow}>{t("dispatchTitle")}</ThemedText>
      <Pressable accessibilityRole="button" accessibilityLabel={t("close")} onPress={actions.close} testID="dispatch-sheet-close"
        style={({ pressed }) => [styles.iconAction, { backgroundColor: pressed ? theme.accent : "transparent" }]}>
        <SymbolView name={{ ios: "xmark", android: "close" }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
      </Pressable>
    </View>
    <ScrollView contentContainerStyle={styles.body}>{body()}</ScrollView>
    {buttons ? <View style={styles.footer}>{buttons}</View> : null}
  </>;
}

/** Why the store's printer is not detected, in the text of each case. */
function reasonText(t: ReturnType<typeof useTranslation>["t"], { reason, place, error }: Setup, printer: PrinterDescription | null): PrinterFailureText {
  const plain = (text: string) => ({ text, offersSettings: false });
  const name = printer ? printerName(printer, "chosen") : "";
  switch (reason) {
    case "no-printer": return plain(place.branch ? t("dispatchNoPrinterBranch", { branch: place.branch.name }) : t("dispatchNoPrinterStore"));
    case "not-on-this-phone": return plain(t(printer?.connection.kind === "bluetooth" ? "dispatchUnusableBluetooth" : "dispatchUnusable", { printer: name }));
    case "bluetooth-off": return discoveryProblemText({ code: "BLUETOOTH_OFF" });
    case "permission": return discoveryProblemText({ code: error?.code === "PERMISSION_DENIED" ? "PERMISSION_DENIED" : "BLUETOOTH_PERMISSION_DENIED" });
    // The text about pairing also asks to check that the printer is on and near.
    case "pairing": return plain(t("printerBluetoothFailed"));
    case "not-responding": {
      const text = t("dispatchNotResponding", { printer: printer ? printerSummary(printer) : "" });
      // An iPhone without the local network permission looks like a printer that does not answer.
      return Platform.OS === "ios" && printer?.connection.kind === "network"
        ? { text: `${text} ${t("printerCheckLocalNetwork")}`, offersSettings: true } : plain(text);
    }
  }
}

/** The setup dialog: why the store's printer was not detected, and the chooser that saves another one. */
export function DispatchPrinterSetup({ session, actions, onChangeBranch, chooser }: Readonly<{
  session: Setup; actions: DispatchPrintActions; onChangeBranch: () => void; chooser: Ref<PrinterChooserHandle>;
}>) {
  const { t } = useTranslation();
  const { branch, options } = session.place;
  const description = session.printer ? printing.describe(session.printer) : null;
  const reason = reasonText(t, session, description);
  const retries = session.reason !== "no-printer" && session.reason !== "not-on-this-phone";

  return <StorePrinterPicker key={branch?.id ?? "store"} ref={chooser} embedded
    branch={{ branchId: branch?.id ?? null, name: branch?.name ?? null }} current={session.printer}
    onSaved={() => undefined} onClose={(chosen) => (chosen ? actions.printerChosen(chosen) : actions.close())}
    said={session.reason === "permission" ? reason.text : null}
    notice={(savePending) => <View style={styles.notice}>
      {branch ? <View style={styles.line}>
        <ThemedText type="smallBold">{t("saleBranch.current", { branch: branch.name })}</ThemedText>
        {options.some((option) => option.id !== branch.id) ? <Button variant="link" onPress={onChangeBranch}>{t("saleBranch.change")}</Button> : null}
      </View> : null}
      <ThemedText accessibilityRole="alert">{reason.text}</ThemedText>
      {reason.offersSettings ? <Button variant="secondary" onPress={() => void Linking.openSettings()}>{t("dispatchOpenSettings")}</Button> : null}
      {/* While a chosen printer waits to be saved, the only Reintentar is the one that saves it. */}
      {retries && !savePending ? <Button onPress={actions.retry}>{t("retry")}</Button> : null}
    </View>} />;
}

function FailureText({ error, description }: Readonly<{
  error: Readonly<{ code: string; outcome: "not-sent" | "unknown" }>; description: PrinterDescription | null;
}>) {
  const { t } = useTranslation();
  const known = printFailureText(error, { connection: description?.connection.kind ?? null, platform: Platform.OS });
  return <>
    <ThemedText type="small">{known?.text ?? t("printingError")}</ThemedText>
    {known?.offersSettings ? <Button variant="ghost" onPress={() => void Linking.openSettings()}>{t("dispatchOpenSettings")}</Button> : null}
  </>;
}

/** Bordered list capped at about three and a half rows so a partly visible row signals that it scrolls. */
function BoundedList({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.list, { borderColor: theme.border }]}>
    <ScrollView nestedScrollEnabled style={styles.listScroll}>{children}</ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  header: { minHeight: tokens.layout.appHeaderMinHeight, flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingLeft: tokens.spacing["4"], paddingRight: tokens.spacing["1"] },
  iconAction: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, borderRadius: tokens.sizing.touchTargetMinSize / 2, alignItems: "center", justifyContent: "center" },
  body: { gap: tokens.spacing["4"], paddingHorizontal: tokens.spacing["4"], paddingBottom: tokens.spacing["4"] },
  footer: { paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["2"], paddingBottom: tokens.spacing["4"] },
  list: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, overflow: "hidden" },
  listScroll: { maxHeight: tokens.sizing.listRowMobileMinHeight * 1.2 * 3.5 },
  separator: { borderTopWidth: tokens.sizing.borderWidth },
  row: { gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"] },
  grow: { flex: 1, minWidth: 0 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
  notice: { gap: tokens.spacing["2"] },
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: tokens.spacing["2"] },
});
