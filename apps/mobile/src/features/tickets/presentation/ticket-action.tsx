/** @jsxImportSource react */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Modal, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import { tickets } from "@mobile/features/tickets/composition";
import type { TicketError } from "@mobile/features/tickets/application/contracts";
import tokens from "../../../../../../docs/design-tokens.json";

/** The button, and the text of the last failure for the screen to place under it. The sheet travels with the button. */
export type TicketParts = Readonly<{ button: ReactNode; message: ReactNode }>;

type Props = Readonly<{
  orderId: string;
  /** Places the parts; without it they are stacked. */
  children?: (parts: TicketParts) => ReactNode;
}>;

const failureKeys = { NO_CONNECTION: "ticket.noConnection", INVOICING_UNAVAILABLE: "ticket.invoicingUnavailable", FAILED: "ticket.failed" } as const;
type Failure = Exclude<TicketError["code"], "CANCELLED">;

/** Prints or shares the ticket of an in-store sale. Another order starts over, cancelling what was being prepared. */
export function TicketAction(props: Props) {
  return <OrderTicketAction key={props.orderId} {...props} />;
}

function OrderTicketAction({ orderId, children }: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const running = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setOpen(false);
    setPreparing(false);
  }, []);
  // Leaving the screen, going to the background or unmounting: nothing may open over what comes after.
  // A screen that stays mounted also forgets its last failure when left.
  useFocusEffect(useCallback(() => () => { cancel(); setFailure(null); }, [cancel]));
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => { if (state === "background") cancel(); });
    return () => { listener.remove(); running.current?.abort(); };
  }, [cancel]);

  async function deliver(how: "print" | "share") {
    const controller = new AbortController();
    running.current?.abort();
    running.current = controller;
    setOpen(false);
    setFailure(null);
    setPreparing(true);
    const prepared = await tickets.prepare(orderId, i18n.language.startsWith("pt") ? "pt" : "es", controller.signal);
    if (controller.signal.aborted) return;
    // The phone's sheet covers the screen from here; its promise may end long after, so the button does not wait for it.
    setPreparing(false);
    const result = prepared.success ? await tickets[how](prepared.data) : prepared;
    if (!result.success && result.error.code !== "CANCELLED" && running.current === controller) setFailure(result.error.code);
  }

  const label = t(preparing ? "ticket.preparing" : "ticket.action");
  const button = <>
    <Button variant="outline" compact={!!children} icon={{ ios: "printer", android: "print" }} disabled={preparing} busy={preparing} onPress={() => setOpen(true)}>{label}</Button>
    {open ? <Modal visible transparent animationType="slide" onRequestClose={() => setOpen(false)}>
      <View style={styles.flex}>
        <Pressable style={styles.scrim} accessible={false} importantForAccessibility="no" accessibilityElementsHidden onPress={() => setOpen(false)} />
        <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <ThemedText type="subtitle" accessibilityRole="header">{t("ticket.action")}</ThemedText>
          <Button variant="outline" icon={{ ios: "printer", android: "print" }} onPress={() => void deliver("print")}>{t("ticket.print")}</Button>
          <Button variant="outline" icon={{ ios: "square.and.arrow.up", android: "share" }} onPress={() => void deliver("share")}>{t("ticket.share")}</Button>
          <Button variant="ghost" onPress={() => setOpen(false)}>{t("ticket.close")}</Button>
        </SafeAreaView>
      </View>
    </Modal> : null}
  </>;
  const message = failure ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t(failureKeys[failure])}</ThemedText> : null;
  return <>{children ? children({ button, message }) : <View style={styles.stack}>{button}{message}</View>}</>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  stack: { gap: tokens.spacing["2"] },
  sheet: { gap: tokens.spacing["2"], padding: tokens.spacing["4"], borderTopWidth: tokens.sizing.borderWidth, borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay },
});
