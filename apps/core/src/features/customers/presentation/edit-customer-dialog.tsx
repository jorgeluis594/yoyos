import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useFetcher, useLocation, useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import { customerEditRequestSchema, type CustomerDetailJson, type CustomerEditRequest, type CustomerEditResult } from "@shared/contracts/customer-detail";
import { customerDocumentSchema, customerDocumentTypes, normalizeDocumentNumber, type CustomerDocumentJson, type CustomerDocumentTypeJson } from "@shared/contracts/customers";
import { internationalPhonePattern } from "@shared/phone";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectPortalContainer, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { SuccessToast } from "@core/app/components/ui/toast";
import { PhoneField } from "@core/app/components/phone-field";

/** What the dialog says about its last **Guardar**. */
type Said = "notSent" | "doubt" | "changed" | "missing" | "saved" | null;
type Issue = "nameRequired" | "nameTooLong" | "phoneInvalid" | "numberNationalId" | "numberLetters" | "identifierRequired";
type Issues = Partial<Record<"name" | "phone" | "number" | "identifier", Issue>>;
type Owner = Readonly<{ id: string; name: string }>;
type Taken = Readonly<{ phoneOwner: Owner | null; documentOwner: Owner | null }>;
type Answer = CustomerEditResult | Readonly<{ lost: "offline" | "in-doubt" }>;
/** What the seller typed, as the customer would hold it. */
type Typed = Readonly<{ name: string; phone: string | null; document: CustomerDocumentJson | null }>;

const maxName = 120;

type Form = Readonly<{ name: string; phone: string; type: CustomerDocumentTypeJson; number: string }>;
const formOf = (customer: CustomerDetailJson): Form => ({ name: customer.name, phone: customer.phone ?? "", type: customer.document?.type ?? "national_id", number: customer.document?.number ?? "" });
const sameDocument = (a: CustomerDocumentJson | null, b: CustomerDocumentJson | null) => a === null || b === null ? a === b : a.type === b.type && a.number === b.number;
const holds = (customer: CustomerDetailJson, typed: Typed) => customer.name === typed.name && customer.phone === typed.phone && sameDocument(customer.document, typed.document);

/** What **Guardar** sends: only what differs from the customer the dialog opened with. */
function requestOf(base: CustomerDetailJson, typed: Typed): CustomerEditRequest {
  return customerEditRequestSchema.parse({
    revision: base.revision,
    ...typed.name === base.name ? {} : { name: typed.name },
    ...typed.phone === base.phone ? {} : { phone: typed.phone },
    ...sameDocument(typed.document, base.document) ? {} : { document: typed.document },
  });
}

function check(form: Form): Readonly<{ typed: Typed | null; issues: Issues }> {
  const issues: { -readonly [K in keyof Issues]: Issues[K] } = {};
  const name = form.name.trim();
  if (name === "") issues.name = "nameRequired";
  else if (name.length > maxName) issues.name = "nameTooLong";
  const phone = form.phone === "" ? null : form.phone;
  if (phone !== null && !internationalPhonePattern.test(phone)) issues.phone = "phoneInvalid";
  const number = normalizeDocumentNumber(form.number);
  const document = number === "" ? null : customerDocumentSchema.safeParse({ type: form.type, number });
  if (document && !document.success) issues.number = form.type === "national_id" ? "numberNationalId" : "numberLetters";
  const typedDocument = document?.success ? document.data : null;
  if (Object.keys(issues).length === 0 && phone === null && typedDocument === null) issues.identifier = "identifierRequired";
  return Object.keys(issues).length > 0 ? { typed: null, issues } : { typed: { name, phone, document: typedDocument }, issues };
}

type DialogProps = Readonly<{
  customer: CustomerDetailJson;
  reload: Readonly<{ token: unknown; failed: boolean }>;
  customersPath: string;
  onClose: () => void;
  onSaved: () => void;
}>;

