import { useId, useState, type FormEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from "@core/app/components/ui/description-list";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { accessRefusalKeys, type AccessRefusal } from "@core/app/lib/access-refusal";
import { RequestError } from "@core/app/lib/request";
import { closedShiftQuery, closeRegisterMutation, registerRefusal } from "@core/src/features/cash-register/presentation/register-query";
import { amountOf, differenceText, money } from "@core/src/features/cash-register/presentation/register-format";
import type { ClosedShiftJson, MoneyJson, RegisterStateJson } from "@core/src/features/cash-register/presentation/schemas";

type Said = Readonly<{ kind: "not_sent" | "in_doubt" | "unverified" }> | Readonly<{ kind: "changed"; expected: MoneyJson }>
  | Readonly<{ kind: "refused_access"; reason: AccessRefusal }> | null;

/** **Cerrar caja**. The counted amount stays when closing is refused; after a lost answer the shift is read before anything else is offered. */
export function CloseDialog({ shiftId, expected: shown, verify, onClosed, onClosedByOther, onBranchRefused, onClose }: Readonly<{
  shiftId: string; expected: MoneyJson;
  /** Reads the register again, which also refreshes the screen; `null` when it could not be read. */
  verify: () => Promise<RegisterStateJson | null>;
  onClosed: (shift: ClosedShiftJson) => void;
  /** `null` when who closed it is not known. */
  onClosedByOther: (name: string | null) => void;
  onBranchRefused: () => void;
  onClose: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState("");
  const [expected, setExpected] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const [busy, setBusy] = useState(false);
  const counted = amountOf(typed);
  const countedId = useId();
  const queryClient = useQueryClient();
  const close = useMutation(closeRegisterMutation);

  /** Whether the unanswered closing did close. */
  async function check() {
    setBusy(true);
    setSaid({ kind: "in_doubt" });
    let state: RegisterStateJson | null = null;
    try {
      onClosed((await queryClient.fetchQuery(closedShiftQuery(shiftId))).shift);
      return;
    } catch (error) {
      // Only «not found» says the register is worth reading: the shift is still open, or unknown.
      if (error instanceof RequestError && error.status === 404) state = await verify();
    }
    setBusy(false);
    if (!state) setSaid({ kind: "unverified" });
    else if (state.status === "open" && state.shift.id === shiftId) setSaid({ kind: "not_sent" });
    else onClosedByOther(null);
  }

  /** Counts the closings sent: what an earlier one is still reading no longer matters. */
  const sent = useRef(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (said?.kind === "unverified") { await check(); return; }
    if (counted === null) { setInvalid(true); return; }
    setSaid(null);
    setBusy(true);
    const submission = ++sent.current;
    try {
      onClosed((await close.mutateAsync({ intent: "close", shiftId, countedAmount: counted, expectedCash: expected.amount })).shift);
      return;
    } catch (failure) {
      const refusal = registerRefusal(failure);
      if (refusal.kind === "in_doubt") { await check(); return; }
      setBusy(false);
      if (refusal.kind === "not_sent") { setSaid({ kind: "not_sent" }); return; }
      if (refusal.kind === "refused_access") { setSaid({ kind: "refused_access", reason: refusal.reason }); return; }
      const { error } = refusal;
      if (error.code === "BRANCH_NOT_ALLOWED") onBranchRefused();
      else if (error.code === "EXPECTED_CASH_CHANGED") {
        setExpected(error.expectedCash);
        setSaid({ kind: "changed", expected: error.expectedCash });
        // The register read again may find that someone else closed it meanwhile.
        void verify().then((state) => { if (submission === sent.current && state && (state.status !== "open" || state.shift.id !== shiftId)) onClosedByOther(null); });
      }
      else if (error.code === "SHIFT_ALREADY_CLOSED") onClosedByOther(error.closedByName ?? null);
      else if (error.code === "SHIFT_NOT_FOUND") onClosedByOther(null);
      else if (error.code === "INVALID_AMOUNT") setInvalid(true);
      else setSaid({ kind: "not_sent" });
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t("cashRegister.close.title")}</DialogTitle>
        <DialogDescription>{t("cashRegister.close.hint")}</DialogDescription>
      </DialogHeader>
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {said && <Alert variant={said.kind === "changed" ? "warning" : "destructive"}><AlertDescription>{said.kind === "changed"
          ? t("cashRegister.close.changed", { amount: money(said.expected, i18n.language) })
          : said.kind === "refused_access" ? t(accessRefusalKeys[said.reason]) : t(said.kind === "not_sent" ? "cashRegister.notSent" : said.kind === "in_doubt" ? "cashRegister.inDoubt" : "cashRegister.unverified")}</AlertDescription></Alert>}
        <DescriptionList><DescriptionItem>
          <DescriptionTerm>{t("cashRegister.close.expected")}</DescriptionTerm><DescriptionDetails>{money(expected, i18n.language)}</DescriptionDetails>
        </DescriptionItem></DescriptionList>
        <Field invalid={invalid}>
          <FieldLabel htmlFor={countedId}>{t("cashRegister.close.counted")}</FieldLabel>
          <Input id={countedId} inputMode="decimal" value={typed} aria-invalid={invalid || undefined} onChange={(event) => { setTyped(event.target.value); setInvalid(false); }} />
          {invalid && <FieldError>{t("cashRegister.invalidAmount")}</FieldError>}
        </Field>
        <p role="status" className="min-h-5 font-semibold">{counted === null ? "" : differenceText(t,
          { amount: (Math.round(counted * 100) - Math.round(expected.amount * 100)) / 100, currency: expected.currency }, i18n.language)}</p>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t("cashRegister.close.keep")}</Button>
          <Button type="submit" disabled={busy}>{t(said?.kind === "unverified" ? "cashRegister.verify" : busy ? "cashRegister.close.submitting" : "cashRegister.close.submit")}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
