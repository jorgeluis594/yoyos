/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useTheme } from "@mobile/hooks/use-theme";
import { cashRegister } from "@mobile/features/cash-register/composition";
import { useWorkplaces } from "@mobile/features/branches/ui-composition";
import type { ShiftListItem } from "../domain/register";
import { differenceText, momentOf, money, personNameText } from "./format";
import { RegisterTopBar } from "./top-bar";
import tokens from "../../../../../../docs/design-tokens.json";

const all = "all";
type Load = "loading" | "ready" | "error";

/** «Turnos anteriores»: closed shifts, newest first, 20 at a time. With branches on, each names its branch and can be filtered. */
export default function ShiftsScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const { state } = useWorkplaces();
  const branches = state.status === "ready" && state.workplaces.enabled ? state.workplaces.branches : [];
  const [filter, setFilter] = useState(all);
  const [shifts, setShifts] = useState<readonly ShiftListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [load, setLoad] = useState<Load>("loading");
  const [more, setMore] = useState<"idle" | "loading" | "error">("idle");
  const [refreshing, setRefreshing] = useState(false);
  const ticket = useRef(0);
  const branchId = filter === all ? null : filter;

  /** Page 1 replaces the list; `quiet` keeps the rows on screen while it loads. */
  const loadFirst = useCallback(async (quiet: boolean) => {
    const mine = ++ticket.current;
    if (quiet) setRefreshing(true); else setLoad("loading");
    setMore("idle");
    const answer = await cashRegister.listShifts(1, branchId);
    if (mine !== ticket.current) return;
    setRefreshing(false);
    if (!answer.success) { setShifts([]); setLoad("error"); return; }
    setShifts(answer.data.shifts); setTotal(answer.data.total); setPage(1); setLoad("ready");
  }, [branchId]);

  useEffect(() => {
    const timer = setTimeout(() => { void loadFirst(false); }, 0);
    return () => clearTimeout(timer);
  }, [loadFirst]);

  async function loadMore() {
    // A page read during a refresh would be appended to a list that starts over.
    if (more === "loading" || refreshing) return;
    const mine = ticket.current;
    setMore("loading");
    const answer = await cashRegister.listShifts(page + 1, branchId);
    if (mine !== ticket.current) return;
    if (!answer.success) { setMore("error"); return; }
    // A shift closed between two pages shifts the page boundaries.
    setShifts((loaded) => [...loaded, ...answer.data.shifts.filter((shift) => !loaded.some((other) => other.id === shift.id))]);
    setTotal(answer.data.total); setPage(page + 1); setMore("idle");
  }

  const header = branches.length > 0 ? <ChipGroup accessibilityLabel={t("saleBranch.filter")} value={filter} onValueChange={setFilter}
    options={[{ value: all, label: t("cashRegister.shifts.allBranches") }, ...branches.map((branch) => ({ value: branch.id, label: branch.name }))]} /> : null;
  const footer = load !== "ready" || shifts.length === 0 ? null : more === "error" ? <View style={styles.footer}>
    <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("cashRegister.shifts.loadError")}</ThemedText>
    <Button variant="secondary" onPress={() => void loadMore()}>{t("cashRegister.retry")}</Button>
  </View> : shifts.length < total ? <View style={styles.footer}>
    <Button variant="secondary" loading={more === "loading"} onPress={() => void loadMore()}>{t("cashRegister.shifts.loadMore")}</Button>
  </View> : null;
  const who = (label: string, at: string, name: string) => <ThemedText type="small">{`${label}: ${momentOf(at, i18n.language)} · ${name}`}</ThemedText>;

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <RegisterTopBar title={t("cashRegister.shifts.title")} onBack={() => router.back()} />
    <FlatList
      data={load === "ready" ? shifts : []}
      keyExtractor={(shift) => shift.id}
      contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadFirst(true)} />}
      ListHeaderComponent={header}
      ListEmptyComponent={load === "loading" ? <ScreenState status="loading" title={t("cashRegister.shifts.loading")} />
        : load === "error" ? <ScreenState status="error" title={t("cashRegister.shifts.loadError")} onRetry={() => void loadFirst(false)} />
        : <ScreenState status="empty" title={t("cashRegister.shifts.empty")} />}
      ListFooterComponent={footer}
      renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityHint={t("cashRegister.shifts.viewNamed", { date: momentOf(item.openedAt, i18n.language) })}
        onPress={() => router.push({ pathname: "/cash-register/shifts/[shiftId]", params: { shiftId: item.id } })}
        style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.backgroundSelected : theme.backgroundElement, borderColor: theme.border }]}>
        <View style={styles.text}>
          {branches.length > 0 ? <ThemedText type="smallBold">{item.branch.name}</ThemedText> : null}
          {who(t("cashRegister.shifts.opening"), item.openedAt, personNameText(t, item.openedByName))}
          {who(t("cashRegister.shifts.closing"), item.closedAt, personNameText(t, item.closedByName))}
          <ThemedText type="small" themeColor="textSecondary">{differenceText(t, item.difference, i18n.language)}</ThemedText>
        </View>
        <View style={styles.amounts}>
          <ThemedText type="small" themeColor="textSecondary">{t("cashRegister.shifts.sold")}</ThemedText>
          <ThemedText type="smallBold" style={styles.amount}>{money(item.soldAmount, i18n.language)}</ThemedText>
        </View>
      </Pressable>}
    />
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  list: { flexGrow: 1, padding: tokens.spacing["4"], gap: tokens.spacing["2"], width: "100%", maxWidth: 640, alignSelf: "center" },
  row: { flexDirection: "row", gap: tokens.spacing["3"], padding: tokens.spacing["3"], borderRadius: tokens.radius.control, borderWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, minWidth: 0, gap: 2 },
  amounts: { alignItems: "flex-end" },
  amount: { fontVariant: ["tabular-nums"] },
  footer: { alignItems: "center", gap: tokens.spacing["2"], paddingTop: tokens.spacing["4"] },
});
