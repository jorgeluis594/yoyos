import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import type { SendingBand } from "@mobile/features/whatsapp/presentation/whatsapp-status";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

export const bandTexts = {
  unsupported: "whatsappIphoneNotice",
  provider_number: "whatsappBandProviderNumber",
  not_linked: "whatsappBandNotLinked",
  expired: "whatsappBandExpired",
  disconnected: "whatsappBandDisconnected",
  connecting: "whatsappBandConnecting",
  other_number: "whatsappBandOtherNumber",
} as const satisfies Record<SendingBand, string>;

const actions = { not_linked: "whatsappGoToWhatsApp", expired: "whatsappRelink", disconnected: "whatsappReconnect" } as const;

/** Above the box: why the seller cannot answer now, or not yet, and what to do about it. */
export function ConnectionBand({ band, onReconnect, onLink }: Readonly<{ band: SendingBand; onReconnect: () => void; onLink: () => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const action = band === "not_linked" || band === "expired" || band === "disconnected" ? actions[band] : null;
  return (
    <View style={[styles.band, { backgroundColor: theme.warningSurface, borderTopColor: theme.border }]}>
      <ThemedText type="small" accessibilityLiveRegion="polite" style={styles.text}>{t(bandTexts[band])}</ThemedText>
      {action !== null ? (
        // The button's inset is taken back, so its text lines up with the sentence when it wraps to its own row.
        <View style={styles.action}><Button variant="ghost" onPress={band === "disconnected" ? onReconnect : onLink}>{t(action)}</Button></View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  band: {
    flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: tokens.spacing["2"],
    paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"], borderTopWidth: tokens.sizing.borderWidth,
  },
  text: { flexShrink: 1 },
  action: { marginLeft: -(tokens.spacing["4"] + tokens.sizing.focusWidth) },
});
