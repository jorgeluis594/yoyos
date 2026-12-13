import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { CustomerSummaryJson } from "@shared/contracts/customers";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { WhatsAppMark } from "@core/app/components/order-buyer-label";
import { CustomerForm, type CustomerFormValue } from "@core/src/features/customers/presentation/customer-form";
import { CustomerSearch } from "@core/src/features/customers/presentation/customer-search";
import { fetchCustomerSearch } from "@core/src/features/customers/presentation/customer-client";
import { billingText, documentText } from "@core/src/features/customers/presentation/customer-text";
import { spacedPhone } from "@core/src/features/orders/presentation/spaced-phone";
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
/** The element id a customer mark (`InvalidField.field`) points at, for focus and the alert link. */
export const customerFieldId = (field: string): string | undefined => field === "" ? undefined : searchId;

/** What the card is doing besides showing the customer: choosing another, typing a new one, or completing a picked one without phone. */
type Step = Readonly<{ kind: "show" }> | Readonly<{ kind: "change" }> | Readonly<{ kind: "form"; seed: string }> | Readonly<{ kind: "complete"; picked: CustomerSummaryJson }>;

const pickedOf = (customer: CustomerSummaryJson, name: string, phone: string): CustomerDraft =>
  ({ kind: "picked", customerId: customer.id, name, phone, document: customer.document, lastBilling: customer.lastBilling });

export function OrderCustomerCard({ customer, source, locked, required, marks, onChange, onRemove }: OrderCustomerCardProps) {
  const { t } = useTranslation();
  const whatsapp = source === "whatsapp";
  const [step, setStep] = useState<Step>({ kind: "show" });
  const [searchFocus, setSearchFocus] = useState(0);
  const [initialFocus, setInitialFocus] = useState<"field" | "create">("field");
  const changeButton = useRef<HTMLButtonElement>(null);
  // After a pick or a new customer the card shows its lines: focus goes to **Cambiar cliente**, where the seller's next step is.
  const [changeFocus, setChangeFocus] = useState(0);
  useEffect(() => { if (changeFocus > 0) changeButton.current?.focus(); }, [changeFocus]);

  const mark = marks[0];
  const markText = mark ? t(mark.reason === "customer_incomplete" ? (required ? "orderView.customer.incompleteRequired" : "orderView.customer.incomplete") : "orderView.customer.invalidPhone") : null;
  const { name, phone } = customerFields(customer);
  const held = customer.kind !== "none";

  function pick(summary: CustomerSummaryJson) {
    setInitialFocus("field");
    // A customer without phone cannot be the order's buyer: the seller adds name and phone for this order first.
    if (summary.phone === null) { setStep({ kind: "complete", picked: summary }); return; }
    onChange(pickedOf(summary, summary.name, summary.phone));
    setStep({ kind: "show" });
    setChangeFocus((value) => value + 1);
  }
  function submitNew(value: CustomerFormValue) {
    onChange({ kind: "new", name: value.name, phone: value.phone, document: value.document });
    setStep({ kind: "show" });
    setChangeFocus((value) => value + 1);
  }
  function submitComplete(picked: CustomerSummaryJson, value: CustomerFormValue) {
    onChange(pickedOf(picked, value.name, value.phone));
    setStep({ kind: "show" });
    setChangeFocus((value) => value + 1);
  }
  /** **Usar Carla Ríos**: the conflict only knows the id and the name, so the full customer comes from a search by the value that matched. */
  async function useExisting(found: { id: string; name: string }, field: "phone" | "document", form: CustomerFormValue) {
    const query = field === "phone" ? form.phone : form.document?.number;
    if (!query) return false;
    const answer = await fetchCustomerSearch(query, new AbortController().signal);
    const summary = answer?.customers.find((candidate) => candidate.id === found.id);
    if (!summary) return false;
    pick(summary);
    return true;
  }
  function backToSearch() {
    setInitialFocus("create");
    setStep(held ? { kind: "change" } : { kind: "show" });
  }
  function remove() {
    onRemove();
    setStep({ kind: "show" });
    setInitialFocus("field");
    setSearchFocus((value) => value + 1);
  }

  const searching = step.kind === "change" || (!held && step.kind === "show");
  const lines = held && step.kind !== "form" && step.kind !== "complete";
  const note = required ? t("orderView.customer.requiredNote") : whatsapp && !held ? t("orderView.customer.whatsapp") : !held ? t("orderView.customer.hint") : null;
  return <Card role="region" aria-labelledby="order-customer-title" className="min-w-0 max-xl:order-3">
    <CardHeader><CardTitle id="order-customer-title" className="flex items-center gap-2">{whatsapp && <WhatsAppMark />}{t(required ? "orderView.customer.titleRequired" : "orderView.customer.title")}</CardTitle></CardHeader>
    <CardContent className="flex flex-col gap-4">
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {lines && <div className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-0.5 text-sm" data-testid="order-customer">
          <p className="font-medium break-words">{[name, phone && spacedPhone(phone)].filter(Boolean).join(" · ")}</p>
          {customer.kind === "new" && <p className="text-muted-foreground">{t("customers.card.newCustomer")}</p>}
          {customer.kind === "picked" && customer.document && <p className="text-muted-foreground">{documentText(t, customer.document)}</p>}
          {customer.kind === "picked" && customer.lastBilling && <p className="text-muted-foreground break-words">
            {t("customers.card.billing", { document: billingText(t, customer.lastBilling), name: customer.lastBilling.name })}</p>}
        </div>
        {locked ? <p className="text-sm text-muted-foreground">{t("customers.card.locked")}</p> : <div className="flex flex-wrap gap-2">
          <Button ref={changeButton} type="button" variant="outline" className="min-h-control w-fit max-md:min-h-touch" onClick={() => { setStep({ kind: "change" }); setSearchFocus((value) => value + 1); }}>{t("customers.card.change")}</Button>
          {!required && !whatsapp && <Button type="button" variant="outline" className="min-h-control w-fit max-md:min-h-touch" onClick={remove}>{t("customers.card.remove")}</Button>}
        </div>}
      </div>}
      {searching && !locked && <CustomerSearch id={searchId} describedBy={markText ? "customer-search-error" : undefined} invalid={Boolean(markText)} initialFocus={initialFocus} focusSignal={searchFocus}
        onPick={pick} onCreate={(seed) => setStep({ kind: "form", seed })} />}
      {step.kind === "form" && <CustomerForm mode="new" seedText={step.seed} onSubmit={submitNew} onBack={backToSearch} onUseExisting={useExisting} />}
      {step.kind === "complete" && <CustomerForm mode="complete" initial={{ name: step.picked.name, document: step.picked.document }}
        onSubmit={(value) => submitComplete(step.picked, value)} onBack={() => { setInitialFocus("field"); setStep(held ? { kind: "change" } : { kind: "show" }); setSearchFocus((value) => value + 1); }} />}
      {markText && <p id="customer-search-error" role="alert" className="text-sm text-destructive">{markText}</p>}
    </CardContent>
  </Card>;
}

