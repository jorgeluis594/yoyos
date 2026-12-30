/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTheme } from "@mobile/hooks/use-theme";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import tokens from "../../../../../../docs/design-tokens.json";

/** The scan button at the end of the search bar: the only way to the camera. */
export function ScanButton() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const { saleBranch, charge, pending, register } = useInStoreSale();
  // Without the branch there are no units to read, and a **Cobrar** that is waiting must not open under the camera. A read still
  // pending ends on the sale screen, where what it added or why not is seen; a new camera would hide it.
  // Nothing is added to a sale while the register is not open.
  const disabled = !saleBranch.ready || register.status !== "open" || charge !== "idle" || pending > 0;
  return <Pressable accessibilityRole="button" accessibilityLabel={t("inStoreScan.open")} accessibilityState={{ disabled }} disabled={disabled}
    onPress={() => router.push("/in-store-sale/scan")}
    style={({ pressed }) => [styles.action, { backgroundColor: pressed ? theme.accent : theme.secondary, opacity: disabled ? 0.5 : 1 }]}>
    <ScaledSymbol name={{ ios: "barcode.viewfinder", android: "barcode_scanner" }} size={tokens.sizing.iconNavigation} tintColor={theme.secondaryForeground} />
  </Pressable>;
}

const styles = StyleSheet.create({
  action: { minWidth: tokens.sizing.touchTargetMinSize, minHeight: tokens.sizing.touchTargetMinSize, borderRadius: tokens.radius.control, alignItems: "center", justifyContent: "center" },
});
