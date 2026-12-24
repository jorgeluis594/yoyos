import { useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { CustomerSummaryJson } from "@shared/contracts/customers";
import { Button } from "@core/app/components/ui/button";
import { FieldDescription, FieldError } from "@core/app/components/ui/field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { SelectPortalContainer } from "@core/app/components/ui/select";
import { CustomerSummaryCard } from "@core/src/features/orders/presentation/customer-summary-card";
import { CustomerForm, CustomerSearch, closesOwnPopup, documentText, customerSearch, useCustomerSearch, type CustomerFormDraft, type CustomerFormValue } from "@core/src/features/customers/picker-composition";
import { customerFields, type CustomerDraft, type InvalidField } from "@core/src/features/orders/presentation/order-view-state";

type OrderSource = OrderAggregateResponse["source"];

export type OrderCustomerCardProps = Readonly<{
  customer: CustomerDraft;
  source: OrderSource;
  /** The customer is read-only once the order is cancelled. */
  locked: boolean;
  /** The buyer confirmed the order: the customer can be changed but not cleared. */
  required: boolean;
  /** The customer marks from `invalidFields`, shown only after a save attempt. */
  marks: readonly InvalidField[];
  onChange: (customer: CustomerDraft) => void;
  onRemove: () => void;
}>;

const searchId = "customer-search";
const editId = "order-customer-edit";
/** The element id a customer mark (`InvalidField.field`) points at, for focus and the alert link: **Editar**, which opens the search. */
export const customerFieldId = (field: string): string | undefined => field === "" ? undefined : editId;

/** What **Editar cliente** shows: the search, the new customer form, or the completion of a picked customer without phone. */
type Step = Readonly<{ kind: "search" }> | Readonly<{ kind: "form"; seed: string }> | Readonly<{ kind: "complete"; picked: CustomerSummaryJson }>;

const pickedOf = (customer: CustomerSummaryJson, name: string, phone: string): CustomerDraft =>
  ({ kind: "picked", customerId: customer.id, name, phone, document: customer.document, lastBilling: customer.lastBilling });

type DialogProps = Readonly<{
  /** **Quitar cliente** is offered: the sale holds a customer the seller may leave out. */
  removable: boolean;
  markText: string | null;
  onChange: (customer: CustomerDraft) => void;
  onRemove: () => void;
  onClose: () => void;
  /** The title when it is not «Editar cliente», as when the sale has no customer yet. */
  title?: string;
  /** Something the screen under the dialog has to say while it is open. */
  notice?: ReactNode;
}>;

/** **Editar cliente** of «Nueva venta»: the customer search and **Nuevo cliente**; a pick or a new customer goes to the sale and closes it. Nothing is saved until **Guardar venta**. */
export function EditCustomerDialog({ removable, markText, onChange, onRemove, onClose, title, notice }: DialogProps) {
  const { t } = useTranslation();
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  // The search text and the half-typed Nuevo cliente live here, so they survive Volver a buscar; each opening starts over.
  const searchModel = useCustomerSearch();
  const queryClient = useQueryClient();
  const [formDraft, setFormDraft] = useState<CustomerFormDraft | null>(null);
  const [step, setStep] = useState<Step>({ kind: "search" });
  const [initialFocus, setInitialFocus] = useState<"field" | "create" | "none">("field");

  const choose = (customer: CustomerDraft) => { onChange(customer); onClose(); };
  function pick(summary: CustomerSummaryJson) {
    setFormDraft(null);
    // A customer without phone cannot be the order's buyer: the seller adds name and phone for this order first.
    if (summary.phone === null) { setStep({ kind: "complete", picked: summary }); return; }
    choose(pickedOf(summary, summary.name, summary.phone));
  }
  /** **Usar Carla Ríos**: the conflict only knows the id and the name, so the full customer comes from a search by the value that matched. */
  async function useExisting(found: { id: string; name: string }, field: "phone" | "document", form: CustomerFormValue) {
    const query = field === "phone" ? form.phone : form.document?.number;
    if (!query) return false;
    const answer = await queryClient.fetchQuery(customerSearch(query)).catch(() => null);
    const summary = answer?.customers.find((candidate) => candidate.id === found.id);
    if (!summary) return false;
    pick(summary);
    return true;
  }
  function backToSearch(typed: CustomerFormDraft) {
    setFormDraft(typed);
    setInitialFocus("create");
    setStep({ kind: "search" });
  }

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent ref={setContent} closeLabel={t("common.close")} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
      onEscapeKeyDown={(event) => { if (closesOwnPopup(event.target)) event.preventDefault(); }}>
      <SelectPortalContainer.Provider value={content}>
        <DialogHeader><DialogTitle>{title ?? t("orderSaved.customer.editTitle")}</DialogTitle>
          <DialogDescription className="sr-only">{t("orderView.customer.hint")}</DialogDescription></DialogHeader>
        {notice}
        {step.kind === "search" && <>
          <CustomerSearch model={searchModel} id={searchId} describedBy={markText ? "customer-search-error" : undefined} invalid={Boolean(markText)} initialFocus={initialFocus}
            onPick={pick} onCreate={(seed) => setStep({ kind: "form", seed })} />
          {markText && <FieldError id="customer-search-error">{markText}</FieldError>}
          <DialogFooter>
            {removable && <Button type="button" variant="ghost" className="sm:mr-auto" onClick={() => { onRemove(); onClose(); }}>{t("customers.card.remove")}</Button>}
            <Button type="button" variant="outline" onClick={onClose}>{t("orderSaved.customer.cancel")}</Button>
          </DialogFooter>
        </>}
        {step.kind === "form" && <CustomerForm mode="new" seedText={step.seed} draft={formDraft ?? undefined} onSubmit={(value) => choose({ kind: "new", name: value.name, phone: value.phone, document: value.document })}
          onBack={backToSearch} onUseExisting={useExisting} />}
        {step.kind === "complete" && <CustomerForm mode="complete" initial={{ name: step.picked.name, document: step.picked.document }}
          onSubmit={(value) => choose(pickedOf(step.picked, value.name, value.phone))} onBack={() => { setInitialFocus("field"); setStep({ kind: "search" }); }} />}
      </SelectPortalContainer.Provider>
    </DialogContent>
  </Dialog>;
}

/** «Cliente» of «Nueva venta», the same card as a saved order's: **Editar** opens the search, and nothing is saved until **Guardar venta**. */
export function OrderCustomerCard({ customer, source, locked, required, marks, onChange, onRemove }: OrderCustomerCardProps) {
  const { t } = useTranslation();
  const whatsapp = source === "whatsapp";
  const [editing, setEditing] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const mark = marks[0];
  const markText = mark ? t(mark.reason === "customer_incomplete" ? (required ? "orderView.customer.incompleteRequired" : "orderView.customer.incomplete") : "orderView.customer.invalidPhone") : null;
  const { name, phone } = customerFields(customer);
  const held = customer.kind !== "none";

  return <CustomerSummaryCard whatsapp={whatsapp} onEdit={locked ? null : element => { opener.current = element; setEditing(true); }} editId={editId}
    editDescribedBy={markText ? "order-customer-error" : undefined}
    name={held ? name : t(whatsapp ? "orderSaved.header.whatsappCustomer" : "orderView.customer.generalPublic")} phone={held && phone ? phone : null}
    billing={customer.kind === "picked" ? customer.lastBilling : null}
    notices={<>{required && <FieldDescription>{t("orderView.customer.requiredNote")}</FieldDescription>}
      {whatsapp && !held && <FieldDescription>{t("orderView.customer.whatsapp")}</FieldDescription>}</>}
    details={<>{customer.kind === "new" && <p className="text-muted-foreground">{t("customers.card.newCustomer")}</p>}
      {customer.kind === "picked" && customer.document && <p className="text-muted-foreground">{documentText(t, customer.document)}</p>}
      {markText && <FieldError id="order-customer-error" className="mt-2">{markText}</FieldError>}</>}>
    {editing && <EditCustomerDialog removable={held && !required && !whatsapp} markText={markText} onChange={onChange} onRemove={onRemove}
      onClose={() => { setEditing(false); requestAnimationFrame(() => opener.current?.focus()); }} />}
  </CustomerSummaryCard>;
}
