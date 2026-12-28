/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useEffect, useState } from "react";
import { AppState, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useCameraPermissions } from "expo-camera";
import { useIsFocused, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { unitsOf } from "@shared/in-store-sale-lines";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useTheme } from "@mobile/hooks/use-theme";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { ScanCamera } from "@mobile/features/in-store-sales/presentation/scan-camera";
import { QuantitySheet } from "@mobile/features/in-store-sales/presentation/quantity-sheet";
import { ScanCard } from "@mobile/features/in-store-sales/presentation/scan-card";
import { useScannedReads } from "@mobile/features/in-store-sales/presentation/use-scanned-reads";
import tokens from "../../../../../../docs/design-tokens.json";

/** Scanning over the sale: the camera, the last product read and what the sale adds up to. */
export function ScanScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const money = useMoney();
  const { lines, total } = useInStoreSale();
  const { read, last, question, answer, dismiss } = useScannedReads();
  const [permission, requestPermission, readPermission] = useCameraPermissions();
  const focused = useIsFocused();
  const [active, setActive] = useState(true);
  const [failed, setFailed] = useState(false);

  // The permission is asked by coming here, which only the scan button does.
  const unasked = permission?.status === "undetermined";
  useEffect(() => { if (unasked) void requestPermission(); }, [unasked, requestPermission]);
  // The camera is off in the background; the permission may have been changed in the phone's settings meanwhile.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      setActive(next === "active");
      if (next === "active") void readPermission();
    });
    return () => subscription.remove();
  }, [readPermission]);

  const camera = () => {
    if (!permission || unasked) return null;
    if (!permission.granted) {
      return <ScreenState status="empty" title={t("inStoreScan.permission")} action={permission.canAskAgain
        ? <Button onPress={() => void requestPermission()}>{t("inStoreScan.allow")}</Button>
        : <Button onPress={() => void Linking.openSettings()}>{t("inStoreScan.settings")}</Button>} />;
    }
    if (failed) return <ScreenState status="error" title={t("inStoreScan.cameraFailed")} onRetry={() => setFailed(false)} />;
    return focused && active ? <ScanCamera covered={question !== null} onRead={read} onFail={() => setFailed(true)} /> : null;
  };

  return <ThemedView style={styles.flex}><SafeAreaView style={styles.flex} edges={["top", "left", "right", "bottom"]}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <View style={[styles.bar, { borderBottomColor: theme.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("back")} onPress={() => router.back()}
          style={({ pressed }) => [styles.iconAction, { backgroundColor: pressed ? theme.accent : "transparent" }]}>
          <SymbolView name={{ ios: "chevron.left", android: "arrow_back" }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
        </Pressable>
        <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t("inStoreScan.title")}</ThemedText>
      </View>
      <View style={styles.flex}>{camera()}</View>
      <View style={styles.bottom}>
        <ScanCard last={last} />
        <View style={styles.summary}>
          <View style={styles.flex}>
            <ThemedText type="small" themeColor="textSecondary">{t("inStoreSale.lines.products", { count: unitsOf(lines) })}</ThemedText>
            <ThemedText type="subtitle" accessibilityLabel={`${t("inStoreSale.lines.total")} ${money(total)}`} style={styles.figures}>{money(total)}</ThemedText>
          </View>
          <View style={styles.flex}><Button onPress={() => router.back()}>{t("inStoreScan.done")}</Button></View>
        </View>
      </View>
    </KeyboardAvoidingView>
    {question ? <QuantitySheet variant={question} onConfirm={answer} onClose={() => dismiss(question.variantId)} /> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  bar: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["1"], paddingVertical: tokens.spacing["2"], borderBottomWidth: tokens.sizing.borderWidth },
  iconAction: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, borderRadius: tokens.sizing.touchTargetMinSize / 2, alignItems: "center", justifyContent: "center" },
  bottom: { gap: tokens.spacing["3"], padding: tokens.spacing["3"] },
  summary: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"] },
  figures: { fontVariant: ["tabular-nums"] },
});
