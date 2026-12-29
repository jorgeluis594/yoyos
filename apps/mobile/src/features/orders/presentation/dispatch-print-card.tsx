import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { attention, fitCount, type DispatchPrintSession } from "@mobile/features/orders/application/dispatch-print-session";
import { progressText, summaryLine } from "@mobile/features/orders/presentation/dispatch-print-text";
import { printing } from "@mobile/features/printing/composition";
import { printerName, printerSummary } from "@mobile/features/printing/ui-composition";
import tokens from "../../../../../../docs/design-tokens.json";

/**
 * The notice of a print over the current screen. It is drawn in the stack of printing notices, outside the providers
 * of whoever places it. The card is not a button; its buttons are.
 */
export function DispatchPrintCard({ session, closedByPerson, onView, onStop }: Readonly<{
  session: Exclude<DispatchPrintSession, { kind: "idle" }>;
  /** The person already saw this state and closed its sheet. */
  closedByPerson: boolean;
  onView: () => void; onStop: () => void;
}>) {
  const { t } = useTranslation();
  const description = "printer" in session && session.printer ? printing.describe(session.printer) : null;
  const batch = session.kind === "asking-branch" ? null : session.batch;
  const busy = session.kind === "reading" || session.kind === "running";
  const several = busy && batch !== null && fitCount(batch) > 1;

  const text = () => {
    switch (session.kind) {
      case "reading": return t("dispatchPreparing");
      case "running":
        if (session.stopping) return t("dispatchStopping");
        return session.pairing && description ? t("dispatchPairing", { printer: printerName(description, "chosen") }) : progressText(t, session.batch, description);
      case "summary": return summaryLine(t, session.batch);
      // An uncertain label keeps asking for the seller; another stop the seller closed is only a stopped batch.
      case "stopped": return attention(session) === "decision" || (attention(session) && !closedByPerson)
        ? t("dispatchAttention") : `${t("dispatchStopped")} ${progressText(t, session.batch, description)}.`;
      default: return t("dispatchAttention");
    }
  };
  const detail = () => {
    if (session.kind === "reading") return session.batch ? progressText(t, session.batch, null) : null;
    if (session.kind !== "running") return null;
    return [session.place.branch?.name, description && printerSummary(description)].filter(Boolean).join(" · ");
  };
  const line = detail();
  const view = !busy || several;
  const stop = several && !(session.kind === "running" && session.stopping);

  return <ThemedView type="backgroundElement" style={styles.card} testID="dispatch-print-card">
    <View accessibilityLiveRegion="polite">
      <ThemedText type="smallBold">{text()}</ThemedText>
      {line ? <ThemedText type="small" themeColor="textSecondary">{line}</ThemedText> : null}
    </View>
    {view || stop ? <View style={styles.actions}>
      {view ? <Button variant="secondary" onPress={onView}>{t("dispatchViewShort")}</Button> : null}
      {stop ? <Button variant="ghost" onPress={onStop}>{t("dispatchStop")}</Button> : null}
    </View> : null}
  </ThemedView>;
}

const styles = StyleSheet.create({
  card: { borderRadius: tokens.radius.card, padding: tokens.spacing["4"], gap: tokens.spacing["2"], elevation: 8, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 10 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
});
