import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { salesTimeZone } from "@shared/orders-date";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { SuccessToast } from "@core/app/components/ui/toast";
import { cashRegisterClient, type CashRegisterClient } from "@core/src/features/cash-register/presentation/cash-register-client";
import { CloseDialog } from "@core/src/features/cash-register/presentation/close-dialog";
import { ExpenseDialog, VoidExpenseDialog } from "@core/src/features/cash-register/presentation/expense-dialog";
import { OpenRegisterForm } from "@core/src/features/cash-register/presentation/open-register-form";
import { momentOf, money, timeOf, dayOf } from "@core/src/features/cash-register/presentation/register-format";
import type { ClosedShiftJson, ExpenseJson, RegisterStateJson } from "@core/src/features/cash-register/presentation/schemas";
import { ShiftSummaryView } from "@core/src/features/cash-register/presentation/shift-summary";

type View = Readonly<{ status: "loading" } | { status: "failed" } | RegisterStateJson | { status: "final"; shift: ClosedShiftJson }>;

const defaultClient = cashRegisterClient();
const isToday = (iso: string) => {
  const day = (date: Date) => date.toLocaleDateString("en-CA", { timeZone: salesTimeZone });
  return day(new Date(iso)) === day(new Date());
};

/** «Caja»: loading, unreadable, closed, open and just closed. A failed read is never shown as a closed register. */
export function CashRegisterScreen({ canVoidExpenses, mayReviewShifts, shiftsHref, client = defaultClient }: Readonly<{
  canVoidExpenses: boolean; mayReviewShifts: boolean; shiftsHref: string; client?: CashRegisterClient;
}>) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<View>({ status: "loading" });
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<Readonly<{ id: number; text: string }> | null>(null);
  const [dialog, setDialog] = useState<Readonly<{ kind: "expense" | "close" } | { kind: "void"; expense: ExpenseJson }> | null>(null);
  // Renewed only once an expense with it is known to be stored, or its shift is gone.
  const [attempt, setAttempt] = useState<Readonly<{ id: string; shiftId: string; unanswered: boolean }> | null>(null);

  /** A read that fails keeps what is on screen, so a form keeps its id and what was typed. */
  const apply = useCallback((state: RegisterStateJson | null) => {
    // The final summary stays until the person leaves it: a read asked for before the closing can answer after it.
    if (state) setView((current) => current.status === "final" ? current : state);
    else setView((current) => current.status === "loading" ? { status: "failed" } : current);
    return state;
  }, []);
  const reload = useCallback(async () => apply(await client.read()), [client, apply]);
  useEffect(() => {
    let active = true;
    void client.read().then((state) => { if (active) apply(state); });
    return () => { active = false; };
  }, [client, apply]);

  const load = () => { setView({ status: "loading" }); void reload(); };
  const notify = (text: string) => setToast({ id: Date.now(), text });
  const closeDialog = () => setDialog(null);
  /** Reads again after a change; what stays on screen when it fails is said to be old. */
  const refresh = () => void reload().then((state) => { if (!state) setNotice(t("cashRegister.stale")); });
  const closedElsewhere = (said: string) => {
    closeDialog();
    // The next shift's expense is a new one, even if this attempt was stored and its answer lost.
    // An expense that got no answer may be in the shift that was closed: that is said instead.
    setNotice(attempt?.unanswered ? t("cashRegister.expense.maybeInClosedShift") : said);
    setAttempt(null);
    load();
  };

  /** **Registrar gasto**. An unanswered attempt that turns out to be stored, or that belongs to another shift, is said before anything new is typed. */
  function offerExpense(shiftId: string, expenses: readonly ExpenseJson[]) {
    const stored = attempt !== null && expenses.some((expense) => expense.id === attempt.id);
    if (stored || (attempt?.unanswered && attempt.shiftId !== shiftId)) {
      setAttempt(null);
      setNotice(t(stored ? "cashRegister.expense.storedEarlier" : "cashRegister.expense.maybeInClosedShift"));
      return;
    }
    if (attempt?.shiftId !== shiftId) setAttempt({ id: crypto.randomUUID(), shiftId, unanswered: false });
    setDialog({ kind: "expense" });
  }

  return <div className="flex flex-col gap-6">
    <PageHeader>
      <PageHeader.Heading>
        <PageHeader.Title>{t(view.status === "final" ? "cashRegister.closedShift" : "cashRegister.title")}</PageHeader.Title>
        {view.status === "open" && <PageHeader.Description>{isToday(view.shift.openedAt)
          ? t("cashRegister.openedToday", { name: view.shift.openedByName, time: timeOf(view.shift.openedAt, i18n.language) })
          : t("cashRegister.openedOn", { name: view.shift.openedByName, date: dayOf(view.shift.openedAt, i18n.language), time: timeOf(view.shift.openedAt, i18n.language) })}</PageHeader.Description>}
        {view.status === "final" && <PageHeader.Description>
          {t("cashRegister.openedBy", { name: view.shift.openedByName, date: momentOf(view.shift.openedAt, i18n.language) })}
          {" · "}{t("cashRegister.closedBy", { name: view.shift.closedByName, date: momentOf(view.shift.closedAt, i18n.language) })}
        </PageHeader.Description>}
      </PageHeader.Heading>
      <PageHeader.Actions>
        {mayReviewShifts && <Button asChild variant="outline"><Link to={shiftsHref}>{t("cashRegister.earlierShifts")}</Link></Button>}
        {view.status === "open" && <>
          <Button type="button" variant="outline" onClick={() => offerExpense(view.shift.id, view.summary.expenses)}>{t("cashRegister.expense.record")}</Button>
          <Button type="button" onClick={() => setDialog({ kind: "close" })}>{t("cashRegister.close.title")}</Button>
        </>}
        {view.status === "final" && <Button type="button" onClick={load}>{t("cashRegister.openAgain")}</Button>}
      </PageHeader.Actions>
    </PageHeader>
    {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
    {view.status === "loading" && <div role="status" aria-label={t("cashRegister.loading")} className="flex flex-col gap-3">
      {[0, 1, 2].map((key) => <Skeleton key={key} className="h-24 w-full" />)}</div>}
    {view.status === "failed" && <Alert variant="destructive" className="flex flex-col items-start gap-2">{t("cashRegister.loadError")}
      <Button type="button" variant="outline" size="sm" onClick={load}>{t("cashRegister.retry")}</Button></Alert>}
    {view.status === "closed" && <div className="max-w-form">
      <OpenRegisterForm open={client.open}
        onOpened={() => { setNotice(null); load(); }}
        onAlreadyOpen={(details) => { setNotice(t("cashRegister.open.alreadyOpen", { name: details.openedByName, time: timeOf(details.openedAt, i18n.language),
          amount: money(details.openingAmount, i18n.language) })); void reload(); }}
        onInDoubt={async () => (await reload()) !== null} />
    </div>}
    {view.status === "open" && <ShiftSummaryView summary={view.summary} askAdmin={!canVoidExpenses}
      onVoid={canVoidExpenses ? (expense) => setDialog({ kind: "void", expense }) : undefined} />}
    {view.status === "final" && <ShiftSummaryView summary={view.shift.summary} closing={view.shift} />}

    {/* The dialogs stay while the register is read again behind them. */}
    {dialog?.kind === "expense" && view.status === "open" && attempt && <ExpenseDialog shiftId={view.shift.id} expenseId={attempt.id} client={client} verify={reload}
      onClose={() => { closeDialog(); if (attempt.unanswered) refresh(); }}
      onUnanswered={() => setAttempt((current) => current && { ...current, unanswered: true })}
      onRecorded={() => { closeDialog(); setAttempt(null); setNotice(null); notify(t("cashRegister.expense.recorded")); refresh(); }}
      onShiftClosed={(maybeRecorded) => closedElsewhere(t(maybeRecorded ? "cashRegister.expense.maybeInClosedShift" : "cashRegister.closedMeanwhile"))}
      onConflict={() => { closeDialog(); setAttempt(null); setNotice(t("cashRegister.expense.conflict")); refresh(); }} />}
    {dialog?.kind === "void" && <VoidExpenseDialog expense={dialog.expense} client={client} verify={reload} onClose={closeDialog}
      onVoided={() => { closeDialog(); setNotice(null); notify(t("cashRegister.expense.voided")); refresh(); }} />}
    {dialog?.kind === "close" && view.status === "open" && <CloseDialog shiftId={view.shift.id} expected={view.summary.cash.expected} client={client} verify={reload} onClose={closeDialog}
      onClosed={(shift) => { closeDialog(); setNotice(null); setView({ status: "final", shift }); }}
      onClosedByOther={(name) => closedElsewhere(name ? t("cashRegister.closedByOther", { name }) : t("cashRegister.closedMeanwhile"))} />}
    {toast && <SuccessToast key={toast.id} open onOpenChange={(open) => { if (!open) setToast(null); }}>{toast.text}</SuccessToast>}
  </div>;
}
