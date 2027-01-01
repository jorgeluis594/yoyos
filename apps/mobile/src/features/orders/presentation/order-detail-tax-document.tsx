import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import type { OrderTaxDocumentState } from "@mobile/features/orders/presentation/use-order-tax-document";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** The document Yoyos issued, with the way to send it, or the line that says why there is none. Nothing for any other order. */
export function OrderDetailTaxDocument({ found, handedOver, sendFailed, send }: OrderTaxDocumentState) {
  const { t } = useTranslation();
  const theme = useTheme();
  if (!found) return null;
  const { document: issued, notIssued } = found;

  if (!issued) {
    if (!notIssued) return null;
    const type = t(`orderTaxDocument.kind.${notIssued.kind}`);
    return <ThemedText type="small">{`${t(`orderTaxDocument.${notIssued.reason}`, { type })} ${t("orderTaxDocument.issueOnWeb")}`}</ThemedText>;
  }

  const type = t(`orderTaxDocument.kind.${issued.kind}`);
  const status = issued.voided ? "voided" : issued.status === "issued" ? null : issued.status;
  const line = !handedOver && (found.send?.line === "to_send" || found.send?.line === "no_phone") ? found.send.line : null;
  const sendUrl = found.send?.sendUrl;
  return <View style={styles.block}>
    <ThemedText>{[t(`orderTaxDocument.title.${issued.kind}`, { number: issued.number }), ...(status ? [t(`orderTaxDocument.status.${status}`)] : [])].join(" · ")}</ThemedText>
    {line ? <ThemedText type="small">{t(`orderTaxDocument.${line}`, { type })}</ThemedText> : null}
    {sendUrl ? <Button variant="secondary" icon={{ ios: "paperplane", android: "send" }} onPress={() => void send(sendUrl)}>{t("orderTaxDocument.send", { type })}</Button> : null}
    {sendFailed ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("sendLinkFailed")}</ThemedText> : null}
  </View>;
}

const styles = StyleSheet.create({ block: { gap: tokens.spacing["2"] } });
