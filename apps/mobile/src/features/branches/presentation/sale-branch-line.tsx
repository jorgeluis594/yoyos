import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import { PlaceSheet } from "@mobile/features/branches/presentation/place-sheet";
import type { SaleBranch } from "@mobile/features/branches/presentation/use-sale-branch";

/**
 * «Sucursal: X» with **Cambiar** when there is another to take; the question while none is chosen; and why there is none to
 * choose. With the feature off, and while the places are first read, it says nothing.
 */
export function SaleBranchLine({ sale, disabled = false }: { sale: SaleBranch; disabled?: boolean }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  if (sale.kind === "off" || sale.kind === "loading") return null;
  if (sale.kind === "unavailable") return <View style={styles.block}>
    <ThemedText accessibilityRole="alert">{t("saleBranch.loadError")}</ThemedText>
    <Button variant="secondary" onPress={sale.retry}>{t("saleBranch.retry")}</Button>
  </View>;
  if (sale.kind === "none") return <View style={styles.block}>
    <ThemedText accessibilityRole="alert">{t("saleBranch.none")}</ThemedText>
    <ThemedText type="small" themeColor="textSecondary">{t("saleBranch.noneHint")}</ThemedText>
  </View>;
  const { branch, options } = sale;
  if (!branch) return <View style={styles.block}>
    <ThemedText type="subtitle" accessibilityRole="header">{t("saleBranch.choose")}</ThemedText>
    {options.map((option) => <Button key={option.id} variant="outline" disabled={disabled} onPress={() => sale.choose(option.id)}>{option.name}</Button>)}
  </View>;
  return <View style={styles.block}>
    <View style={styles.line}>
      <ThemedText type="smallBold">{t("saleBranch.current", { branch: branch.name })}</ThemedText>
      {options.some((option) => option.id !== branch.id)
        ? <Button variant="link" disabled={disabled} onPress={() => setOpen(true)}>{t("saleBranch.change")}</Button> : null}
    </View>
    {sale.lost ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("saleBranch.noLonger", { branch: branch.name })}</ThemedText> : null}
    {sale.lost && sale.stranded ? <ThemedText type="small" themeColor="textSecondary">{t("saleBranch.noneHint")}</ThemedText> : null}
    <PlaceSheet visible={open} title={t("saleBranch.choose")} options={options} value={branch.id} onSelect={sale.choose} onClose={() => setOpen(false)} />
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: 8 },
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
});
