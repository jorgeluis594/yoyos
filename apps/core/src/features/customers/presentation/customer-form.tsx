import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { isCancelledError, useQueryClient } from "@tanstack/react-query";
import { customerConflictsResponseSchema, customerDocumentSchema, customerDocumentTypes, normalizeDocumentNumber, placeSearchText, type CustomerDocumentJson, type CustomerDocumentTypeJson } from "@shared/contracts/customers";
import { newOrderCustomerSchema } from "@shared/contracts/orders";
import { defaultPhoneCountry, joinPhone } from "@shared/phone";
import { Button } from "@core/app/components/ui/button";
import { Alert, AlertAction, AlertTitle } from "@core/app/components/ui/alert";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { PhoneField } from "@core/app/components/phone-field";
import { jsonBody, requestJson } from "@core/app/lib/request";

export type CustomerFormValue = Readonly<{ name: string; phone: string; document: CustomerDocumentJson | null }>;
type Existing = Readonly<{ id: string; name: string }>;
type FormField = "name" | "phone" | "number";
type Issue = "nameRequired" | "nameTooLong" | "phoneInvalid" | "numberNationalId" | "numberLetters";

/** What the seller typed in the form, so a form that was left can reopen as it was. */
export type CustomerFormDraft = Readonly<{ name: string; phone: string; type: CustomerDocumentTypeJson; number: string }>;

export type CustomerFormProps = Readonly<{
  /** «Nuevo cliente», or «Completar cliente» for a picked customer without phone: it keeps the document and checks no duplicate. */
  mode: "new" | "complete";
  /** What was typed in the search: it goes to «Número» as DNI or to «Celular» when it fits. */
  seedText?: string;
  /** «Completar cliente»: the customer's name and document as they are. */
  initial?: Readonly<{ name: string; document: CustomerDocumentJson | null }>;
  onSubmit: (value: CustomerFormValue) => void;
  /** What to start from instead of the seed: the form as the seller left it. */
  draft?: CustomerFormDraft;
  /** **Volver a buscar**: hands back what was typed so the parent can reopen the form with it. */
  onBack: (draft: CustomerFormDraft) => void;
  /** **Usar Carla Ríos**: resolves true when the customer was picked; false keeps the form open. */
  onUseExisting?: (customer: Existing, field: "phone" | "document", form: CustomerFormValue) => Promise<boolean>;
}>;

const conflictsKey = ["customers", "conflicts"];

const ids = (base: string) => ({ name: `${base}-name`, phone: `${base}-phone`, type: `${base}-document-type`, number: `${base}-number` });

function documentOf(type: CustomerDocumentTypeJson, text: string): Readonly<{ document: CustomerDocumentJson | null; issue: Issue | null }> {
  const number = normalizeDocumentNumber(text);
  if (number === "") return { document: null, issue: null };
  const parsed = customerDocumentSchema.safeParse({ type, number });
  if (parsed.success) return { document: parsed.data, issue: null };
  return { document: null, issue: type === "national_id" ? "numberNationalId" : "numberLetters" };
}

