import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { salesTimeZone } from "@shared/orders-date";
import { formatCurrency } from "@core/app/format-currency";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { openRegisterRequest, type OpenRegisterOutcome } from "@core/src/features/cash-register/presentation/cash-register-client";
import type { OpenShiftJson, ShiftAlreadyOpenJson } from "@core/src/features/cash-register/presentation/schemas";

type Said = Readonly<{ kind: "invalid_amount" | "not_sent" | "in_doubt" }> | Readonly<{ kind: "already_open"; details: ShiftAlreadyOpenJson }> | null;

/** The amount as typed, with a point or a comma; `null` when it is not zero or more with up to two decimals. */
const amountOf = (typed: string): number | null => /^\d{1,13}([.,]\d{1,2})?$/.test(typed.trim()) ? Number(typed.trim().replace(",", ".")) : null;

/**
 * «La caja está cerrada» with **Abrir caja**. One shift id lives as long as the form, so repeating a lost opening never creates a second shift.
 * The caller decides what replaces the form: it hears of the opened shift, of someone else's and of an answer it has to verify.
 */
export function OpenRegisterForm({ onOpened, onAlreadyOpen, onInDoubt, open = openRegisterRequest }: Readonly<{
  onOpened: (shift: OpenShiftJson) => void;
  onAlreadyOpen?: (details: ShiftAlreadyOpenJson) => void;
  onInDoubt?: () => void;
  open?: (input: Readonly<{ shiftId: string; openingAmount: number }>) => Promise<OpenRegisterOutcome>;
}>) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState("");
  const [said, setSaid] = useState<Said>(null);
  const [saving, setSaving] = useState(false);
  const shiftId = useRef<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const openingAmount = amountOf(typed);
    if (openingAmount === null) { setSaid({ kind: "invalid_amount" }); return; }
    setSaid(null);
    setSaving(true);
    const outcome = await open({ shiftId: shiftId.current ??= crypto.randomUUID(), openingAmount });
    setSaving(false);
    if (outcome.kind === "opened") { onOpened(outcome.shift); return; }
    setSaid(outcome);
    if (outcome.kind === "already_open") onAlreadyOpen?.(outcome.details);
    if (outcome.kind === "in_doubt") onInDoubt?.();
  }

  const time = (iso: string) => new Date(iso).toLocaleTimeString(i18n.language === "pt" ? "pt-BR" : "es-PE", { hour: "numeric", minute: "2-digit", timeZone: salesTimeZone });
  return <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
    <h2 className="text-lg font-semibold">{t("cashRegister.open.title")}</h2>
    {said?.kind === "already_open" && <Alert><AlertDescription>{t("cashRegister.open.alreadyOpen", { name: said.details.openedByName, time: time(said.details.openedAt),
      amount: formatCurrency(said.details.openingAmount.amount, said.details.openingAmount.currency, i18n.language) })}</AlertDescription></Alert>}
    {(said?.kind === "not_sent" || said?.kind === "in_doubt") && <Alert variant="destructive"><AlertDescription>{t(said.kind === "not_sent" ? "cashRegister.open.notSent" : "cashRegister.open.inDoubt")}</AlertDescription></Alert>}
    <Field invalid={said?.kind === "invalid_amount"}>
      <FieldLabel>{t("cashRegister.open.amount")}</FieldLabel>
      <Input inputMode="decimal" value={typed} aria-invalid={said?.kind === "invalid_amount" || undefined} onChange={(event) => { setTyped(event.target.value); setSaid(null); }} />
      {said?.kind === "invalid_amount" && <FieldError>{t("cashRegister.open.invalidAmount")}</FieldError>}
    </Field>
    <Button type="submit" className="min-h-control" disabled={saving}>{t(saving ? "cashRegister.open.submitting" : "cashRegister.open.submit")}</Button>
  </form>;
}
