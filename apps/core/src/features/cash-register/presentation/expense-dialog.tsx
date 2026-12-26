import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { accessRefusalKeys, type AccessRefusal } from "@core/app/lib/access-refusal";
import { expenseMutation, registerRefusal, type RegisterRefusal } from "@core/src/features/cash-register/presentation/register-query";
import { amountOf, money } from "@core/src/features/cash-register/presentation/register-format";
import type { ExpenseJson, RegisterStateJson } from "@core/src/features/cash-register/presentation/schemas";

/** The longest motive the server accepts. */
const maxMotiveLength = 100;

const isRefusal = (said: string): said is AccessRefusal => said in accessRefusalKeys;

type Said = "not_sent" | "in_doubt" | "unverified" | "conflict" | AccessRefusal | null;

/** Reads the register again, which also refreshes the screen; `null` when it could not be read. */
type Verify = () => Promise<RegisterStateJson | null>;

/** **Registrar gasto**. `expenseId` stays the same until an expense with it is known to be stored, so repeating never records two. */
export function ExpenseDialog({ shiftId, expenseId, verify, onRecorded, onUnanswered, onShiftClosed, onConflict, onBranchRefused, onClose }: Readonly<{
  shiftId: string; expenseId: string; verify: Verify;
  onRecorded: () => void; onConflict: () => void; onClose: () => void;
  onBranchRefused: () => void;
  /** The expense may or may not have been stored: its id has to be looked for before another one is offered. */
  onUnanswered: () => void;
  /** `true` when the unanswered expense may be in the closed shift. */
  onShiftClosed: (maybeRecorded: boolean) => void;
}>) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState("");
  const [motive, setMotive] = useState("");
  const [errors, setErrors] = useState<Readonly<{ amount?: boolean; motive?: boolean }>>({});
  const [said, setSaid] = useState<Said>(null);
  const [busy, setBusy] = useState(false);
  const record = useMutation(expenseMutation);
  const amountId = useId(), motiveId = useId();

  /** Whether the unanswered expense was stored, before it is offered again. */
  async function check() {
    setBusy(true);
    setSaid("in_doubt");
    const state = await verify();
    setBusy(false);
    if (!state) setSaid("unverified");
    else if (state.status === "closed" || state.shift.id !== shiftId) onShiftClosed(true);
    else if (state.summary.expenses.some((expense) => expense.id === expenseId)) onRecorded();
    else setSaid("not_sent");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (said === "unverified") { await check(); return; }
    const value = amountOf(amount);
    const invalid = { amount: value === null || value === 0, motive: motive.trim() === "" };
    setErrors(invalid);
    if (value === null || invalid.amount || invalid.motive) return;
    setSaid(null);
    setBusy(true);
    try {
      await record.mutateAsync({ intent: "expense", expenseId, shiftId, amount: value, motive: motive.trim() });
      setBusy(false);
      onRecorded();
    } catch (error) {
      setBusy(false);
      const refusal = registerRefusal(error);
      if (refusal.kind === "not_sent") setSaid("not_sent");
      else if (refusal.kind === "in_doubt") { onUnanswered(); await check(); }
      else if (refusal.kind === "refused_access") setSaid(refusal.reason);
      else if (refusal.error.code === "BRANCH_NOT_ALLOWED") onBranchRefused();
      else if (refusal.error.code === "SHIFT_CLOSED") onShiftClosed(false);
      else if (refusal.error.code === "EXPENSE_ID_CONFLICT") onConflict();
      else if (refusal.error.code === "INVALID_EXPENSE") setErrors({ amount: true });
      else setSaid("not_sent");
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent aria-describedby={undefined}>
      <DialogHeader><DialogTitle>{t("cashRegister.expense.record")}</DialogTitle></DialogHeader>
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {said && <Alert variant="destructive"><AlertDescription>{t(isRefusal(said) ? accessRefusalKeys[said] : said === "not_sent" ? "cashRegister.notSent" : said === "in_doubt" ? "cashRegister.inDoubt" : said === "unverified"
          ? "cashRegister.unverified" : "cashRegister.expense.conflict")}</AlertDescription></Alert>}
        <Field invalid={errors.amount}>
          <FieldLabel htmlFor={amountId}>{t("cashRegister.expense.amount")}</FieldLabel>
          <Input id={amountId} inputMode="decimal" name="amount" value={amount} aria-invalid={errors.amount || undefined} onChange={(event) => setAmount(event.target.value)} />
          {errors.amount && <FieldError>{t("cashRegister.expense.invalidAmount")}</FieldError>}
        </Field>
        <Field invalid={errors.motive}>
          <FieldLabel htmlFor={motiveId}>{t("cashRegister.expense.motive")}</FieldLabel>
          <Input id={motiveId} name="motive" maxLength={maxMotiveLength} value={motive} aria-invalid={errors.motive || undefined} onChange={(event) => setMotive(event.target.value)} />
          {errors.motive && <FieldError>{t("cashRegister.expense.missingMotive")}</FieldError>}
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t("cashRegister.expense.cancel")}</Button>
          <Button type="submit" disabled={busy}>{t(said === "unverified" ? "cashRegister.verify" : busy ? "cashRegister.expense.recording" : "cashRegister.expense.record")}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

/** **Anular gasto**, asked twice. Voiding again is harmless, so a lost answer only reads the register. */
export function VoidExpenseDialog({ expense, verify, onVoided, onBranchRefused, onClose }: Readonly<{
  expense: ExpenseJson; verify: Verify; onVoided: () => void; onBranchRefused: () => void; onClose: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const [said, setSaid] = useState<"not_sent" | "in_doubt" | "unverified" | "closed" | AccessRefusal | null>(null);
  const [busy, setBusy] = useState(false);
  const voiding = useMutation(expenseMutation);

  async function confirm() {
    setSaid(null);
    setBusy(true);
    try {
      await voiding.mutateAsync({ intent: "void_expense", expenseId: expense.id });
      onVoided();
    } catch (error) {
      await refused(registerRefusal(error));
    }
  }

  async function refused(refusal: RegisterRefusal) {
    if (refusal.kind === "not_sent" || refusal.kind === "refused_access") { setSaid(refusal.kind === "not_sent" ? "not_sent" : refusal.reason); setBusy(false); return; }
    if (refusal.kind === "refused" && refusal.error.code === "BRANCH_NOT_ALLOWED") { onBranchRefused(); return; }
    setSaid(refusal.kind === "in_doubt" ? "in_doubt" : refusal.error.code === "SHIFT_CLOSED" ? "closed" : "not_sent");
    const state = await verify();
    setBusy(false);
    if (refusal.kind !== "in_doubt") return;
    // Nothing is being checked any more: voiding again is offered, and it voids once.
    if (!state) { setSaid("unverified"); return; }
    if (state.status === "open" && state.summary.expenses.some((current) => current.id === expense.id && current.voided)) onVoided();
    else setSaid(state.status === "open" ? "not_sent" : "closed");
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t("cashRegister.expense.voidTitle", { amount: money(expense.amount, i18n.language) })}</DialogTitle>
        <DialogDescription>{t("cashRegister.expense.voidBody", { motive: expense.motive })}</DialogDescription>
      </DialogHeader>
      {said && <Alert variant="destructive"><AlertDescription>{t(isRefusal(said) ? accessRefusalKeys[said] : said === "not_sent" ? "cashRegister.notSent" : said === "in_doubt" ? "cashRegister.inDoubt"
        : said === "unverified" ? "cashRegister.unverified" : "cashRegister.expense.voidClosed")}</AlertDescription></Alert>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t("cashRegister.expense.keep")}</Button>
        {said !== "closed" && <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirm()}>{t(busy ? "cashRegister.expense.voiding" : "cashRegister.expense.void")}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
