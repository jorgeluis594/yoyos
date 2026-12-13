import { useEffect, useRef, useState } from "react";
import { useFetcher, useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { CustomerDocumentJson, CustomerSummaryJson } from "@shared/contracts/customers";
import { savedCustomerName } from "@core/src/features/orders/presentation/saved-customer-name";
import { billingDocumentTypes, type BillingDocumentType } from "@shared/orders-billing";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { WhatsAppMark } from "@core/app/components/order-buyer-label";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { SuccessToast } from "@core/app/components/ui/toast";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectPortalContainer, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { PhoneField } from "@core/app/components/phone-field";
import { CustomerForm as NewCustomerForm, CustomerSearch, documentText, fetchCustomerSearch, useCustomerSearch, type CustomerFormDraft, type CustomerFormValue } from "@core/src/features/customers/picker-composition";
import { readCancellationOrder } from "@core/src/features/orders/presentation/cancellation-client";
import { currentCustomerData, hasCustomer, type CurrentCustomerJson } from "@core/src/features/orders/presentation/current-customer";
import { checkCustomerForm, customerFormAfterPick, customerFormOf, editTargetOf, holdsCustomer, holdsTarget, type CheckedCustomer, type CustomerForm, type CustomerFormField, type CustomerFormIssue, type CustomerFormIssues, type CustomerLink } from "@core/src/features/orders/presentation/edit-customer-form";
import { fetchOrderCustomer } from "@core/src/features/orders/presentation/order-customer-client";
import type { EditOrderResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import { customerRequired, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import type { SaveChangesResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";

type Order = OrderAggregateResponse;
/** What the dialog says about its last **Guardar**. */
type Said = "notSent" | "doubt" | "changed" | "failed" | null;
/** What a saved edit tells the seller in the toast: the same customer saved, or the order moved to another. */
type Outcome = Readonly<{ kind: "saved" }> | Readonly<{ kind: "assigned"; name: string }>;

const ids: Readonly<Record<CustomerFormField | "documentType", string>> = {
  name: "edit-customer-name", phone: "edit-customer-phone", documentType: "edit-customer-document", number: "edit-customer-number",
  billingName: "edit-customer-billing-name", address: "edit-customer-address",
};
const searchId = "edit-customer-search";

function useIssueText() {
  const { t } = useTranslation();
  return (field: CustomerFormField, issue: CustomerFormIssue, documentType: BillingDocumentType) => {
    switch (issue) {
      case "incomplete": case "incompleteRequired": case "invalidName": case "invalidPhone": return t(`orderView.customer.${issue}`);
      case "required": return t("orderReceipt.dialog.errors.required");
      case "format": return documentType === "tax_id" ? t("orderReceipt.dialog.errors.taxId") : t(`orderReceipt.dialog.errors.${documentType}`);
      case "tooLong": return field === "address" ? t("orderSaved.customer.addressTooLong") : t("orderReceipt.dialog.errors.tooLong");
    }
  };
}

/** The customer the dialog shows in its line. */
type Shown = Readonly<{ name: string; phone: string | null; document: CustomerDocumentJson | null }>;
/** What the dialog shows now: the form, or the search and forms of **Cambiar cliente**. */
type View = Readonly<{ kind: "edit" }> | Readonly<{ kind: "search" }> | Readonly<{ kind: "form"; seed: string }> | Readonly<{ kind: "complete"; picked: CustomerSummaryJson }>;
type Sent = Readonly<{ checked: CheckedCustomer; link: CustomerLink; before: string | null }>;

const shownOf = (customer: CurrentCustomerJson | null): Shown | null => hasCustomer(customer) ? { name: customer.name ?? "", phone: customer.phone, document: customer.document } : null;

const outcomeOf = (sent: Sent, before: string | null): Outcome => {
  if (sent.link.kind === "existing") return sent.link.customerId === before ? { kind: "saved" } : { kind: "assigned", name: sent.link.name };
  return sent.link.kind === "new" ? { kind: "assigned", name: sent.link.name } : { kind: "saved" };
};

type DialogProps = Readonly<{
  order: Order; revision: string; required: boolean; current: CurrentCustomerJson | null;
  onClose: () => void; onSaved: (result: EditOrderResult, outcome: Outcome) => void;
  /** The order was cancelled meanwhile: the dialog closes and the page reloads. */
  onCancelledMeanwhile: () => void;
  /** The order was re-read and holds what was typed: the page reloads it. */
  onSavedElsewhere: (outcome: Outcome) => void;
}>;

/** **Editar cliente**: the customer and the billing data, saved at once and on their own; the page's other edits stay pending. */
function EditCustomerDialog({ order, revision, required, current, onClose, onSaved, onCancelledMeanwhile, onSavedElsewhere }: DialogProps) {
  const { t } = useTranslation();
  const fetcher = useFetcher<SaveChangesResult>();
  const revalidator = useRevalidator();
  const issueText = useIssueText();
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [form, setForm] = useState<CustomerForm>(() => customerFormOf(order));
  const [issues, setIssues] = useState<CustomerFormIssues>({});
  const [said, setSaid] = useState<Said>(null);
  const [link, setLink] = useState<CustomerLink>({ kind: "current" });
  const [shown, setShown] = useState<Shown | null>(() => shownOf(current));
  const [taken, setTaken] = useState<Readonly<{ id: string; name: string }> | null>(null);
  const [view, setView] = useState<View>({ kind: "edit" });
  const [formDraft, setFormDraft] = useState<CustomerFormDraft | null>(null);
  const [searchFocus, setSearchFocus] = useState<"field" | "create" | "none">("none");
  const searchModel = useCustomerSearch();
  const changeButton = useRef<HTMLButtonElement>(null);
  const [changeFocus, setChangeFocus] = useState(0);
  useEffect(() => { if (changeFocus > 0) changeButton.current?.focus(); }, [changeFocus, view.kind]);
  const sent = useRef<Sent | null>(null);
  const handled = useRef<unknown>(null);
  const sending = fetcher.state !== "idle" || said === "doubt";
  const before = hasCustomer(current) ? current.id : null;
  const set = (patch: Partial<CustomerForm>) => setForm(value => ({ ...value, ...patch }));
  // The page's callbacks change on every render; the effects read the latest without starting over.
  const callbacks = useRef({ onSaved, onCancelledMeanwhile, onSavedElsewhere });
  useEffect(() => { callbacks.current = { onSaved, onCancelledMeanwhile, onSavedElsewhere }; });

  // After «cambió mientras lo editabas» the page reloads the order: the dialog shows its current data.
  const [shownOrder, setShownOrder] = useState(order);
  if (said === "changed" && shownOrder !== order) { setShownOrder(order); setForm(customerFormOf(order)); setLink({ kind: "current" }); setShown(shownOf(current)); setTaken(null); }

  // The answer of **Guardar**: what the dialog itself says is set while rendering; the page's callbacks run after it.
  const result = fetcher.state === "idle" ? fetcher.data : undefined;
  const [seen, setSeen] = useState<SaveChangesResult | undefined>(undefined);
  if (result && result !== seen) {
    setSeen(result);
    if ("lost" in result) setSaid(result.lost === "offline" ? "notSent" : "doubt");
    else if ("code" in result && result.code === "ORDER_CHANGED") setSaid("changed");
    else if ("code" in result && result.code === "CUSTOMER_REQUIRED") { setIssues({ name: "incompleteRequired" }); setSaid(null); }
    else if ("code" in result && result.code === "PHONE_BELONGS_TO_OTHER_CUSTOMER" && result.customer) { setTaken({ id: result.customer.id, name: result.customer.name ?? "" }); setSaid(null); }
    else if ("code" in result && result.code !== "ORDER_CANCELLED") setSaid(result.code === "PERSISTENCE_UNAVAILABLE" || result.code === "SERVICE_UNAVAILABLE" ? "notSent" : "failed");
  }
  useEffect(() => {
    if (!result || handled.current === result) return;
    handled.current = result;
    if ("applied" in result) callbacks.current.onSaved(result, sent.current ? outcomeOf(sent.current, before) : { kind: "saved" });
    else if ("code" in result && result.code === "ORDER_CANCELLED") callbacks.current.onCancelledMeanwhile();
    else if ("code" in result && result.code === "ORDER_CHANGED") void revalidator.revalidate();
    else if ("code" in result && result.code === "PHONE_BELONGS_TO_OTHER_CUSTOMER") document.getElementById(ids.phone)?.focus();
  }, [result, revalidator, before]);

  // A lost answer: the order (and, when the customer was assigned, its current customer) is read again; holding what was typed it closes as saved, otherwise the dialog stays with the data.
  useEffect(() => {
    if (said !== "doubt") return;
    let live = true;
    const pending = sent.current;
    void Promise.all([readCancellationOrder(order.id), pending && pending.link.kind !== "current" ? fetchOrderCustomer(order.id) : Promise.resolve(null)]).then(([found, customer]) => {
      if (!live) return;
      const holds = found.success && pending !== null && holdsCustomer(found.data, pending.checked)
        && (pending.link.kind === "current" || (customer !== null && customer.success && holdsTarget(pending.link, pending.before, customer.data?.id ?? null)));
      if (holds && pending) { callbacks.current.onSavedElsewhere(outcomeOf(pending, pending.before)); return; }
      // Not saved, or not readable: the data stays and **Guardar** can be tried again (a change made elsewhere then answers «cambió»).
      setSaid("notSent");
    });
    return () => { live = false; };
  }, [said, order.id]);

  function save(override?: CustomerLink) {
    const checked = checkCustomerForm(form, required);
    if (!checked.success) { setIssues(checked.error.issues); setSaid(null); document.getElementById(ids[Object.keys(checked.error.issues)[0] as CustomerFormField])?.focus(); return; }
    setIssues({}); setSaid(null); setTaken(null);
    const chosen = override ?? link;
    const target = editTargetOf(chosen, checked.data.customer !== null);
    // The choice of «Cambiar a» goes only into the request: a save that is not applied leaves the dialog as it was.
    sent.current = { checked: checked.data, link: target ? chosen : { kind: "current" }, before };
    void fetcher.submit({ operation: "save_changes", customer: { base: revision, value: checked.data.customer, billing: checked.data.billing, ...(target ? { target } : {}) } }, { method: "post", encType: "application/json" });
  }

  const backToForm = () => { setView({ kind: "edit" }); setChangeFocus(count => count + 1); };
  /** A pick or a new customer: «Nombre» and «Celular» take its data; the line shows it. */
  function choose(next: CustomerLink, customer: Shown, patch: Partial<CustomerForm>) {
    setLink(next); setShown(customer); setTaken(null); setFormDraft(null); setIssues({});
    setForm(value => ({ ...value, ...patch }));
    backToForm();
  }
  function pick(summary: CustomerSummaryJson) {
    setFormDraft(null);
    // A customer without phone cannot be the order's buyer: the seller adds name and phone for this order first.
    if (summary.phone === null) { setView({ kind: "complete", picked: summary }); return; }
    const next = customerFormAfterPick(form, { name: summary.name, phone: summary.phone, lastBilling: summary.lastBilling });
    choose({ kind: "existing", customerId: summary.id, name: summary.name }, { name: summary.name, phone: summary.phone, document: summary.document }, next);
  }
  function submitComplete(picked: CustomerSummaryJson, value: CustomerFormValue) {
    const next = customerFormAfterPick(form, { name: value.name, phone: value.phone, lastBilling: picked.lastBilling });
    choose({ kind: "existing", customerId: picked.id, name: picked.name }, { name: picked.name, phone: value.phone, document: picked.document }, next);
  }
  function submitNew(value: CustomerFormValue) {
    choose({ kind: "new", name: value.name, document: value.document }, { name: value.name, phone: value.phone, document: value.document }, { name: value.name, phone: value.phone });
  }
  /** **Usar Carla Ríos**: the conflict only knows the id and the name, so the full customer comes from a search by the value that matched. */
  async function useExisting(found: Readonly<{ id: string; name: string }>, field: "phone" | "document", typed: CustomerFormValue) {
    const query = field === "phone" ? typed.phone : typed.document?.number;
    if (!query) return false;
    const answer = await fetchCustomerSearch(query, new AbortController().signal);
    const summary = answer?.customers.find(candidate => candidate.id === found.id);
    if (!summary) return false;
    pick(summary);
    return true;
  }
  function backToSearch(typed: CustomerFormDraft) {
    setFormDraft(typed);
    setSearchFocus("create");
    setView(shown ? { kind: "search" } : { kind: "edit" });
  }

  const field = (name: CustomerFormField, label: string, control: (props: { id: string; invalid: boolean; describedBy: string | undefined }) => React.ReactNode) => {
    const issue = issues[name];
    const id = ids[name];
    return <Field data-invalid={issue ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {control({ id, invalid: Boolean(issue), describedBy: issue ? `${id}-error` : undefined })}
      {issue && <FieldError id={`${id}-error`}>{issueText(name, issue, form.documentType)}</FieldError>}
    </Field>;
  };
  const text = (name: Exclude<CustomerFormField, "phone">, label: string, value: string, inputMode?: "numeric") => field(name, label, ({ id, invalid, describedBy }) =>
    <Input id={id} value={value} inputMode={inputMode} autoComplete="off" aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={sending}
      onChange={event => set({ [name]: event.target.value })} />);
  const documents = billingDocumentTypes.map(value => ({ value, label: t(`orderSaved.customer.documents.${value}`) }));
  const notice = said === "doubt" ? <p role="status" className="text-sm">{t("orderSaved.customer.doubt")}</p>
    : said && <Alert variant="destructive"><AlertDescription role="alert">{t(`orderSaved.customer.${said}`)}</AlertDescription></Alert>;
  const phoneIssue = issues.phone;
  const phoneDescribedBy = [phoneIssue ? `${ids.phone}-error` : null, taken ? `${ids.phone}-taken` : null].filter(Boolean).join(" ") || undefined;
  const customerLine = shown && [shown.name, shown.document && documentText(t, shown.document), shown.phone && spacedPhone(shown.phone)].filter(Boolean).join(" · ");
  const away = view.kind !== "edit";

  return <Dialog open onOpenChange={open => { if (!open && !sending) onClose(); }}>
    <DialogContent ref={setContent} closeLabel={t("common.close")} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
      onEscapeKeyDown={event => { if (sending || (event.target as HTMLElement | null)?.getAttribute?.("aria-expanded") === "true") event.preventDefault(); }} onInteractOutside={event => { if (sending) event.preventDefault(); }}>
      <SelectPortalContainer.Provider value={content}>
      <DialogHeader><DialogTitle>{t("orderSaved.customer.editTitle")}</DialogTitle>
        <DialogDescription className="sr-only">{t("orderSaved.customer.billingHint")}</DialogDescription></DialogHeader>
      {view.kind === "search" && <div className="grid gap-4">
        <CustomerSearch model={searchModel} id={searchId} initialFocus={searchFocus} onPick={pick} onCreate={seed => setView({ kind: "form", seed })} />
        <Button type="button" variant="outline" className="w-fit" onClick={backToForm}>{t("orderSaved.customer.changeBack")}</Button>
      </div>}
      {view.kind === "form" && <NewCustomerForm mode="new" seedText={view.seed} draft={formDraft ?? undefined} onSubmit={submitNew} onBack={backToSearch} onUseExisting={useExisting} />}
      {view.kind === "complete" && <NewCustomerForm mode="complete" initial={{ name: view.picked.name, document: view.picked.document }}
        onSubmit={value => submitComplete(view.picked, value)} onBack={() => { setSearchFocus("field"); setView({ kind: "search" }); }} />}
      {!away && <form id="edit-customer-form" noValidate className="grid gap-4" onSubmit={event => { event.preventDefault(); if (!sending) save(); }}>
        {notice}
        <section aria-labelledby="edit-customer-heading" className="grid gap-3">
          <h3 id="edit-customer-heading" className="text-sm font-semibold">{t("orderSaved.customer.title")}</h3>
          {shown
            ? <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <p className="min-w-0 text-sm break-words" data-testid="edit-customer-line">{customerLine}</p>
              <Button ref={changeButton} type="button" variant="outline" disabled={sending} onClick={() => { setSearchFocus("field"); setView({ kind: "search" }); }}>{t("customers.card.change")}</Button>
            </div>
            : <CustomerSearch model={searchModel} id={searchId} initialFocus="none" disabled={sending} onPick={pick} onCreate={seed => { setSearchFocus("create"); setView({ kind: "form", seed }); }} />}
        </section>
        {text("name", t("orderView.customer.name"), form.name)}
        {field("phone", t("orderView.customer.phone"), ({ id, invalid, describedBy }) =>
          <PhoneField id={id} value={form.phone} invalid={invalid || taken !== null} describedBy={[describedBy, phoneDescribedBy].filter(Boolean).join(" ") || undefined} disabled={sending}
            onChange={phone => { setTaken(null); set({ phone }); }} />)}
        {taken && <div id={`${ids.phone}-taken`} role="alert" className="flex flex-col items-start gap-2 text-sm text-destructive">
          <p>{t("orderSaved.customer.phoneTaken", { name: taken.name })}</p>
          <Button type="button" variant="outline" disabled={sending} onClick={() => save({ kind: "existing", customerId: taken.id, name: taken.name })}>{t("orderSaved.customer.switchTo", { name: taken.name })}</Button>
        </div>}
        <div className="grid gap-1 border-t pt-4">
          <h3 className="text-sm font-semibold">{t("orderSaved.customer.billingTitle")}</h3>
          <p className="text-sm text-muted-foreground">{t("orderSaved.customer.billingHint")}</p>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-start gap-3">
          <Field><FieldLabel htmlFor={ids.documentType}>{t("orderSaved.customer.documentType")}</FieldLabel>
            <Select items={documents} value={form.documentType} disabled={sending} onValueChange={value => set({ documentType: value as BillingDocumentType })}>
              <SelectTrigger id={ids.documentType}><SelectValue /></SelectTrigger>
              <SelectContent>{documents.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></Field>
          {text("number", t("orderSaved.customer.number"), form.number, form.documentType === "national_id" || form.documentType === "tax_id" ? "numeric" : undefined)}
        </div>
        {text("billingName", t("orderSaved.customer.billingName"), form.billingName)}
        {text("address", t("orderSaved.customer.address"), form.address)}
      </form>}
      {!away && <DialogFooter>
        <Button type="button" variant="outline" disabled={sending} onClick={onClose}>{t("orderSaved.customer.cancel")}</Button>
        <Button type="submit" form="edit-customer-form" disabled={sending}>{t(fetcher.state !== "idle" ? "orderSaved.customer.saving" : "orderSaved.customer.save")}</Button>
      </DialogFooter>}
      </SelectPortalContainer.Provider>
    </DialogContent>
  </Dialog>;
}

type Props = Readonly<{
  state: OrderViewState;
  /** The customer the order is tied to now (the detail loader reads it); `null` for an order without one. */
  current?: CurrentCustomerJson | null;
  /** The customer and billing data were saved: the page takes the saved order and keeps its other edits. */
  onSaved: (result: EditOrderResult) => void;
}>;

/** «Cliente» of a saved order: who bought, their phone and billing data, and **Editar cliente**. */
export function SavedCustomerCard({ state, current: loaded = null, onSaved }: Props) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  const [editing, setEditing] = useState(false);
  const [said, setSaid] = useState<"cancelled" | null>(null);
  const [toast, setToast] = useState<Readonly<{ text: string; key: number }> | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  // A save may change which customer the order has: it is read again, and what the loader gave stays until the loader gives something new.
  const [reread, setReread] = useState<Readonly<{ over: CurrentCustomerJson | null; value: CurrentCustomerJson | null }> | null>(null);
  const current = reread && reread.over === loaded ? reread.value : loaded;
  const orderId = state.loaded?.order.id;
  const readAgain = () => { if (orderId) void fetchOrderCustomer(orderId).then(found => { if (found.success) setReread({ over: loaded, value: found.data }); }); };
  // The dialog keeps focus trapped until it is gone, and gives none back (it has no trigger): focus returns to what opened it once it has unmounted.
  const [returned, setReturned] = useState(0);
  useEffect(() => { if (returned > 0) opener.current?.focus(); }, [returned]);
  const order = state.loaded?.order;
  if (!order || !state.base) return null;
  const phone = order.buyer?.phone?.trim() || null;
  const billing = order.billing ?? null;
  const data = currentCustomerData(order.buyer, current);
  const open = (element: HTMLButtonElement) => { opener.current = element; setSaid(null); setEditing(true); };
  const close = (outcome: Outcome | "cancelled" | null = null) => {
    setEditing(false);
    setSaid(outcome === "cancelled" ? "cancelled" : null);
    if (outcome && outcome !== "cancelled") { setToast(value => ({ text: outcome.kind === "saved" ? t("orderSaved.customer.saved") : t("orderSaved.customer.assigned", { name: outcome.name }), key: (value?.key ?? 0) + 1 })); }
    setReturned(count => count + 1);
  };
  const link = "h-auto px-0 font-normal underline underline-offset-4 md:pointer-fine:min-h-0!";

  return <Card id="order-customer" role="region" aria-labelledby="order-customer-title" className="min-w-0">
    <CardHeader className="flex-row flex-wrap items-center gap-2">
      <CardTitle id="order-customer-title" className="mr-auto flex items-center gap-2">{order.source === "whatsapp" && <WhatsAppMark />}{t("orderSaved.customer.title")}</CardTitle>
      {!order.cancelled && <Button type="button" variant="link" className={link} aria-label={t("orderSaved.customer.editTitle")} onClick={event => open(event.currentTarget)}>{t("orderSaved.customer.edit")}</Button>}
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      {said === "cancelled" && <Alert variant="destructive"><AlertDescription role="alert">{t("orderSaved.customer.cancelledMeanwhile")}</AlertDescription></Alert>}
      <div className="grid gap-0.5 text-sm">
        <p>{savedCustomerName(order, t)}</p>
        {phone && <a href={`tel:${phone}`} className="w-fit text-primary underline underline-offset-4">{spacedPhone(phone)}</a>}
        {data && <p className="text-muted-foreground break-words" data-testid="current-customer">
          {t("orderSaved.customer.current", { data: [data.name, data.phone ? spacedPhone(data.phone) : t("customers.noPhone")].filter(Boolean).join(" · ") })}</p>}
      </div>
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t pt-3.5 text-sm">
        <span className="shrink-0 text-muted-foreground">{t("orderSaved.customer.billing")}</span>
        {billing ? <span className="min-w-0 text-right break-words">{t(`orderSaved.customer.documents.${billing.documentType}`)} {billing.number}
          <span className="block text-muted-foreground">{billing.name}</span></span>
          : !order.cancelled && <Button type="button" variant="link" className={link} onClick={event => open(event.currentTarget)}>{t("orderSaved.customer.addBilling")}</Button>}
      </div>
    </CardContent>
    {editing && <EditCustomerDialog order={order} revision={state.base.customer.revision} required={customerRequired(state)} current={current} onClose={() => close()}
      onSaved={(result, outcome) => { onSaved(result); close(outcome); readAgain(); }}
      onCancelledMeanwhile={() => { close("cancelled"); void revalidator.revalidate(); }}
      onSavedElsewhere={outcome => { close(outcome); readAgain(); void revalidator.revalidate(); }} />}
    {toast && <SuccessToast key={toast.key} open onOpenChange={open => { if (!open) setToast(null); }}>{toast.text}</SuccessToast>}
  </Card>;
}
