import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { cashRegister } from "@mobile/features/cash-register/composition";
import type { ClosedShift } from "../domain/register";
import { momentOf, personNameText } from "./format";
import { ShiftSummaryView } from "./shift-summary";
import { RegisterTopBar } from "./top-bar";
import tokens from "../../../../../../docs/design-tokens.json";

type View = Readonly<{ status: "loading" }> | Readonly<{ status: "failed" }> | Readonly<{ status: "not_found" }> | Readonly<{ status: "ready"; shift: ClosedShift }>;

/** One earlier shift. */
export default function ShiftScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { shiftId } = useLocalSearchParams<{ shiftId: string }>();
  const [view, setView] = useState<View>({ status: "loading" });

  const read = useCallback(async () => {
    setView({ status: "loading" });
    const answer = await cashRegister.readShift(shiftId);
    if (answer.success) setView({ status: "ready", shift: answer.data });
    else setView({ status: answer.error.kind === "refused" && answer.error.refusal.code === "SHIFT_NOT_FOUND" ? "not_found" : "failed" });
  }, [shiftId]);
  useEffect(() => {
    const timer = setTimeout(() => { void read(); }, 0);
    return () => clearTimeout(timer);
  }, [read]);

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <RegisterTopBar title={t("cashRegister.closedShift")} onBack={() => router.back()} />
    <ScrollView contentContainerStyle={styles.content}>
      {view.status === "loading" ? <ScreenState status="loading" title={t("cashRegister.loading")} />
        : view.status === "failed" ? <ScreenState status="error" title={t("cashRegister.loadError")} onRetry={() => void read()} />
        : view.status === "not_found" ? <ScreenState status="empty" title={t("cashRegister.shifts.notFound")} />
        : <>
          <ThemedText type="small" themeColor="textSecondary">{`${t("cashRegister.openedBy", { name: personNameText(t, view.shift.openedByName), date: momentOf(view.shift.openedAt, i18n.language) })} · ${t("cashRegister.closedBy", { name: personNameText(t, view.shift.closedByName), date: momentOf(view.shift.closedAt, i18n.language) })}`}</ThemedText>
          <ShiftSummaryView summary={view.shift.summary} closing={view.shift} />
        </>}
    </ScrollView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: tokens.spacing["4"], gap: tokens.spacing["4"], width: "100%", maxWidth: 640, alignSelf: "center" },
});
