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
  const { saleBranch, charge } = useInStoreSale();
  // Without the branch there are no units to read, and a **Cobrar** that is waiting must not open under the camera.
  const disabled = !saleBranch.ready || charge !== "idle";
  return <Pressable accessibilityRole="button" accessibilityLabel={t("inStoreScan.open")} accessibilityState={{ disabled }} disabled={disabled}
    onPress={() => router.push("/in-store-sale/scan")}
    style={({ pressed }) => [styles.action, { backgroundColor: pressed ? theme.accent : theme.secondary, opacity: disabled ? 0.5 : 1 }]}>
    <ScaledSymbol name={{ ios: "barcode.viewfinder", android: "barcode_scanner" }} size={tokens.sizing.iconNavigation} tintColor={theme.secondaryForeground} />
  </Pressable>;
}

const styles = StyleSheet.create({
  action: { minWidth: tokens.sizing.touchTargetMinSize, minHeight: tokens.sizing.touchTargetMinSize, borderRadius: tokens.radius.control, alignItems: "center", justifyContent: "center" },
});
