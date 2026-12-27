import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useToast } from "@mobile/components/ui/toast";
import { cashRegister } from "@mobile/features/cash-register/composition";
import { OpenRegisterForm } from "@mobile/features/cash-register/ui-composition";
import { SaleBranchLine } from "@mobile/features/branches/sale-ui-composition";
import { useAccess, useCan } from "@mobile/features/users/ui-composition";
import type { Expense } from "../domain/register";
import { ExpenseSheet } from "./expense-sheet";
import { dayOf, isToday, momentOf, money, timeOf } from "./format";
import { Notice } from "./notice";
import { useRegisterFlow } from "./register-flow";
import { ShiftSummaryView } from "./shift-summary";
import { RegisterTopBar } from "./top-bar";
import { useRegister } from "./use-register";
import { useRegisterBranch } from "./use-register-branch";
import tokens from "../../../../../../docs/design-tokens.json";

type Sheet = Readonly<{ shiftId: string; expenseId: string; unverified: boolean }>;

/** «Caja»: loading, unreadable, closed, open and just closed. A failed read is never shown as a closed register. */
export default function RegisterScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const params = useLocalSearchParams<{ branchId?: string }>();
  const branch = useRegisterBranch(params.branchId ?? null);
  const { state: access } = useAccess();
  const account = access.status === "ready" ? `${access.company.id}:${access.user.id}` : "";
  const canVoid = useCan("payments.void");
  const flow = useRegisterFlow();
  const { setFinal, setNotice } = flow;
  const [refusedBranch, setRefusedBranch] = useState<string | null>(null);
  const refuseSale = branch.sale?.refuse;
  const branchId = branch.branchId;
  const refuse = useCallback(() => { setRefusedBranch(branchId); refuseSale?.(); }, [branchId, refuseSale]);
  const register = useRegister(branchId, branch.ready, refuse);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [voiding, setVoiding] = useState(false);

  const branchLost = branch.sale ? branch.sale.lost : refusedBranch !== null && refusedBranch === branchId;
  const final = flow.final && flow.final.branchId === branchId ? flow.final.shift : null;
  const view = final ? { status: "final" as const, shift: final } : register.view;
  const scope = `${account}:${branchId ?? ""}`;
  const openFromSale = params.branchId ? { branchId: params.branchId } : {};
  // What was said of one branch's register is not said of another's.
  useEffect(() => () => setNotice(null), [branchId, setNotice]);

  /** The register was closed elsewhere: what is on screen is old, and the reason is said. */
  const closedElsewhere = (text: string) => {
    setSheet(null);
    setNotice(text);
    setFinal(null);
    void register.reset();
  };

  async function offerExpense(shiftId: string) {
    if (preparing) return;
    setPreparing(true);
    const prepared = await cashRegister.prepareExpense(scope, branchId, shiftId);
    setPreparing(false);
    if (prepared.status === "ready" || prepared.status === "unverified") {
      setNotice(null);
      setSheet({ shiftId, expenseId: prepared.expenseId, unverified: prepared.status === "unverified" });
      return;
    }
    setNotice(t(prepared.status === "stored_earlier" ? "cashRegister.expense.storedEarlier" : "cashRegister.expense.maybeInClosedShift"));
    void register.reload();
  }

  const voidExpense = (expense: Expense) => showConfirmation({
    title: t("cashRegister.expense.voidTitle", { amount: money(expense.amount, i18n.language) }),
    description: t("cashRegister.expense.voidBody", { motive: expense.motive }),
    confirmLabel: t("cashRegister.expense.void"), cancelLabel: t("cashRegister.expense.keep"), destructive: true,
    onConfirm: () => void runVoid(expense.id),
  });

  async function runVoid(expenseId: string) {
    setVoiding(true);
    setNotice(null);
    const outcome = await cashRegister.voidExpense(branchId, expenseId, () => setNotice(t("cashRegister.inDoubt")));
    setVoiding(false);
    if (outcome.status === "voided") { setNotice(null); toast({ tone: "success", message: t("cashRegister.expense.voided") }); }
    else if (outcome.status === "branch_lost") refuse();
    else setNotice(t(outcome.status === "closed" ? "cashRegister.expense.voidClosed" : outcome.status === "unverified" ? "cashRegister.unverified" : "cashRegister.notSent"));
    void register.reload();
  }

  const openAgain = () => { setFinal(null); setNotice(null); void register.reset(); };
  const title = t(view.status === "final" ? "cashRegister.closedShift" : "cashRegister.title");

  const body = () => {
    // With no branch there is no register to read: the branch line says what is missing.
    if (!branch.ready) return branch.sale?.kind === "loading" ? <ScreenState status="loading" title={t("cashRegister.loading")} /> : null;
    if (branchLost) return null;
    switch (view.status) {
      case "loading": return <ScreenState status="loading" title={t("cashRegister.loading")} />;
      case "failed": return <ScreenState status="error" title={t("cashRegister.loadError")} onRetry={() => void register.reset()} />;
      case "closed": return <OpenRegisterForm branch={branchId ? { id: branchId, name: branch.name } : null} onBranchRefused={refuse}
        onOpened={() => { setNotice(null); void register.reset(); }}
        onAlreadyOpen={(text) => { setNotice(text); void register.reset(); }} />;
      case "open": return <>
        <ThemedText type="small" themeColor="textSecondary">{isToday(view.shift.openedAt)
          ? t("cashRegister.openedToday", { name: view.shift.openedByName, time: timeOf(view.shift.openedAt, i18n.language) })
          : t("cashRegister.openedOn", { name: view.shift.openedByName, date: dayOf(view.shift.openedAt, i18n.language), time: timeOf(view.shift.openedAt, i18n.language) })}</ThemedText>
        <ShiftSummaryView summary={view.summary} askAdmin={!canVoid} voiding={voiding} onVoid={canVoid ? voidExpense : undefined} />
      </>;
      case "final": return <>
        <ThemedText type="small" themeColor="textSecondary">{`${t("cashRegister.openedBy", { name: view.shift.openedByName, date: momentOf(view.shift.openedAt, i18n.language) })} · ${t("cashRegister.closedBy", { name: view.shift.closedByName, date: momentOf(view.shift.closedAt, i18n.language) })}`}</ThemedText>
        <ShiftSummaryView summary={view.shift.summary} closing={view.shift} />
      </>;
    }
  };

  const open = view.status === "open" && !branchLost ? view : null;
  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <RegisterTopBar title={branch.name ? `${title} · ${branch.name}` : title} onBack={() => router.back()}>
      {canVoid ? <Button variant="ghost" onPress={() => router.push("/cash-register/shifts")}>{t("cashRegister.earlierShifts")}</Button> : null}
    </RegisterTopBar>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={register.refreshing} onRefresh={() => void register.refresh()} />}>
      {branch.sale ? <SaleBranchLine sale={branch.sale} /> : null}
      {!branch.sale && branchLost ? <Notice error>{t("saleBranch.noLonger", { branch: branch.name ?? "" })}</Notice> : null}
      {flow.notice ? <Notice>{flow.notice}</Notice> : null}
      {body()}
    </ScrollView>
    {open ? <View style={styles.bar}>
      <View style={styles.action}><Button variant="outline" loading={preparing} onPress={() => void offerExpense(open.shift.id)}>{t("cashRegister.expense.record")}</Button></View>
      <View style={styles.action}><Button onPress={() => router.push({ pathname: "/cash-register/close", params: {
        shiftId: open.shift.id, expected: String(open.summary.cash.expected.amount), currency: open.summary.cash.expected.currency, ...openFromSale,
        ...(branchId ? { registerBranchId: branchId } : {}),
      } })}>{t("cashRegister.close.title")}</Button></View>
    </View> : null}
    {view.status === "final" ? <View style={styles.bar}><View style={styles.action}><Button onPress={openAgain}>{t("cashRegister.openAgain")}</Button></View></View> : null}
    {sheet ? <ExpenseSheet key={sheet.expenseId} scope={scope} branchId={branchId} shiftId={sheet.shiftId} expenseId={sheet.expenseId} unverified={sheet.unverified}
      onClose={() => { setSheet(null); void register.reload(); }}
      onRecorded={() => { setSheet(null); setNotice(null); toast({ tone: "success", message: t("cashRegister.expense.recorded") }); void register.reload(); }}
      onShiftClosed={(maybeRecorded) => closedElsewhere(t(maybeRecorded ? "cashRegister.expense.maybeInClosedShift" : "cashRegister.closedMeanwhile"))}
      onConflict={() => { setSheet(null); setNotice(t("cashRegister.expense.conflict")); void register.reload(); }}
      onBranchRefused={() => { setSheet(null); refuse(); }} /> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: tokens.spacing["4"], gap: tokens.spacing["4"], width: "100%", maxWidth: 640, alignSelf: "center" },
  bar: { flexDirection: "row", gap: tokens.spacing["3"], paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["3"], width: "100%", maxWidth: 640, alignSelf: "center" },
  action: { flex: 1 },
});
