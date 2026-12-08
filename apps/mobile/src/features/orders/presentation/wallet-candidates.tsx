import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { walletProviderLabel } from "@shared/wallet-providers";
import type { WalletCandidate } from "@mobile/features/orders/application/order-operations";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import { limaTime } from "@mobile/features/orders/presentation/wallet-labels";

export type WalletCandidatesState =
  | Readonly<{ kind: "loading" | "error" }>
  | Readonly<{ kind: "ready"; candidates: readonly WalletCandidate[] }>;

type Props = Readonly<{
  state: WalletCandidatesState;
  /** The report's amount, already formatted: «S/ 25.00». */
  amount: string;
  locale: string;
  /** True while an answer is unknown or a write runs: the lines cannot be picked, but the block stays. */
  disabled: boolean;
  onPick: (walletPaymentId: string) => void;
  onRetry: () => void;
}>;

/** The read payments that could be this report's, one line each with «Es este pago». Absent when there are none. */
export function WalletCandidates({ state, amount, locale, disabled, onPick, onRetry }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  if (state.kind === "ready" && state.candidates.length === 0) return null;
  return <View testID="wallet-candidates" style={[styles.block, { borderColor: theme.border }]}>
    <ThemedText type="subtitle" accessibilityRole="header">{t("walletCandidatesTitle", { amount })}</ThemedText>
    {state.kind === "loading" ? <ThemedText themeColor="textSecondary" accessibilityLiveRegion="polite">{t("walletCandidatesLoading")}</ThemedText> : null}
    {state.kind === "error" ? <>
      <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("walletCandidatesError")}</ThemedText>
      <Button variant="secondary" disabled={disabled} onPress={onRetry}>{t("walletCandidatesRetry")}</Button>
    </> : null}
    {state.kind === "ready" ? state.candidates.map(candidate => {
      const parts = { provider: walletProviderLabel(candidate.provider), sender: candidate.senderName, time: limaTime(candidate.occurredAt, locale), code: candidate.code ?? "" };
      return <View key={candidate.id} style={styles.line}>
        <ThemedText accessible accessibilityLabel={t(candidate.code ? "walletLineSpoken" : "walletLineSpokenNoCode", parts)} style={styles.text}>
          {t(candidate.code ? "walletLine" : "walletLineNoCode", parts)}
        </ThemedText>
        <Button variant="secondary" disabled={disabled} accessibilityLabel={t("walletPickLabel", parts)} onPress={() => onPick(candidate.id)}>{t("walletPick")}</Button>
      </View>;
    }) : null}
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: 8, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  line: { gap: 8 },
  text: { fontWeight: "600" },
});