/** «Nuevo cliente» and «Completar cliente»: name, phone and an optional personal document, with the online duplicate check on **Usar cliente**. */
export function CustomerForm({ mode, seedText = "", initial, draft, onSubmit, onBack, onUseExisting }: CustomerFormProps) {
  const { t } = useTranslation();
  const base = useId();
  const fieldIds = ids(base);
  const placed = mode === "new" ? placeSearchText(seedText, defaultPhoneCountry) : null;
  const [name, setName] = useState(draft?.name ?? initial?.name ?? "");
  const [phone, setPhone] = useState(draft?.phone ?? (placed?.field === "phone" ? joinPhone(defaultPhoneCountry, placed.value) : ""));
  const [type, setType] = useState<CustomerDocumentTypeJson>(draft?.type ?? initial?.document?.type ?? "national_id");
  const [number, setNumber] = useState(draft?.number ?? (placed?.field === "document" ? placed.value : ""));
  const [issues, setIssues] = useState<Partial<Record<FormField, Issue>>>({});
  const [existing, setExisting] = useState<Readonly<{ customer: Existing; field: "phone" | "document" }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const queryClient = useQueryClient();
  const useButton = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const cancelCheck = () => void queryClient.cancelQueries({ queryKey: conflictsKey });
  useEffect(() => { title.current?.focus(); return cancelCheck; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (existing) useButton.current?.focus(); }, [existing]);
  const edit = <T,>(set: (value: T) => void) => (value: T) => { cancelCheck(); setBusy(false); setExisting(null); setFailed(false); set(value); };

  const idOf = (field: FormField) => field === "number" ? fieldIds.number : fieldIds[field];
  const message = (issue: Issue) => t(`customers.form.${issue}`);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const next: Partial<Record<FormField, Issue>> = {};
    const trimmed = name.trim();
    if (trimmed === "") next.name = "nameRequired";
    else if (!newOrderCustomerSchema.shape.name.safeParse(trimmed).success) next.name = "nameTooLong";
    if (!newOrderCustomerSchema.shape.phone.safeParse(phone).success) next.phone = "phoneInvalid";
    const typed = mode === "new" ? documentOf(type, number) : { document: initial?.document ?? null, issue: null };
    if (typed.issue) next.number = typed.issue;
    setIssues(next);
    const firstInvalid = (["name", "phone", "number"] as const).find((field) => next[field]);
    if (firstInvalid) { document.getElementById(idOf(firstInvalid))?.focus(); return; }
    const value: CustomerFormValue = { name: trimmed, phone, document: typed.document };
    if (mode === "complete" || !onUseExisting) { onSubmit(value); return; }
    setBusy(true);
    let answer = null;
    try {
      answer = await queryClient.fetchQuery({
        queryKey: [...conflictsKey, phone, typed.document],
        queryFn: ({ signal }) => requestJson("/api/customers/conflicts", customerConflictsResponseSchema, { ...jsonBody("POST", { phone, document: typed.document }), signal }),
      });
    } catch (error) { if (isCancelledError(error)) return; }
    setBusy(false);
    // A check that did not answer lets the sale go on: the customer is resolved when the sale is saved.
    const owner = answer?.byDocument ? { customer: answer.byDocument, field: "document" as const } : answer?.byPhone ? { customer: answer.byPhone, field: "phone" as const } : null;
    if (!owner) { onSubmit(value); return; }
    setExisting(owner);
  }

  async function chooseExisting() {
    if (!existing || !onUseExisting) return;
    const value: CustomerFormValue = { name: name.trim(), phone, document: documentOf(type, number).document };
    setBusy(true);
    const picked = await onUseExisting(existing.customer, existing.field, value);
    setBusy(false);
    if (!picked) setFailed(true);
  }

  const documentItems = customerDocumentTypes.map((value) => ({ value, label: t(`customers.documentTypes.${value}`) }));
  const heading = t(mode === "new" ? "customers.form.title" : "customers.form.titleComplete");
  return <form noValidate onSubmit={submit} aria-labelledby={`${base}-title`} className="flex min-w-0 flex-col gap-4">
    <h3 id={`${base}-title`} ref={title} tabIndex={-1} className="text-base font-medium outline-none">{heading}</h3>
    {mode === "complete" && <FieldDescription>{t("customers.form.completeNote")}</FieldDescription>}
    <Field data-invalid={Boolean(issues.name)}>
      <FieldLabel htmlFor={fieldIds.name}>{t("customers.form.name")}</FieldLabel>
      <Input id={fieldIds.name} autoComplete="off" value={name} aria-invalid={Boolean(issues.name)} aria-describedby={issues.name ? `${fieldIds.name}-error` : undefined} onChange={(event) => edit(setName)(event.target.value)} />
      {issues.name && <FieldError id={`${fieldIds.name}-error`}>{message(issues.name)}</FieldError>}
    </Field>
    <Field data-invalid={Boolean(issues.phone) || existing?.field === "phone"}>
      <FieldLabel htmlFor={fieldIds.phone}>{t("customers.form.phone")}</FieldLabel>
      <PhoneField id={fieldIds.phone} value={phone} invalid={Boolean(issues.phone) || existing?.field === "phone"} onChange={edit(setPhone)}
        describedBy={[issues.phone ? `${fieldIds.phone}-error` : null, existing?.field === "phone" ? `${base}-existing` : null].filter(Boolean).join(" ") || undefined} />
      {issues.phone && <FieldError id={`${fieldIds.phone}-error`}>{message(issues.phone)}</FieldError>}
    </Field>
    {mode === "new" && <FieldSet className="gap-2">
      <FieldLegend variant="label" className="mb-2">{t("customers.form.document")}</FieldLegend>
      <div className="flex min-w-0 gap-2">
        <Select items={documentItems} value={type} onValueChange={(value) => { if (value) edit(setType)(value as CustomerDocumentTypeJson); }}>
          <SelectTrigger id={fieldIds.type} aria-label={t("customers.form.documentType")} className="w-[11rem] shrink-0"><SelectValue /></SelectTrigger>
          <SelectContent>{documentItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
        </Select>
        <Input id={fieldIds.number} className="min-w-0 flex-1" autoComplete="off" aria-label={t("customers.form.number")} value={number} aria-invalid={Boolean(issues.number) || existing?.field === "document"}
          aria-describedby={[issues.number ? `${fieldIds.number}-error` : null, existing?.field === "document" ? `${base}-existing` : null].filter(Boolean).join(" ") || undefined}
          onChange={(event) => edit(setNumber)(event.target.value)} />
      </div>
      {issues.number && <FieldError id={`${fieldIds.number}-error`}>{message(issues.number)}</FieldError>}
    </FieldSet>}
    {existing && <Alert id={`${base}-existing`}>
      <AlertTitle>{t(existing.field === "phone" ? "customers.form.existsPhone" : "customers.form.existsDocument", { name: existing.customer.name })}</AlertTitle>
      <AlertAction placement="below"><Button ref={useButton} type="button" variant="outline" className="min-h-control max-md:min-h-touch" disabled={busy} onClick={() => void chooseExisting()}>{t("customers.form.useExisting", { name: existing.customer.name })}</Button></AlertAction>
      {failed && <FieldError className="mt-2">{t("customers.form.useExistingFailed", { name: existing.customer.name })}</FieldError>}
    </Alert>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" className="min-h-control max-md:min-h-touch" disabled={busy}>{t("customers.form.submit")}</Button>
      <Button type="button" variant="outline" className="min-h-control max-md:min-h-touch" onClick={() => onBack({ name, phone, type, number })}>{t("customers.form.back")}</Button>
    </div>
  </form>;
}
