import { useEffect, useRef, useState } from "react";
import { useFetcher, useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { billingDocumentTypes, type BillingDocumentType } from "@shared/orders-billing";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectPortalContainer, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { PhoneField } from "@core/app/components/phone-field";
import { readCancellationOrder } from "@core/src/features/orders/presentation/cancellation-client";
import { checkCustomerForm, customerFormOf, holdsCustomer, type CheckedCustomer, type CustomerForm, type CustomerFormField, type CustomerFormIssue, type CustomerFormIssues } from "@core/src/features/orders/presentation/edit-customer-form";
import type { EditOrderResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import { customerRequired, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import type { SaveChangesResult } from "@core/src/features/orders/presentation/save-changes-outcome";
import { spacedPhone } from "@core/src/features/orders/presentation/spaced-phone";

type Order = OrderAggregateResponse;
/** What the dialog says about its last **Guardar**. */
type Said = "notSent" | "doubt" | "changed" | "failed" | null;

const ids: Readonly<Record<CustomerFormField | "documentType", string>> = {
  name: "edit-customer-name", phone: "edit-customer-phone", documentType: "edit-customer-document", number: "edit-customer-number",
  billingName: "edit-customer-billing-name", address: "edit-customer-address",
};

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

type DialogProps = Readonly<{
  order: Order; revision: string; required: boolean;
  onClose: () => void; onSaved: (result: EditOrderResult) => void;
  /** The order was cancelled meanwhile: the dialog closes and the page reloads. */
  onCancelledMeanwhile: () => void;
  /** The order was re-read and holds what was typed: the page reloads it. */
  onSavedElsewhere: () => void;
}>;

/** **Editar cliente**: the customer and the billing data, saved at once and on their own; the page's other edits stay pending. */
function EditCustomerDialog({ order, revision, required, onClose, onSaved, onCancelledMeanwhile, onSavedElsewhere }: DialogProps) {
  const { t } = useTranslation();
  const fetcher = useFetcher<SaveChangesResult>();
  const revalidator = useRevalidator();
  const issueText = useIssueText();
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [form, setForm] = useState<CustomerForm>(() => customerFormOf(order));
  const [issues, setIssues] = useState<CustomerFormIssues>({});
  const [said, setSaid] = useState<Said>(null);
  const sent = useRef<CheckedCustomer | null>(null);
  const handled = useRef<unknown>(null);
  const sending = fetcher.state !== "idle" || said === "doubt";
  const set = (patch: Partial<CustomerForm>) => setForm(current => ({ ...current, ...patch }));
  // The page's callbacks change on every render; the effects read the latest without starting over.
  const callbacks = useRef({ onSaved, onCancelledMeanwhile, onSavedElsewhere });
  useEffect(() => { callbacks.current = { onSaved, onCancelledMeanwhile, onSavedElsewhere }; });

  // After «cambió mientras lo editabas» the page reloads the order: the dialog shows its current data.
  const [shownOrder, setShownOrder] = useState(order);
  if (said === "changed" && shownOrder !== order) { setShownOrder(order); setForm(customerFormOf(order)); }

  // The answer of **Guardar**: what the dialog itself says is set while rendering; the page's callbacks run after it.
  const result = fetcher.state === "idle" ? fetcher.data : undefined;
  const [seen, setSeen] = useState<SaveChangesResult | undefined>(undefined);
  if (result && result !== seen) {
    setSeen(result);
    if ("lost" in result) setSaid(result.lost === "offline" ? "notSent" : "doubt");
    else if ("code" in result && result.code === "ORDER_CHANGED") setSaid("changed");
    else if ("code" in result && result.code === "CUSTOMER_REQUIRED") { setIssues({ name: "incompleteRequired" }); setSaid(null); }
    else if ("code" in result && result.code !== "ORDER_CANCELLED") setSaid(result.code === "PERSISTENCE_UNAVAILABLE" || result.code === "SERVICE_UNAVAILABLE" ? "notSent" : "failed");
  }
  useEffect(() => {
    if (!result || handled.current === result) return;
    handled.current = result;
    if ("applied" in result) callbacks.current.onSaved(result);
    else if ("code" in result && result.code === "ORDER_CANCELLED") callbacks.current.onCancelledMeanwhile();
    else if ("code" in result && result.code === "ORDER_CHANGED") void revalidator.revalidate();
  }, [result, revalidator]);

  // A lost answer: the order is read again; holding what was typed it closes as saved, otherwise the dialog stays with the data.
  useEffect(() => {
    if (said !== "doubt") return;
    let current = true;
    void readCancellationOrder(order.id).then(found => {
      if (!current) return;
      if (found.success && sent.current && holdsCustomer(found.data, sent.current)) { callbacks.current.onSavedElsewhere(); return; }
      // Not saved, or not readable: the data stays and **Guardar** can be tried again (a change made elsewhere then answers «cambió»).
      setSaid("notSent");
    });
    return () => { current = false; };
  }, [said, order.id]);

  function save() {
    const checked = checkCustomerForm(form, required);
    if (!checked.success) { setIssues(checked.error.issues); setSaid(null); document.getElementById(ids[Object.keys(checked.error.issues)[0] as CustomerFormField])?.focus(); return; }
    setIssues({}); setSaid(null);
    sent.current = checked.data;
    void fetcher.submit({ operation: "save_changes", customer: { base: revision, value: checked.data.customer, billing: checked.data.billing } }, { method: "post", encType: "application/json" });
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

  return <Dialog open onOpenChange={open => { if (!open && !sending) onClose(); }}>
    <DialogContent ref={setContent} closeLabel={t("common.close")} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md" onEscapeKeyDown={event => { if (sending) event.preventDefault(); }} onInteractOutside={event => { if (sending) event.preventDefault(); }}>
      <SelectPortalContainer.Provider value={content}>
      <DialogHeader><DialogTitle>{t("orderSaved.customer.editTitle")}</DialogTitle>
        <DialogDescription className="sr-only">{t("orderSaved.customer.billingHint")}</DialogDescription></DialogHeader>
      <form id="edit-customer-form" noValidate className="grid gap-4" onSubmit={event => { event.preventDefault(); if (!sending) save(); }}>
        {notice}
        {text("name", t("orderView.customer.name"), form.name)}
        {field("phone", t("orderView.customer.phone"), ({ id, invalid, describedBy }) =>
          <PhoneField id={id} value={form.phone} invalid={invalid} describedBy={describedBy} disabled={sending} onChange={phone => set({ phone })} />)}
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
      </form>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={sending} onClick={onClose}>{t("orderSaved.customer.cancel")}</Button>
        <Button type="submit" form="edit-customer-form" disabled={sending}>{t(fetcher.state !== "idle" ? "orderSaved.customer.saving" : "orderSaved.customer.save")}</Button>
      </DialogFooter>
      </SelectPortalContainer.Provider>
    </DialogContent>
  </Dialog>;
}

type Props = Readonly<{
  state: OrderViewState;
  /** The customer and billing data were saved: the page takes the saved order and keeps its other edits. */
  onSaved: (result: EditOrderResult) => void;
}>;

/** «Cliente» of a saved order: who bought, their phone and billing data, and **Editar cliente**. */
export function SavedCustomerCard({ state, onSaved }: Props) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  const [editing, setEditing] = useState(false);
  const [said, setSaid] = useState<"saved" | "cancelled" | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const order = state.loaded?.order;
  if (!order || !state.base) return null;
  const name = order.buyer?.name?.trim() || null;
  const phone = order.buyer?.phone?.trim() || null;
  const billing = order.billing ?? null;
  const open = (element: HTMLButtonElement) => { opener.current = element; setSaid(null); setEditing(true); };
  const close = (outcome: typeof said = null) => { setEditing(false); setSaid(outcome); opener.current?.focus(); };
  const link = "h-auto px-0 font-normal underline underline-offset-4 md:pointer-fine:min-h-0!";

  return <Card id="order-customer" role="region" aria-labelledby="order-customer-title" className="min-w-0">
    <CardHeader className="flex-row flex-wrap items-center gap-2">
      <CardTitle id="order-customer-title" className="mr-auto">{t("orderSaved.customer.title")}</CardTitle>
      {!order.cancelled && <Button type="button" variant="link" className={link} aria-label={t("orderSaved.customer.editTitle")} onClick={event => open(event.currentTarget)}>{t("orderSaved.customer.edit")}</Button>}
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      {said === "saved" && <p role="status" className="text-sm text-[var(--success)]">{t("orderSaved.customer.saved")}</p>}
      {said === "cancelled" && <Alert variant="destructive"><AlertDescription role="alert">{t("orderSaved.customer.cancelledMeanwhile")}</AlertDescription></Alert>}
      <div className="grid gap-0.5 text-sm">
        <p>{name ?? t(order.source === "whatsapp" && phone ? "orderSaved.header.whatsappCustomer" : "orderSaved.header.generalPublic")}</p>
        {phone && <a href={`tel:${phone}`} className="w-fit text-primary underline underline-offset-4">{spacedPhone(phone)}</a>}
      </div>
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t pt-3.5 text-sm">
        <span className="shrink-0 text-muted-foreground">{t("orderSaved.customer.billing")}</span>
        {billing ? <span className="min-w-0 text-right break-words">{t(`orderSaved.customer.documents.${billing.documentType}`)} {billing.number}
          <span className="block text-muted-foreground">{billing.name}</span></span>
          : !order.cancelled && <Button type="button" variant="link" className={link} onClick={event => open(event.currentTarget)}>{t("orderSaved.customer.addBilling")}</Button>}
      </div>
    </CardContent>
    {editing && <EditCustomerDialog order={order} revision={state.base.customer.revision} required={customerRequired(state)} onClose={() => close()}
      onSaved={result => { onSaved(result); close("saved"); }}
      onCancelledMeanwhile={() => { close("cancelled"); void revalidator.revalidate(); }}
      onSavedElsewhere={() => { close("saved"); void revalidator.revalidate(); }} />}
  </Card>;
}
