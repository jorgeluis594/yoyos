import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { salesTimeZone } from "@shared/orders-date";
import { accessRefusalKeys, refusalOf } from "@core/app/lib/access-refusal";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { SuccessToast } from "@core/app/components/ui/toast";
import { CloseDialog } from "@core/src/features/cash-register/presentation/close-dialog";
import { ExpenseDialog, VoidExpenseDialog } from "@core/src/features/cash-register/presentation/expense-dialog";
import { OpenRegisterForm } from "@core/src/features/cash-register/presentation/open-register-form";
import { momentOf, money, timeOf, dayOf } from "@core/src/features/cash-register/presentation/register-format";
import { registerQuery, registerRefusal } from "@core/src/features/cash-register/presentation/register-query";
import type { ClosedShiftJson, ExpenseJson, RegisterStateJson } from "@core/src/features/cash-register/presentation/schemas";
import { ShiftSummaryView } from "@core/src/features/cash-register/presentation/shift-summary";
import { personNameText } from "@core/src/features/users/presentation/person-name-text";

type View = Readonly<{ status: "loading" } | { status: "failed" } | RegisterStateJson | { status: "final"; shift: ClosedShiftJson }>;

const isToday = (iso: string) => {
  const day = (date: Date) => date.toLocaleDateString("en-CA", { timeZone: salesTimeZone });
  return day(new Date(iso)) === day(new Date());
};

const branchRefused = (error: unknown) => {
  const refused = error ? registerRefusal(error) : null;
  return refused?.kind === "refused" && refused.error.code === "BRANCH_NOT_ALLOWED";
};

