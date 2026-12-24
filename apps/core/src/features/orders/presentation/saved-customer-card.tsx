import { Fragment, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFetcher, useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { CustomerDocumentJson, CustomerSummaryJson } from "@shared/contracts/customers";
import { savedCustomerCardName } from "@core/src/features/orders/presentation/saved-customer-name";
import { billingDocumentTypes, type BillingDocumentType } from "@shared/orders-billing";
import { orderCustomerResponseSchema } from "@shared/contracts/customers";
import { requestJson } from "@core/app/lib/request";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card } from "@core/app/components/ui/card";
import { CustomerSummaryCard } from "@core/src/features/orders/presentation/customer-summary-card";
import { SuccessToast } from "@core/app/components/ui/toast";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectPortalContainer, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { PhoneField } from "@core/app/components/phone-field";
import { CustomerForm as NewCustomerForm, CustomerSearch, closesOwnPopup, documentText, customerSearch, useCustomerSearch, type CustomerFormDraft, type CustomerFormValue } from "@core/src/features/customers/picker-composition";
import { readOrderCheck } from "@core/src/features/orders/presentation/cancellation-client";
import { currentCustomerData, hasCustomer, type CurrentCustomerJson } from "@core/src/features/orders/presentation/current-customer";
import { checkCustomerForm, customerFormAfterPick, customerFormOf, editTargetOf, favoriteChoiceOf, favoriteToSend, holdsCustomer, holdsTarget, type CheckedCustomer, type FavoriteChoice, type CustomerForm, type CustomerFormField, type CustomerFormIssue, type CustomerFormIssues, type CustomerLink } from "@core/src/features/orders/presentation/edit-customer-form";
import type { EditOrderResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import { customerRequired, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import type { SaveChangesResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";
import type { PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";

type Order = OrderAggregateResponse;
/** `GET /api/orders/:id/customer`: the customer the order is tied to now (`null` when it has none), with its «Pago favorito». */
const customerQueryFn = (orderId: string) => ({ queryFn: async ({ signal }: Readonly<{ signal: AbortSignal }>) =>
  (await requestJson(`/api/orders/${encodeURIComponent(orderId)}/customer?include=favorite`, orderCustomerResponseSchema, { signal })).customer });

/** What the dialog says about its last **Guardar**. */
type Said = "notSent" | "doubt" | "changed" | "failed" | "favoriteGone" | null;
/** What a saved edit tells the seller in the toast: the same customer saved, or the order moved to another. */
type Outcome = Readonly<{ kind: "saved" }> | Readonly<{ kind: "assigned"; name: string }>;

const ids: Readonly<Record<CustomerFormField | "documentType", string>> = {
  name: "edit-customer-name", phone: "edit-customer-phone", documentType: "edit-customer-document", number: "edit-customer-number",
  billingName: "edit-customer-billing-name", address: "edit-customer-address",
};
const searchId = "edit-customer-search";
const favoriteId = "edit-customer-favorite";
/** The select value of «Sin pago favorito». */
const noFavorite = "none";

function useIssueText() {
  const { t } = useTranslation();
  return (field: CustomerFormField, issue: CustomerFormIssue, documentType: BillingDocumentType) => {
    switch (issue) {
      case "incomplete": case "incompleteRequired": case "invalidName": case "invalidPhone": return t(`orderView.customer.${issue}`);
      case "required": return t("saleDocument.dialog.errors.required");
      case "format": return documentType === "tax_id" ? t("saleDocument.dialog.errors.taxId") : t(`saleDocument.dialog.errors.${documentType}`);
      case "tooLong": return field === "address" ? t("orderSaved.customer.addressTooLong") : t("saleDocument.dialog.errors.tooLong");
    }
  };
}

/** The customer the dialog shows in its line. */
type Shown = Readonly<{ name: string; phone: string | null; document: CustomerDocumentJson | null }>;
/** What the dialog shows now: the form, or the search and forms of **Cambiar cliente**. */
type View = Readonly<{ kind: "edit" }> | Readonly<{ kind: "search" }> | Readonly<{ kind: "form"; seed: string }> | Readonly<{ kind: "complete"; picked: CustomerSummaryJson }>;
type Sent = Readonly<{ checked: CheckedCustomer; link: CustomerLink; before: string | null; favorite: string | null | undefined }>;

const shownOf = (customer: CurrentCustomerJson | null): Shown | null => hasCustomer(customer) ? { name: customer.name ?? "", phone: customer.phone, document: customer.document } : null;

const outcomeOf = (sent: Sent, before: string | null): Outcome => {
  if (sent.link.kind === "existing") return sent.link.customerId === before ? { kind: "saved" } : { kind: "assigned", name: sent.link.name };
  return sent.link.kind === "new" ? { kind: "assigned", name: sent.link.name } : { kind: "saved" };
};

type DialogProps = Readonly<{
  order: Order; revision: string; required: boolean; current: CurrentCustomerJson | null;
  /** The company's payment methods, the choices of «Pago favorito»; the field is shown only once they are loaded and there is at least one. */
  paymentMethods: PaymentMethodsState;
  onClose: () => void; onSaved: (result: EditOrderResult, outcome: Outcome) => void;
  /** The order was cancelled meanwhile: the dialog closes and the page reloads. */
  onCancelledMeanwhile: () => void;
  /** The order was re-read and holds what was typed: the page reloads it. */
  onSavedElsewhere: (outcome: Outcome) => void;
}>;

/** **Editar cliente**: the customer and the billing data, saved at once and on their own; the page's other edits stay pending. */
function EditCustomerDialog({ order, revision, required, current, paymentMethods, onClose, onSaved, onCancelledMeanwhile, onSavedElsewhere }: DialogProps) {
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
  const [favorite, setFavorite] = useState<FavoriteChoice>(() => favoriteChoiceOf(current?.favoritePaymentMethodId ?? null));
  const [formDraft, setFormDraft] = useState<CustomerFormDraft | null>(null);
  const [searchFocus, setSearchFocus] = useState<"field" | "create" | "none">("none");
  const searchModel = useCustomerSearch();
  const queryClient = useQueryClient();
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
  if (said === "changed" && shownOrder !== order) { setShownOrder(order); setForm(customerFormOf(order)); setLink({ kind: "current" }); setShown(shownOf(current)); setTaken(null); setFavorite(favoriteChoiceOf(current?.favoritePaymentMethodId ?? null)); }

  // The answer of **Guardar**: what the dialog itself says is set while rendering; the page's callbacks run after it.
  const result = fetcher.state === "idle" ? fetcher.data : undefined;
  const [seen, setSeen] = useState<SaveChangesResult | undefined>(undefined);
  if (result && result !== seen) {
    setSeen(result);
    if ("lost" in result) setSaid(result.lost === "offline" ? "notSent" : "doubt");
    else if ("code" in result && result.code === "ORDER_CHANGED") setSaid("changed");
    else if ("code" in result && result.code === "CUSTOMER_REQUIRED") { setIssues({ name: "incompleteRequired" }); setSaid(null); }
    else if ("code" in result && result.code === "PAYMENT_METHOD_NOT_FOUND") setSaid("favoriteGone");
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
    const readsCustomer = pending !== null && (pending.link.kind !== "current" || pending.favorite !== undefined);
    const customer = readsCustomer ? queryClient.fetchQuery({ queryKey: ["orders", order.id, "customer", "check"], ...customerQueryFn(order.id) }).catch(() => undefined) : Promise.resolve(undefined);
    void Promise.all([readOrderCheck(queryClient, order.id, "customer"), customer]).then(([found, now]) => {
      if (!live) return;
      const holds = found.success && pending !== null && holdsCustomer(found.data, pending.checked)
        && (pending.link.kind === "current" || (now !== undefined && holdsTarget(pending.link, pending.before, now?.id ?? null)))
        && (pending.favorite === undefined || (now !== undefined && (now?.favoritePaymentMethodId ?? null) === pending.favorite));
      if (holds && pending) { callbacks.current.onSavedElsewhere(outcomeOf(pending, pending.before)); return; }
      // Not saved, or not readable: the data stays and **Guardar** can be tried again (a change made elsewhere then answers «cambió»).
      setSaid("notSent");
    });
    return () => { live = false; };
  }, [said, order.id, queryClient]);

  function save(override?: CustomerLink) {
    const checked = checkCustomerForm(form, required);
    if (!checked.success) { setIssues(checked.error.issues); setSaid(null); document.getElementById(ids[Object.keys(checked.error.issues)[0] as CustomerFormField])?.focus(); return; }
    setIssues({}); setSaid(null); setTaken(null);
    const chosen = override ?? link;
    const target = editTargetOf(chosen, checked.data.customer !== null);
    // The choice of «Cambiar a» goes only into the request: a save that is not applied leaves the dialog as it was.
    const favoritePaymentMethodId = favoriteToSend(favorite, checked.data.customer !== null);
    sent.current = { checked: checked.data, link: target ? chosen : { kind: "current" }, before, favorite: favoritePaymentMethodId };
    void fetcher.submit({ operation: "save_changes", customer: { base: revision, value: checked.data.customer, billing: checked.data.billing, ...(target ? { target } : {}),
      ...(favoritePaymentMethodId === undefined ? {} : { favoritePaymentMethodId }) } }, { method: "post", encType: "application/json" });
  }

  const backToForm = () => { setView({ kind: "edit" }); setChangeFocus(count => count + 1); };
  /** A pick or a new customer: «Nombre» and «Celular» take its data, «Pago favorito» its own; the line shows it. */
  function choose(next: CustomerLink, customer: Shown, patch: Partial<CustomerForm>, favoriteFrom: string | null) {
    setLink(next); setShown(customer); setTaken(null); setFormDraft(null); setIssues({}); setFavorite(favoriteChoiceOf(favoriteFrom));
    setForm(value => ({ ...value, ...patch }));
    backToForm();
  }
  function pick(summary: CustomerSummaryJson) {
    setFormDraft(null);
    // A customer without phone cannot be the order's buyer: the seller adds name and phone for this order first.
    if (summary.phone === null) { setView({ kind: "complete", picked: summary }); return; }
    const next = customerFormAfterPick(form, { name: summary.name, phone: summary.phone, lastBilling: summary.lastBilling });
    choose({ kind: "existing", customerId: summary.id, name: summary.name }, { name: summary.name, phone: summary.phone, document: summary.document }, next, summary.favoritePaymentMethodId ?? null);
  }
  function submitComplete(picked: CustomerSummaryJson, value: CustomerFormValue) {
    const next = customerFormAfterPick(form, { name: value.name, phone: value.phone, lastBilling: picked.lastBilling });
    choose({ kind: "existing", customerId: picked.id, name: picked.name }, { name: picked.name, phone: value.phone, document: picked.document }, next, picked.favoritePaymentMethodId ?? null);
  }
  function submitNew(value: CustomerFormValue) {
    choose({ kind: "new", name: value.name, document: value.document }, { name: value.name, phone: value.phone, document: value.document }, { name: value.name, phone: value.phone }, null);
  }
  /** **Usar Carla Ríos**: the conflict only knows the id and the name, so the full customer comes from a search by the value that matched. */
  async function useExisting(found: Readonly<{ id: string; name: string }>, field: "phone" | "document", typed: CustomerFormValue) {
    const query = field === "phone" ? typed.phone : typed.document?.number;
    if (!query) return false;
    const answer = await queryClient.fetchQuery(customerSearch(query)).catch(() => null);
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
  const notice = said === "doubt" ? <Alert><AlertTitle>{t("orderSaved.customer.doubt")}</AlertTitle></Alert>
    : said && <Alert variant="destructive"><AlertDescription role="alert">{t(`orderSaved.customer.${said}`)}</AlertDescription></Alert>;
  const phoneIssue = issues.phone;
  const phoneDescribedBy = [phoneIssue ? `${ids.phone}-error` : null, taken ? `${ids.phone}-taken` : null].filter(Boolean).join(" ") || undefined;
  // Each part stays whole: on a narrow screen the phone moves to the next line instead of breaking.
  const identity = shown ? [shown.document && documentText(t, shown.document), shown.phone && spacedPhone(shown.phone)].filter(part => Boolean(part)) : [];
  const away = view.kind !== "edit";
  // A favorite that is no longer in the list (deleted since) shows as none and is kept unless the seller picks another.
  const methods = paymentMethods.kind === "ready" ? paymentMethods.methods : [];
  const favorites = [{ value: noFavorite, label: t("orderSaved.customer.favoriteNone") }, ...methods.map(method => ({ value: method.id, label: method.name }))];
  const favoriteShown = favorite.value !== null && methods.some(method => method.id === favorite.value) ? favorite.value : noFavorite;

  return <Dialog open onOpenChange={open => { if (!open && !sending) onClose(); }}>
    <DialogContent ref={setContent} closeLabel={t("common.close")} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
      onEscapeKeyDown={event => { if (sending || closesOwnPopup(event.target)) event.preventDefault(); }} onInteractOutside={event => { if (sending) event.preventDefault(); }}>
      <SelectPortalContainer.Provider value={content}>
      <DialogHeader><DialogTitle>{t("orderSaved.customer.editTitle")}</DialogTitle>
        <DialogDescription className="sr-only">{t("orderSaved.customer.billingHint")}</DialogDescription></DialogHeader>
      {view.kind === "search" && <>
        <CustomerSearch model={searchModel} id={searchId} initialFocus={searchFocus} onPick={pick} onCreate={seed => setView({ kind: "form", seed })} />
        <DialogFooter><Button type="button" variant="outline" onClick={backToForm}>{t("orderSaved.customer.changeBack")}</Button></DialogFooter>
      </>}
      {view.kind === "form" && <NewCustomerForm mode="new" seedText={view.seed} draft={formDraft ?? undefined} onSubmit={submitNew} onBack={backToSearch} onUseExisting={useExisting} />}
      {view.kind === "complete" && <NewCustomerForm mode="complete" initial={{ name: view.picked.name, document: view.picked.document }}
        onSubmit={value => submitComplete(view.picked, value)} onBack={() => { setSearchFocus("field"); setView({ kind: "search" }); }} />}
      {!away && <form id="edit-customer-form" noValidate className="grid gap-4" onSubmit={event => { event.preventDefault(); if (!sending) save(); }}>
        {notice}
        <FieldSet className="gap-3">
          <FieldLegend variant="label" className="mb-3">{t("orderSaved.customer.title")}</FieldLegend>
          {shown
            ? <Card className="flex items-center gap-3 p-3">
              <p className="min-w-0 flex-1 text-sm" data-testid="edit-customer-line">
                <span className="block font-medium break-words">{shown.name}</span>
                {identity.length > 0 && <span className="block text-muted-foreground tabular-nums">
                  {identity.map((part, index) => <Fragment key={index}>{index > 0 && " · "}<span className="whitespace-nowrap">{part}</span></Fragment>)}</span>}
              </p>
              <Button ref={changeButton} type="button" variant="link" size="inline" disabled={sending}
                aria-label={t("customers.card.change")} onClick={() => { setSearchFocus("field"); setView({ kind: "search" }); }}>{t("customers.card.changeShort")}</Button>
            </Card>
            : <CustomerSearch model={searchModel} id={searchId} initialFocus="none" disabled={sending} onPick={pick} onCreate={seed => { setSearchFocus("create"); setView({ kind: "form", seed }); }} />}
        </FieldSet>
        {text("name", t("orderView.customer.name"), form.name)}
        {field("phone", t("orderView.customer.phone"), ({ id, invalid, describedBy }) =>
          <PhoneField id={id} value={form.phone} invalid={invalid || taken !== null} describedBy={[describedBy, phoneDescribedBy].filter(Boolean).join(" ") || undefined} disabled={sending}
            onChange={phone => { setTaken(null); set({ phone }); }} />)}
        {taken && <Alert id={`${ids.phone}-taken`} variant="destructive">
          <AlertTitle>{t("orderSaved.customer.phoneTaken", { name: taken.name })}</AlertTitle>
          <AlertAction placement="below"><Button type="button" variant="outline" disabled={sending} onClick={() => save({ kind: "existing", customerId: taken.id, name: taken.name })}>{t("orderSaved.customer.switchTo", { name: taken.name })}</Button></AlertAction>
        </Alert>}
        {methods.length > 0 && <Field><FieldLabel htmlFor={favoriteId}>{t("orderSaved.customer.favorite")}</FieldLabel>
          <Select items={favorites} value={favoriteShown} disabled={sending}
            onValueChange={value => setFavorite(choice => ({ ...choice, value: value === noFavorite || value === null ? null : String(value) }))}>
            <SelectTrigger id={favoriteId}><SelectValue /></SelectTrigger>
            <SelectContent>{favorites.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></Field>}
        {/* The rule goes on a wrapper: a fieldset would draw its legend over its own top border. */}
        <div className="mt-1 border-t pt-5"><FieldSet aria-describedby="edit-customer-billing-hint">
            <FieldLegend variant="label" className="mb-1">{t("orderSaved.customer.billingTitle")}</FieldLegend>
            <FieldDescription id="edit-customer-billing-hint">{t("orderSaved.customer.billingHint")}</FieldDescription>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-start gap-3">
            <Field><FieldLabel htmlFor={ids.documentType}>{t("orderSaved.customer.documentType")}</FieldLabel>
              <Select items={documents} value={form.documentType} disabled={sending} onValueChange={value => set({ documentType: value as BillingDocumentType })}>
                <SelectTrigger id={ids.documentType}><SelectValue /></SelectTrigger>
                <SelectContent>{documents.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></Field>
            {text("number", t("orderSaved.customer.number"), form.number, form.documentType === "national_id" || form.documentType === "tax_id" ? "numeric" : undefined)}
          </div>
          {text("billingName", t("orderSaved.customer.billingName"), form.billingName)}
          {text("address", t("orderSaved.customer.address"), form.address)}
        </FieldSet></div>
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
  /** The company's «Clientes» address, for **Ver cliente**; without it the link is not shown. */
  customersPath?: string;
  /** The customer and billing data were saved: the page takes the saved order and keeps its other edits. */
  onSaved: (result: EditOrderResult) => void;
  /** The company's payment methods, for «Pago favorito». */
  paymentMethods?: PaymentMethodsState;
}>;

/** «Cliente» of a saved order: who bought, their phone and billing data, and **Editar cliente**. */
export function SavedCustomerCard({ state, current: loaded = null, customersPath, onSaved, paymentMethods = { kind: "loading" } }: Props) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  const [editing, setEditing] = useState(false);
  const [said, setSaid] = useState<"cancelled" | null>(null);
  const [toast, setToast] = useState<Readonly<{ text: string; key: number }> | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  // A save may change which customer the order has: it is read again, and that read rules until the loader gives something new.
  const orderId = state.loaded?.order.id;
  const queryClient = useQueryClient();
  const customerKey = ["orders", orderId, "customer"];
  const { data: current = null, refetch: readAgain } = useQuery({ queryKey: customerKey, ...customerQueryFn(orderId ?? ""), initialData: loaded, enabled: false });
  useEffect(() => { void queryClient.cancelQueries({ queryKey: customerKey, exact: true }).then(() => queryClient.setQueryData(customerKey, loaded)); }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // Only a customer the section shows: one with a name. Cancelled orders keep the link, since it changes nothing.
  const view = customersPath && hasCustomer(current) && current.name ? { href: `${customersPath}/${current.id}`, label: t("orderSaved.customer.viewNamed", { name: current.name }) } : null;
  return <CustomerSummaryCard view={view} whatsapp={order.source === "whatsapp"} onEdit={order.cancelled ? null : open} name={savedCustomerCardName(order, t)} phone={phone} billing={billing}
    onAddBilling={order.cancelled ? undefined : open}
    notices={said === "cancelled" && <Alert variant="destructive"><AlertDescription role="alert">{t("orderSaved.customer.cancelledMeanwhile")}</AlertDescription></Alert>}
    details={data && <p className="text-muted-foreground break-words" data-testid="current-customer">
      {t("orderSaved.customer.current", { data: [data.name, data.phone ? spacedPhone(data.phone) : t("customers.noPhone")].filter(Boolean).join(" · ") })}</p>}>
    {editing && <EditCustomerDialog order={order} revision={state.base.customer.revision} required={customerRequired(state)} current={current} paymentMethods={paymentMethods} onClose={() => close()}
      onSaved={(result, outcome) => { onSaved(result); close(outcome); void readAgain(); }}
      onCancelledMeanwhile={() => { close("cancelled"); void revalidator.revalidate(); }}
      onSavedElsewhere={outcome => { close(outcome); void readAgain(); void revalidator.revalidate(); }} />}
    {toast && <SuccessToast key={toast.key} open onOpenChange={open => { if (!open) setToast(null); }}>{toast.text}</SuccessToast>}
  </CustomerSummaryCard>;
}
