import { useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { accessRefusalKeys, type AccessRefusal } from "@core/app/lib/access-refusal";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { openRegisterMutation, registerRefusal, type RegisterRefusal } from "@core/src/features/cash-register/presentation/register-query";
import { amountOf, money, timeOf } from "@core/src/features/cash-register/presentation/register-format";
import type { OpenShiftJson, ShiftAlreadyOpenJson } from "@core/src/features/cash-register/presentation/schemas";
import { personNameText } from "@core/src/features/users/presentation/person-name-text";

type Said = Readonly<{ kind: "invalid_amount" | "not_sent" | "in_doubt" | "unverified" | "shift_closed" }> | Readonly<{ kind: "already_open"; details: ShiftAlreadyOpenJson }>
  | Readonly<{ kind: "refused_access"; reason: AccessRefusal }> | null;

/**
 * «La caja está cerrada» with **Abrir caja**. One shift id lives as long as the form, so repeating a lost opening never creates a second shift.
 * The caller decides what replaces the form: it hears of the opened shift, of someone else's and of an answer it has to verify.
 */
export function OpenRegisterForm({ branch = null, onOpened, onAlreadyOpen, onInDoubt, onBranchRefused }: Readonly<{
  /** The branch whose register is opened; `null` while the business has no branches. */
  branch?: Readonly<{ id: string; name: string }> | null;
  onOpened: (shift: OpenShiftJson) => void;
  onAlreadyOpen?: (details: ShiftAlreadyOpenJson) => void;
  /** Read the register again. Answering `true`, it was read and the form is still needed: nothing was saved. */
  onInDoubt: () => void | Promise<boolean | void>;
  /** The person no longer sells in `branch`: opening its register again can never work, so the caller says it. */
  onBranchRefused?: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState("");
  const [said, setSaid] = useState<Said>(null);
  const [saving, setSaving] = useState(false);
  const shiftId = useRef<string | null>(null);
  const open = useMutation(openRegisterMutation);
  const amountId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const openingAmount = amountOf(typed);
    if (openingAmount === null) { setSaid({ kind: "invalid_amount" }); return; }
    setSaid(null);
    setSaving(true);
    try {
      const { shift } = await open.mutateAsync({ intent: "open", shiftId: shiftId.current ??= crypto.randomUUID(), openingAmount, ...branch ? { branchId: branch.id } : {} });
      setSaving(false);
      onOpened(shift);
    } catch (error) {
      setSaving(false);
      await refused(registerRefusal(error));
    }
  }

  async function refused(refusal: RegisterRefusal) {
    if (refusal.kind === "refused") {
      const { error } = refusal;
      if (error.code === "SHIFT_ALREADY_OPEN") { setSaid({ kind: "already_open", details: error }); onAlreadyOpen?.(error); return; }
      if (error.code === "BRANCH_NOT_ALLOWED" && onBranchRefused) { onBranchRefused(); return; }
      // A shift that was already closed never opens again: the next attempt is a new shift.
      if (error.code === "SHIFT_ALREADY_CLOSED") { shiftId.current = null; setSaid({ kind: "shift_closed" }); return; }
      setSaid({ kind: error.code === "INVALID_AMOUNT" ? "invalid_amount" : "not_sent" });
      return;
    }
    setSaid(refusal);
    if (refusal.kind !== "in_doubt") return;
    setSaving(true);
    const verified = await onInDoubt();
    setSaving(false);
    // Opening again repeats the same shift id, so it is safe when the register could not be read.
    setSaid({ kind: verified ? "not_sent" : "unverified" });
  }

  return <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
    <h2 className="text-lg font-semibold">{t("cashRegister.open.title")}</h2>
    {said?.kind === "already_open" && <Alert><AlertDescription>{t("cashRegister.open.alreadyOpen", { name: personNameText(t, said.details.openedByName),
      time: timeOf(said.details.openedAt, i18n.language), amount: money(said.details.openingAmount, i18n.language) })}</AlertDescription></Alert>}
    {said?.kind === "refused_access" && <Alert variant="destructive"><AlertDescription>{t(accessRefusalKeys[said.reason])}</AlertDescription></Alert>}
    {(said?.kind === "not_sent" || said?.kind === "in_doubt" || said?.kind === "unverified" || said?.kind === "shift_closed") && <Alert variant="destructive"><AlertDescription>
      {t(said.kind === "not_sent" ? "cashRegister.open.notSent" : said.kind === "in_doubt" ? "cashRegister.open.inDoubt" : said.kind === "unverified" ? "cashRegister.open.unverified"
        : "cashRegister.open.shiftClosed")}</AlertDescription></Alert>}
    <Field invalid={said?.kind === "invalid_amount"}>
      <FieldLabel htmlFor={amountId}>{t("cashRegister.open.amount")}</FieldLabel>
      <Input id={amountId} inputMode="decimal" value={typed} aria-invalid={said?.kind === "invalid_amount" || undefined} onChange={(event) => { setTyped(event.target.value); setSaid(null); }} />
      {said?.kind === "invalid_amount" && <FieldError>{t("cashRegister.open.invalidAmount")}</FieldError>}
    </Field>
    <Button type="submit" className="min-h-control" disabled={saving}>{t(saving ? "cashRegister.open.submitting" : "cashRegister.open.submit")}</Button>
  </form>;
}
