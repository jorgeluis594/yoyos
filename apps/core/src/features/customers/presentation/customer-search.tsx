import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import type { CustomerSummaryJson } from "@shared/contracts/customers";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from "@core/app/components/ui/combobox";
import { SelectPortalContainer } from "@core/app/components/ui/select";
import { cn } from "@/lib/utils";
import { identityText, rowLabel } from "@core/src/features/customers/presentation/customer-text";
import { useCustomerSearch, type CustomerSearch as SearchModel } from "@core/src/features/customers/presentation/use-customer-search";

export type CustomerSearchProps = Readonly<{
  /** The seller picked a result. */
  onPick: (customer: CustomerSummaryJson) => void;
  /** **Nuevo cliente**, with what was typed so the form can place it. */
  onCreate: (text: string) => void;
  /** Where focus goes when the search appears: the field, **Nuevo cliente** (what the seller came back from), or nowhere, so a page that shows it open keeps its own focus. */
  initialFocus?: "field" | "create" | "none";
  disabled?: boolean;
  /** The id of the field, for the labels and marks that point at it. */
  id?: string;
  describedBy?: string;
  invalid?: boolean;
  /** For tests: a prepared model instead of the network one. */
  model?: SearchModel;
}>;

const noResults: readonly CustomerSummaryJson[] = [];
// Stable references: base-ui compares its props by identity.
const customerName = (customer: CustomerSummaryJson) => customer.name;
const customerId = (customer: CustomerSummaryJson) => customer.id;

/** Esc pressed in the open results or in an open select of the dialog closes only that list, not the dialog around it. */
export const closesOwnPopup = (target: EventTarget | null): boolean =>
  target instanceof Element && (target.getAttribute("aria-expanded") === "true" || target.closest("[data-slot=select-content]") !== null);

/** The message each state says under the field, announced politely; `null` while results are listed. */
function useStateText(view: SearchModel["view"], text: string) {
  const { t } = useTranslation();
  switch (view.kind) {
    case "idle": return t("customers.search.idle");
    case "short": return t("customers.search.tooShort");
    case "searching": return t("customers.search.searching");
    case "empty": return t("customers.search.empty", { query: text.trim() });
    case "none": return t("customers.search.noCustomers");
    case "error": return t("customers.search.error");
    case "results": return null;
  }
}

/** «Buscar por documento o celular»: a combobox over the company's customers whose results float under the field. Keyboard: ↓ ↑ move, Enter picks, Esc closes the results keeping the text. */
export function CustomerSearch({ onPick, onCreate, initialFocus = "field", disabled, id: fieldId, describedBy, invalid, model }: CustomerSearchProps) {
  const { t } = useTranslation();
  const own = useCustomerSearch();
  const { text, view, setText, retry } = model ?? own;
  const baseId = useId();
  const id = fieldId ?? `${baseId}-field`;
  const input = useRef<HTMLInputElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(true);
  const customers = view.kind === "results" ? view.customers : view.kind === "searching" ? view.previous : noResults;
  const message = useStateText(view, text);
  const listed = open && customers.length > 0;

  useEffect(() => { if (initialFocus !== "none") (initialFocus === "create" ? create.current : input.current)?.focus(); }, [initialFocus]);

  const withCreate = view.kind === "idle" || view.kind === "empty" || view.kind === "none" || view.kind === "error";
  const truncated = view.kind === "results" && view.truncated;
  const footer = view.kind === "searching" ? message : truncated ? t("customers.search.truncated") : null;
  return <div className="flex min-w-0 flex-col gap-2">
    <label htmlFor={id} className="text-sm font-medium">{t("customers.search.label")}</label>
    {/* The popup goes to the body, not into the dialog: inside the dialog its scroll box would clip it. Focus stays in the field, so the dialog keeps its trap. */}
    <SelectPortalContainer.Provider value={null}>
      <Combobox<CustomerSummaryJson> items={customers} filter={null} value={null} open={listed} disabled={disabled} inputValue={text}
        itemToStringLabel={customerName} itemToStringValue={customerId}
        onOpenChange={setOpen}
        // Only typing changes the text: picking or closing never writes a name into the field.
        onInputValueChange={(next, details) => { if (details.reason === "input-change") { setOpen(true); setText(next); } }}
        onValueChange={(customer) => { if (customer) onPick(customer); }}>
        <ComboboxInput ref={input} id={id} showTrigger={false} autoComplete="off" aria-describedby={describedBy} aria-invalid={invalid || undefined} />
        <ComboboxContent className="overflow-hidden">
          <ComboboxList aria-label={t("customers.search.results")} className="max-h-[min(15rem,calc(var(--available-height)-2.5rem))]">
            {(customer: CustomerSummaryJson) => <ComboboxItem key={customer.id} value={customer} aria-label={rowLabel(t, customer)}
              className="min-h-11 shrink-0 cursor-pointer flex-col items-stretch justify-center px-2.5 hover:bg-muted">
              <span className="truncate font-medium">{customer.name}</span>
              <span className="text-muted-foreground tabular-nums" aria-hidden="true">{identityText(t, customer)}</span>
            </ComboboxItem>}
          </ComboboxList>
          {footer && <p className="border-t px-3.5 py-2 text-sm text-muted-foreground">{footer}</p>}
        </ComboboxContent>
      </Combobox>
    </SelectPortalContainer.Provider>
    {/* The line keeps its height while the results float over it, so nothing under the field moves. */}
    <div role="status" aria-live="polite" className="min-h-5 text-sm text-muted-foreground">
      <span className={cn(message === null || listed ? "sr-only" : undefined)}>{message ?? t("customers.search.resultCount", { count: customers.length })}</span>
    </div>
    {withCreate && <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {view.kind === "error" && <Button type="button" variant="outline" className="min-h-control w-fit max-md:min-h-touch" onClick={retry}>{t("customers.search.retry")}</Button>}
      <Button ref={create} type="button" variant="ghost" className="h-auto min-h-control w-fit px-0 text-primary hover:bg-transparent hover:text-primary hover:underline max-md:min-h-touch" disabled={disabled}
        onClick={() => onCreate(text)}><Plus aria-hidden="true" />{t("customers.search.create")}</Button>
    </div>}
  </div>;
}