function EditDialog({ customer, reload, customersPath, onClose, onSaved }: DialogProps) {
  const { t } = useTranslation();
  const base = useId();
  const ids = { name: `${base}-name`, phone: `${base}-phone`, type: `${base}-type`, number: `${base}-number`, form: `${base}-form` };
  const fetcher = useFetcher<Answer>();
  const revalidator = useRevalidator();
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  // The customer the dialog edits: what the page loaded, or what a concurrent change left.
  const [current, setCurrent] = useState(customer);
  const [form, setForm] = useState<Form>(() => formOf(customer));
  const [issues, setIssues] = useState<Issues>({});
  const [taken, setTaken] = useState<Taken | null>(null);
  const [said, setSaid] = useState<Said>(null);
  const [focus, setFocus] = useState<Readonly<{ id: string; count: number }> | null>(null);
  const [sent, setSent] = useState<Typed | null>(null);
  // The detail loader's answer the check waits to see replaced; `requested` makes sure each check reads once.
  const [checking, setChecking] = useState<Readonly<{ token: unknown }> | null>(null);
  const requested = useRef<unknown>(null);
  const handled = useRef<unknown>(null);
  const callbacks = useRef({ onSaved });
  useEffect(() => { callbacks.current = { onSaved }; });
  const saving = fetcher.state !== "idle";
  const sending = saving || said === "doubt";
  const set = (patch: Partial<Form>) => { setForm((value) => ({ ...value, ...patch })); setTaken(null); setSaid((value) => value === "doubt" ? value : null); };

  useEffect(() => { if (focus) document.getElementById(focus.id)?.focus(); }, [focus]);
  const focusOn = (id: string) => setFocus((value) => ({ id, count: (value?.count ?? 0) + 1 }));

  // The answer of **Guardar**: what the dialog itself says is set while rendering; the page's side effects run after it.
  const result = fetcher.state === "idle" ? fetcher.data : undefined;
  const [seen, setSeen] = useState<Answer | undefined>(undefined);
  if (result && result !== seen) {
    setSeen(result);
    if ("lost" in result) {
      if (result.lost === "offline") setSaid("notSent");
      else { setSaid("doubt"); setChecking({ token: reload.token }); }
    } else switch (result.kind) {
      case "saved": setSaid("saved"); break;
      case "changed": setCurrent(result.customer); setForm(formOf(result.customer)); setIssues({}); setTaken(null); setSaid("changed"); break;
      case "taken": setTaken(result); setIssues({}); setSaid(null); focusOn(result.phoneOwner ? ids.phone : ids.number); break;
      case "invalid": {
        const next: Issues = {};
        if (result.fields.includes("name")) next.name = "nameRequired";
        if (result.fields.includes("phone")) next.phone = "phoneInvalid";
        if (result.fields.includes("document")) next.number = form.type === "national_id" ? "numberNationalId" : "numberLetters";
        if (result.fields.includes("identifier")) next.identifier = "identifierRequired";
        setIssues(next); setSaid(Object.keys(next).length === 0 ? "notSent" : null);
        const first = next.name ? ids.name : next.phone || next.identifier ? ids.phone : next.number ? ids.number : null;
        if (first) focusOn(first);
        break;
      }
      case "not_found": setSaid("missing"); break;
      case "unavailable": setSaid("notSent"); break;
    }
  }
  // A lost answer: the detail loader is read again and compared with what was sent; holding it the dialog closes as saved, otherwise (or when the read fails) it stays open.
  if (checking && reload.token !== checking.token) {
    setChecking(null);
    setSaid(!reload.failed && sent && holds(customer, sent) ? "saved" : "notSent");
  }
  useEffect(() => { if (said === "saved") callbacks.current.onSaved(); }, [said]);
  useEffect(() => {
    if (!result || handled.current === result || "lost" in result || result.kind !== "changed") return;
    handled.current = result;
    void revalidator.revalidate();
  }, [result, revalidator]);
  useEffect(() => {
    if (!checking || requested.current === checking) return;
    requested.current = checking;
    void revalidator.revalidate();
  }, [checking, revalidator]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const checked = check(form);
    setIssues(checked.issues);
    setTaken(null);
    if (!checked.typed) {
      const first = checked.issues.name ? ids.name : checked.issues.phone || checked.issues.identifier ? ids.phone : ids.number;
      focusOn(first);
      return;
    }
    setSaid(null);
    setSent(checked.typed);
    void fetcher.submit(requestOf(current, checked.typed), { method: "post", encType: "application/json" });
  }

  const documentItems = customerDocumentTypes.map((value) => ({ value, label: t(`customers.documentTypes.${value}`) }));
  const issueText = (issue: Issue) => issue === "identifierRequired" ? t("customersSection.edit.identifierRequired") : t(`customers.form.${issue}`);
  const ownerLink = (owner: Owner) => <Button asChild variant="link" size="inline" className="w-fit">
    <a href={`${customersPath}/${owner.id}`} target="_blank" rel="noreferrer" aria-label={t("customersSection.edit.viewOwnerLabel", { name: owner.name })}>{t("customersSection.edit.viewOwner", { name: owner.name })}</a></Button>;
  const phoneTaken = taken?.phoneOwner ?? null;
  const documentTaken = taken?.documentOwner ?? null;
  const describe = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ") || undefined;
  const notice = said === "doubt" ? <Alert><AlertDescription role="status">{t("customersSection.edit.doubt")}</AlertDescription></Alert>
    : said && <Alert variant="destructive"><AlertDescription role="alert">{said === "changed" ? t("customersSection.edit.changed") : said === "missing" ? t("customersSection.edit.missing") : t("customersSection.edit.notSaved")}</AlertDescription></Alert>;

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent ref={setContent} closeLabel={t("common.close")} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
      <SelectPortalContainer.Provider value={content}>
        <DialogHeader><DialogTitle>{t("customersSection.edit.title")}</DialogTitle><DialogDescription>{t("customersSection.edit.hint")}</DialogDescription></DialogHeader>
        <form id={ids.form} noValidate className="grid gap-4" onSubmit={submit}>
          {notice}
          <Field data-invalid={issues.name ? true : undefined}>
            <FieldLabel htmlFor={ids.name}>{t("customersSection.edit.name")}</FieldLabel>
            <Input id={ids.name} autoComplete="off" value={form.name} disabled={sending} aria-invalid={issues.name ? true : undefined} aria-describedby={issues.name ? `${ids.name}-error` : undefined}
              onChange={(event) => set({ name: event.target.value })} />
            {issues.name && <FieldError id={`${ids.name}-error`}>{issueText(issues.name)}</FieldError>}
          </Field>
          <Field data-invalid={issues.phone || issues.identifier || phoneTaken ? true : undefined}>
            <FieldLabel htmlFor={ids.phone}>{t("customersSection.edit.phone")}</FieldLabel>
            <PhoneField id={ids.phone} value={form.phone} disabled={sending} invalid={Boolean(issues.phone || issues.identifier || phoneTaken)}
              describedBy={describe(issues.phone && `${ids.phone}-error`, issues.identifier && `${base}-identifier`, phoneTaken && `${ids.phone}-taken`)} onChange={(phone) => set({ phone })} />
            {issues.phone && <FieldError id={`${ids.phone}-error`}>{issueText(issues.phone)}</FieldError>}
            {phoneTaken && <div id={`${ids.phone}-taken`} className="flex flex-col items-start gap-1">
              <FieldError>{t("customersSection.edit.phoneTaken", { name: phoneTaken.name })}</FieldError>{ownerLink(phoneTaken)}</div>}
          </Field>
          <FieldSet className="gap-2">
            <FieldLegend variant="label" className="mb-2">{t("customersSection.edit.document")}</FieldLegend>
            <div className="flex min-w-0 gap-2">
              <Select items={documentItems} value={form.type} disabled={sending} onValueChange={(value) => { if (value) set({ type: value as CustomerDocumentTypeJson }); }}>
                <SelectTrigger id={ids.type} aria-label={t("customersSection.edit.documentType")} className="w-[11rem] shrink-0"><SelectValue /></SelectTrigger>
                <SelectContent>{documentItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
              </Select>
              <Input id={ids.number} className="min-w-0 flex-1" autoComplete="off" aria-label={t("customersSection.edit.number")} value={form.number} disabled={sending}
                aria-invalid={issues.number || issues.identifier || documentTaken ? true : undefined}
                aria-describedby={describe(issues.number && `${ids.number}-error`, issues.identifier && `${base}-identifier`, documentTaken && `${ids.number}-taken`)}
                onChange={(event) => set({ number: event.target.value })} />
            </div>
            {issues.number && <FieldError id={`${ids.number}-error`}>{issueText(issues.number)}</FieldError>}
            {documentTaken && <div id={`${ids.number}-taken`} className="flex flex-col items-start gap-1">
              <FieldError>{t("customersSection.edit.documentTaken", { name: documentTaken.name })}</FieldError>{ownerLink(documentTaken)}</div>}
            {issues.identifier && <FieldError id={`${base}-identifier`}>{issueText(issues.identifier)}</FieldError>}
          </FieldSet>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("customersSection.edit.cancel")}</Button>
          <Button type="submit" form={ids.form} disabled={sending}>{t(saving ? "customersSection.edit.saving" : "customersSection.edit.save")}</Button>
        </DialogFooter>
      </SelectPortalContainer.Provider>
    </DialogContent>
  </Dialog>;
}

