import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import type { CustomerSummaryJson } from "@shared/contracts/customers";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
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

/** «Buscar por documento o celular»: a combobox over the company's customers. Keyboard: ↓ ↑ move, Enter picks, Esc closes the results keeping the text. */
export function CustomerSearch({ onPick, onCreate, initialFocus = "field", disabled, id: fieldId, describedBy, invalid, model }: CustomerSearchProps) {
  const { t } = useTranslation();
  const own = useCustomerSearch();
  const { text, view, setText, retry } = model ?? own;
  const baseId = useId();
  const id = fieldId ?? `${baseId}-field`;
  const listId = `${baseId}-list`;
  const input = useRef<HTMLInputElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(true);
  const customers = view.kind === "results" ? view.customers : view.kind === "searching" ? view.previous : noResults;
  const message = useStateText(view, text);
  const listed = open && customers.length > 0;
  // The list the seller points at changes with each answer: pointing starts over.
  const [answered, setAnswered] = useState(customers);
  if (answered !== customers) { setAnswered(customers); setActive(-1); }

  useEffect(() => { if (initialFocus !== "none") (initialFocus === "create" ? create.current : input.current)?.focus(); }, [initialFocus]);
  // The list scrolls inside its own box: the row the arrows reach is brought into view.
  useEffect(() => { if (active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: "nearest" }); }, [active, listId]);

  const withCreate = view.kind === "idle" || view.kind === "empty" || view.kind === "none" || view.kind === "error";
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (customers.length === 0) return;
      event.preventDefault();
      setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + customers.length) % customers.length);
    } else if (event.key === "Enter" && listed && active >= 0) {
      event.preventDefault();
      onPick(customers[active]!);
    } else if (event.key === "Escape" && listed) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  }
  const optionId = (index: number) => `${listId}-${index}`;
  return <div className="flex min-w-0 flex-col gap-2">
    <label htmlFor={id} className="text-sm font-medium">{t("customers.search.label")}</label>
    <Input ref={input} id={id} role="combobox" autoComplete="off" disabled={disabled} value={text} aria-expanded={listed} aria-controls={listId} aria-autocomplete="list" aria-invalid={invalid}
      aria-activedescendant={listed && active >= 0 ? optionId(active) : undefined} aria-describedby={describedBy}
      onChange={(event) => { setOpen(true); setText(event.target.value); }} onKeyDown={onKeyDown} />
    <div role="status" aria-live="polite" className={cn("text-sm text-muted-foreground", message === null && "sr-only")}>
      {message ?? t("customers.search.resultCount", { count: customers.length })}
    </div>
    {listed && <div className="flex flex-col gap-1.5">
      <ul id={listId} role="listbox" aria-label={t("customers.search.results")}
        className="flex max-h-[min(15rem,40dvh)] flex-col overflow-y-auto overscroll-contain rounded-[var(--radius-control)] border bg-popover p-1">
        {customers.map((customer, index) => <li key={customer.id} id={optionId(index)} role="option" aria-selected={index === active} aria-label={rowLabel(t, customer)}
          className={cn("flex min-h-11 shrink-0 cursor-pointer flex-col justify-center rounded-sm px-2.5 py-1.5 text-sm",
            index === active ? "bg-accent text-accent-foreground outline-2 -outline-offset-2 outline-ring" : "hover:bg-muted")}
          onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(customer)}>
          <span className="truncate font-medium">{customer.name}</span>
          <span className="text-muted-foreground tabular-nums" aria-hidden="true">{identityText(t, customer)}</span>
        </li>)}
      </ul>
      {view.kind === "results" && view.truncated && <p className="text-sm text-muted-foreground">{t("customers.search.truncated")}</p>}
    </div>}
    {withCreate && <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {view.kind === "error" && <Button type="button" variant="outline" className="min-h-control w-fit max-md:min-h-touch" onClick={retry}>{t("customers.search.retry")}</Button>}
      <Button ref={create} type="button" variant="ghost" className="h-auto min-h-control w-fit px-0 text-primary hover:bg-transparent hover:text-primary hover:underline max-md:min-h-touch" disabled={disabled}
        onClick={() => onCreate(text)}><Plus aria-hidden="true" />{t("customers.search.create")}</Button>
    </div>}
  </div>;
}
