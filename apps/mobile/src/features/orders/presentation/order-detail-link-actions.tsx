import { Fragment } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import type { LinkButton } from "@mobile/features/orders/presentation/order-detail-bar";
import type { TicketParts } from "@mobile/features/tickets/ui-composition";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

export type CheckoutLinkState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; url: string; sendUrl: string | null }>
  | Readonly<{ kind: "subdomain_required" }>
  | Readonly<{ kind: "error" }>;

const icons = {
  print: { ios: "printer", android: "print" }, send: { ios: "paperplane", android: "send" },
  copy: { ios: "doc.on.doc", android: "content_copy" }, share: { ios: "square.and.arrow.up", android: "share" },
} as const;

type Props = Readonly<{
  /** Null on a cancelled order: it offers no link. */
  link: CheckoutLinkState | null;
  /** The pair to show; the document shows alone while the link is not ready. */
  buttons: readonly LinkButton[];
  /** What the `ticket` button draws. */
  ticket: TicketParts | null;
  printLabel: string;
  sendLabel: string | null;
  /** Why the link actions are disabled now (unsaved product edits), or null. */
  disabledReason: string | null;
  /** «Revisa el pedido antes de enviar el enlace.» and its counts, when the link goes through the review first. */
  review: Readonly<{ counts: string | null }> | null;
  copied: boolean;
  /** The link to select by hand after a refused copy. */
  copyFailedUrl: string | null;
  sendFailed: boolean;
  meanwhile: string | null;
  onPress: (button: LinkButton) => void;
  onRetry: () => void;
  /** Absent when the person may not change the store's settings. */
  onAppearance?: () => void;
}>;

/** The two main buttons of the order and what the link says around them: loading, the review first, copied, a failed copy or send, no store link, an error. */
export function OrderLinkActions({ link, buttons, ticket, printLabel, sendLabel, disabledReason, review, copied, copyFailedUrl, sendFailed, meanwhile, onPress, onRetry, onAppearance }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const ready = link?.kind === "ready";
  const shown = ready ? buttons : buttons.filter(button => button === "print" || button === "ticket");
  const label = (button: Exclude<LinkButton, "ticket">) => button === "print" ? printLabel : button === "send" ? t("sendLink") : button === "copy" ? t("copyCheckoutLink") : t("shareCheckoutLink");
  return <View style={styles.block}>
    {shown.length > 0 ? <View style={styles.row}>
      {shown.map(button => <View key={button} style={styles.flex}>
        {button === "ticket" ? <Fragment>{ticket?.button}</Fragment>
          : <Button variant="outline" icon={icons[button]} disabled={button !== "print" && disabledReason !== null} accessibilityHint={button !== "print" ? disabledReason ?? undefined : undefined}
            accessibilityLabel={button === "send" ? sendLabel ?? undefined : undefined} onPress={() => onPress(button)}>{label(button)}</Button>}
      </View>)}
    </View> : null}
    {ticket?.message}
    {link?.kind === "loading" ? <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel={t("checkoutLoading")}>
      <ActivityIndicator color={theme.text} /><ThemedText type="small" themeColor="textSecondary">{t("checkoutLoading")}</ThemedText>
    </View> : null}
    {ready && review ? <View>
      <ThemedText type="small">{t("orderReview.beforeLink")}</ThemedText>
      {review.counts ? <ThemedText type="small" themeColor="textSecondary">{review.counts}</ThemedText> : null}
    </View> : null}
    {ready && disabledReason ? <ThemedText type="small" themeColor="textSecondary">{disabledReason}</ThemedText> : null}
    {sendFailed ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("sendLinkFailed")}</ThemedText> : null}
    {copied ? <ThemedText type="small" accessibilityLiveRegion="polite">{t("checkoutCopied")}</ThemedText> : null}
    {copyFailedUrl ? <View>
      <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("orderDetail.copyFailed")}</ThemedText>
      <ThemedText type="small" selectable>{copyFailedUrl}</ThemedText>
    </View> : null}
    {meanwhile ? <ThemedText type="small" accessibilityLiveRegion="polite">{meanwhile}</ThemedText> : null}
    {link?.kind === "subdomain_required" ? <>
      <ThemedText type="small">{t("checkoutSubdomainRequired")}</ThemedText>
      {onAppearance ? <Button variant="secondary" onPress={onAppearance}>{t("catalogGoToAppearance")}</Button>
        : <ThemedText type="small">{t("askAdministrator")}</ThemedText>}
    </> : null}
    {link?.kind === "error" ? <>
      <ThemedText type="small" accessibilityRole="alert">{t("checkoutLinkError")}</ThemedText>
      <Button variant="secondary" onPress={onRetry}>{t("retry")}</Button>
    </> : null}
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: tokens.spacing["2"], marginTop: tokens.spacing["1"] },
  row: { flexDirection: "row", gap: tokens.spacing["2"] },
  flex: { flex: 1 },
  loading: { minHeight: tokens.sizing.touchTargetMinSize, flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"] },
});