type Props = Readonly<{
  customer: CustomerDetailJson;
  /** What the detail loader last answered: its identity changes with every read, and `failed` says that read got no answer. */
  reload: Readonly<{ token: unknown; failed: boolean }>;
}>;

/** **Editar** of «Datos», its dialog and the «Cliente guardado.» toast. Closing returns focus to **Editar**. */
export function EditCustomer({ customer, reload }: Props) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [editing, setEditing] = useState(false);
  const [toast, setToast] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  // The dialog keeps focus trapped until it is gone and gives none back (it has no trigger): focus returns to **Editar** once it has unmounted.
  const [returned, setReturned] = useState(0);
  useEffect(() => { if (returned > 0) opener.current?.focus(); }, [returned]);
  const close = (saved: boolean) => {
    setEditing(false);
    if (saved) setToast((value) => (value ?? 0) + 1);
    setReturned((count) => count + 1);
  };
  // The detail lives at `…/customers/:id`: the owners of a taken phone or document open at `…/customers/:otherId`.
  const customersPath = pathname.replace(/\/[^/]+\/?$/, "");
  return <>
    <Button ref={opener} type="button" variant="link" size="inline" aria-label={t("customersSection.edit.actionLabel")} onClick={() => setEditing(true)}>{t("customersSection.edit.action")}</Button>
    {editing && <EditDialog customer={customer} reload={reload} customersPath={customersPath} onClose={() => close(false)} onSaved={() => close(true)} />}
    {toast !== null && <SuccessToast key={toast} open onOpenChange={(open) => { if (!open) setToast(null); }}>{t("customersSection.edit.saved")}</SuccessToast>}
  </>;
}