/** «Caja»: loading, unreadable, closed, open and just closed. A failed read is never shown as a closed register. */
export function CashRegisterScreen({ canVoidExpenses, mayReviewShifts, shiftsHref, branch = null, branchLine, onBranchRefused }: Readonly<{
  canVoidExpenses: boolean; mayReviewShifts: boolean; shiftsHref: string;
  /** The branch of this register; `null` while the business has no branches. */
  branch?: Readonly<{ id: string; name: string }> | null;
  branchLine?: ReactNode;
  /** The person no longer sells in `branch`: the branches they have now are to be read again. */
  onBranchRefused?: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const register = useQuery(registerQuery(branch?.id ?? null));
  /** The shift just closed here: its summary stays until the person leaves it, whatever a late read says. */
  const [final, setFinal] = useState<ClosedShiftJson | null>(null);
  /** What was read is known to be gone: it is not shown again until a read answers. */
  const [outdated, setOutdated] = useState<"reading" | "failed" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<Readonly<{ id: number; text: string }> | null>(null);
  const [dialog, setDialog] = useState<Readonly<{ kind: "expense" | "close" } | { kind: "void"; expense: ExpenseJson }> | null>(null);
  // Renewed only once an expense with it is known to be stored, or its shift is gone.
  const [attempt, setAttempt] = useState<Readonly<{ id: string; shiftId: string; unanswered: boolean }> | null>(null);

  /** A save was refused for the branch. A refused read says it too, also over what was read before. */
  const [refused, setRefused] = useState(false);
  const branchLost = branch !== null && (refused || branchRefused(register.error));
  useEffect(() => { if (branchLost) onBranchRefused?.(); }, [branchLost, onBranchRefused]);
  const view: View = final ? { status: "final", shift: final } : outdated === "reading" ? { status: "loading" } : outdated === "failed" ? { status: "failed" }
    : register.data ?? { status: register.isError ? "failed" : "loading" };
  /** A failed read is said by the query, which keeps what was read; `null` then, which is never «closed». */
  const reload = () => register.refetch().then((read) => read.isError ? null : read.data ?? null);
  const load = () => {
    setFinal(null);
    setOutdated("reading");
    void register.refetch().then((read) => setOutdated(read.isError ? "failed" : null));
  };
  const refusal = refusalOf(register.error);
  const notify = (text: string) => setToast({ id: Date.now(), text });
  const closeDialog = () => setDialog(null);
  const loseBranch = () => { closeDialog(); setRefused(true); };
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
        <PageHeader.Title>{t(view.status === "final" ? "cashRegister.closedShift" : "cashRegister.title")}{branch && ` · ${branch.name}`}</PageHeader.Title>
        {view.status === "open" && <PageHeader.Description>{isToday(view.shift.openedAt)
          ? t("cashRegister.openedToday", { name: personNameText(t, view.shift.openedByName), time: timeOf(view.shift.openedAt, i18n.language) })
          : t("cashRegister.openedOn", { name: personNameText(t, view.shift.openedByName), date: dayOf(view.shift.openedAt, i18n.language), time: timeOf(view.shift.openedAt, i18n.language) })}</PageHeader.Description>}
        {view.status === "final" && <PageHeader.Description>
          {t("cashRegister.openedBy", { name: personNameText(t, view.shift.openedByName), date: momentOf(view.shift.openedAt, i18n.language) })}
          {" · "}{t("cashRegister.closedBy", { name: personNameText(t, view.shift.closedByName), date: momentOf(view.shift.closedAt, i18n.language) })}
        </PageHeader.Description>}
      </PageHeader.Heading>
      <PageHeader.Actions>
        {mayReviewShifts && <Button asChild variant="outline"><Link to={shiftsHref}>{t("cashRegister.earlierShifts")}</Link></Button>}
        {view.status === "open" && !branchLost && <>
          <Button type="button" variant="outline" onClick={() => offerExpense(view.shift.id, view.summary.expenses)}>{t("cashRegister.expense.record")}</Button>
          <Button type="button" onClick={() => setDialog({ kind: "close" })}>{t("cashRegister.close.title")}</Button>
        </>}
        {view.status === "final" && <Button type="button" onClick={load}>{t("cashRegister.openAgain")}</Button>}
      </PageHeader.Actions>
    </PageHeader>
    {branchLine}
    {branchLost && view.status !== "failed" && <Alert variant="destructive"><AlertDescription>{t("saleBranch.noLonger", { branch: branch.name })}</AlertDescription></Alert>}
    {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
    {view.status === "loading" && <div role="status" aria-label={t("cashRegister.loading")} className="flex flex-col gap-3">
      {[0, 1, 2].map((key) => <Skeleton key={key} className="h-24 w-full" />)}</div>}
    {register.isError && !branchLost && (view.status === "open" || view.status === "closed") && <Alert className="flex flex-col items-start gap-2">
      {refusal && <p>{t(accessRefusalKeys[refusal])}</p>}<p>{t("cashRegister.stale")}</p>
      <Button type="button" variant="outline" size="sm" disabled={register.isFetching} onClick={() => void reload()}>{t("cashRegister.retry")}</Button></Alert>}
    {view.status === "failed" && <Alert variant="destructive" className="flex flex-col items-start gap-2">{branchLost ? t("saleBranch.noLonger", { branch: branch.name }) : t(refusal ? accessRefusalKeys[refusal] : "cashRegister.loadError")}
      <Button type="button" variant="outline" size="sm" onClick={load}>{t("cashRegister.retry")}</Button></Alert>}
    {view.status === "closed" && !branchLost && <div className="max-w-form">
      <OpenRegisterForm branch={branch} onBranchRefused={loseBranch}
        onOpened={() => { setNotice(null); load(); }}
        onAlreadyOpen={(details) => { setNotice(t("cashRegister.open.alreadyOpen", { name: personNameText(t, details.openedByName), time: timeOf(details.openedAt, i18n.language),
          amount: money(details.openingAmount, i18n.language) }));
          // A register that is open cannot stay shown as closed when it cannot be read.
          void register.refetch().then((read) => { if (read.isError) setOutdated("failed"); }); }}
        onInDoubt={async () => (await reload()) !== null} />
    </div>}
    {view.status === "open" && <ShiftSummaryView summary={view.summary} askAdmin={!canVoidExpenses}
      onVoid={canVoidExpenses && !register.isError && !branchLost ? (expense) => setDialog({ kind: "void", expense }) : undefined} />}
    {view.status === "final" && <ShiftSummaryView summary={view.shift.summary} closing={view.shift} />}

    {/* The dialogs stay while the register is read again behind them. */}
    {dialog?.kind === "expense" && !branchLost && view.status === "open" && attempt && <ExpenseDialog onBranchRefused={loseBranch} shiftId={view.shift.id} expenseId={attempt.id} verify={reload}
      onClose={() => { closeDialog(); if (attempt.unanswered) void reload(); }}
      onUnanswered={() => setAttempt((current) => current && { ...current, unanswered: true })}
      onRecorded={() => { closeDialog(); setAttempt(null); setNotice(null); notify(t("cashRegister.expense.recorded")); void reload(); }}
      onShiftClosed={(maybeRecorded) => closedElsewhere(t(maybeRecorded ? "cashRegister.expense.maybeInClosedShift" : "cashRegister.closedMeanwhile"))}
      onConflict={() => { closeDialog(); setAttempt(null); setNotice(t("cashRegister.expense.conflict")); void reload(); }} />}
    {dialog?.kind === "void" && !branchLost && <VoidExpenseDialog onBranchRefused={loseBranch} expense={dialog.expense} verify={reload} onClose={closeDialog}
      onVoided={() => { closeDialog(); setNotice(null); notify(t("cashRegister.expense.voided")); void reload(); }} />}
    {dialog?.kind === "close" && !branchLost && view.status === "open" && <CloseDialog onBranchRefused={loseBranch} shiftId={view.shift.id} expected={view.summary.cash.expected} verify={reload} onClose={closeDialog}
      onClosed={(shift) => { closeDialog(); setNotice(null); setFinal(shift); }}
      onClosedByOther={(name) => closedElsewhere(name === null ? t("cashRegister.closedMeanwhile") : t("cashRegister.closedByOther", { name: personNameText(t, name) }))} />}
    {toast && <SuccessToast key={toast.id} open onOpenChange={(open) => { if (!open) setToast(null); }}>{toast.text}</SuccessToast>}
  </div>;
}
