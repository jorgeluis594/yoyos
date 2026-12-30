import { useCallback, useEffect, useRef, useState } from "react";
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
import { dayOf, isToday, momentOf, money, personNameText, timeOf } from "./format";
import { Notice } from "./notice";
import { useRegisterFlow } from "./register-flow";
import { ShiftSummaryView } from "./shift-summary";
import { RegisterTopBar } from "./top-bar";
import { useRegister } from "./use-register";
import { useRegisterBranch } from "./use-register-branch";
import tokens from "../../../../../../docs/design-tokens.json";

type Sheet = Readonly<{ shiftId: string; expenseId: string }>;

/** «Caja». Each branch has its own screen, so what is still in flight for one never reaches another. */
export default function RegisterScreen() {
  const params = useLocalSearchParams<{ branchId?: string }>();
  const branch = useRegisterBranch(params.branchId ?? null);
  return <BranchRegister key={branch.branchId ?? "main"} branch={branch} fromSaleBranchId={params.branchId} />;
}

/** The register of one branch: loading, unreadable, closed, open and just closed. A failed read is never shown as a closed register. */
function BranchRegister({ branch, fromSaleBranchId }: { branch: ReturnType<typeof useRegisterBranch>; fromSaleBranchId: string | undefined }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const { state: access } = useAccess();
  const account = access.status === "ready" ? `${access.company.id}:${access.user.id}` : "";
  const canVoid = useCan("payments.void");
  const flow = useRegisterFlow();
  const { setFinal, setNotice } = flow;
  // What answers after the branch changed says nothing of the one now shown.
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const say = (text: string | null) => { if (live.current) setNotice(text); };
  const [refused, setRefused] = useState(false);
  const refuseSale = branch.sale?.refuse;
  const branchId = branch.branchId;
  const refuse = useCallback(() => { if (!live.current) return; setRefused(true); refuseSale?.(); }, [refuseSale]);
  const register = useRegister(branchId, branch.ready, refuse);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [voiding, setVoiding] = useState(false);

  const branchLost = branch.sale ? branch.sale.lost : refused;
  const final = flow.final && flow.final.branchId === branchId ? flow.final.shift : null;
  const view = final ? { status: "final" as const, shift: final } : register.view;
  const scope = `${account}:${branchId ?? ""}`;
  const openFromSale = fromSaleBranchId ? { branchId: fromSaleBranchId } : {};
  // What was said of one register is not said of the one the person picks. A branch the app takes by itself keeps why.
  const saleBranch = branch.sale ? { ...branch.sale, choose: (id: string) => { setNotice(null); branch.sale.choose(id); } } : null;

  /** The register was closed elsewhere: what is on screen is old, and the reason is said. */
  const closedElsewhere = (text: string) => {
    if (!live.current) return;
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
    if (prepared.status === "ready") {
      say(null);
      setSheet({ shiftId, expenseId: prepared.expenseId });
      return;
    }
    if (prepared.status === "branch_lost") { refuse(); return; }
    // Not read again: a read that fails would take away the button that checks once more.
    if (prepared.status === "unverified") { say(t("cashRegister.expense.earlierUnverified")); return; }
    say(t(prepared.status === "stored_earlier" ? "cashRegister.expense.storedEarlier" : "cashRegister.expense.maybeInClosedShift"));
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
    const outcome = await cashRegister.voidExpense(branchId, expenseId, () => say(t("cashRegister.inDoubt")));
    setVoiding(false);
    if (outcome.status === "voided") { say(null); toast({ tone: "success", message: t("cashRegister.expense.voided") }); }
    else if (outcome.status === "branch_lost") refuse();
    else say(t(outcome.status === "closed" ? "cashRegister.expense.voidClosed" : outcome.status === "unverified" ? "cashRegister.unverified" : "cashRegister.notSent"));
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
      // The form stays mounted while the register cannot be read, so what was typed and its shift id are not lost.
      case "closed":
      case "failed": return <>
        {view.status === "failed" ? <ScreenState status="error" title={t("cashRegister.loadError")} onRetry={() => void register.refresh()} /> : null}
        <View style={view.status === "failed" ? styles.hidden : null}>
          <OpenRegisterForm branch={branchId ? { id: branchId, name: branch.name } : null} onBranchRefused={refuse}
            onOpened={() => { say(null); void register.reset(); }}
            onAlreadyOpen={(text) => { say(text); void register.reset(); }} />
        </View>
      </>;
      case "open": return <>
        <ThemedText type="small" themeColor="textSecondary">{isToday(view.shift.openedAt)
          ? t("cashRegister.openedToday", { name: personNameText(t, view.shift.openedByName), time: timeOf(view.shift.openedAt, i18n.language) })
          : t("cashRegister.openedOn", { name: personNameText(t, view.shift.openedByName), date: dayOf(view.shift.openedAt, i18n.language), time: timeOf(view.shift.openedAt, i18n.language) })}</ThemedText>
        <ShiftSummaryView summary={view.summary} askAdmin={!canVoid} voiding={voiding} onVoid={canVoid ? voidExpense : undefined} />
      </>;
      case "final": return <>
        <ThemedText type="small" themeColor="textSecondary">{`${t("cashRegister.openedBy", { name: personNameText(t, view.shift.openedByName), date: momentOf(view.shift.openedAt, i18n.language) })} · ${t("cashRegister.closedBy", { name: personNameText(t, view.shift.closedByName), date: momentOf(view.shift.closedAt, i18n.language) })}`}</ThemedText>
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
      {saleBranch ? <SaleBranchLine sale={saleBranch} disabled={preparing || voiding} /> : null}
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
    {sheet ? <ExpenseSheet key={sheet.expenseId} scope={scope} branchId={branchId} shiftId={sheet.shiftId} expenseId={sheet.expenseId}
      onClose={() => { setSheet(null); void register.reload(); }}
      onRecorded={() => { setSheet(null); say(null); toast({ tone: "success", message: t("cashRegister.expense.recorded") }); void register.reload(); }}
      onShiftClosed={(maybeRecorded) => closedElsewhere(t(maybeRecorded ? "cashRegister.expense.maybeInClosedShift" : "cashRegister.closedMeanwhile"))}
      onConflict={() => { setSheet(null); say(t("cashRegister.expense.conflict")); void register.reload(); }}
      onBranchRefused={() => { setSheet(null); refuse(); }} /> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: tokens.spacing["4"], gap: tokens.spacing["4"], width: "100%", maxWidth: 640, alignSelf: "center" },
  bar: { flexDirection: "row", gap: tokens.spacing["3"], paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["3"], width: "100%", maxWidth: 640, alignSelf: "center" },
  action: { flex: 1 },
  hidden: { display: "none" },
});
