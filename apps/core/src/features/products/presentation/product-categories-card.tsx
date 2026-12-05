import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useFetcher } from "react-router";
import { Plus, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { FieldError } from "@core/app/components/ui/field";
import { categoryLimits } from "@core/src/features/products/domain/category";
import { searchCategories, type CategoryChip, type CategoryOption } from "@core/src/features/products/presentation/product-editor-model";

type Listed = Readonly<{ id: string; name: string }>;
/** The seller's categories as the search sees them: loaded once, when the search first opens. */
export type CategorySource = Readonly<{ status: "idle" | "loading" | "ready" | "error"; categories: readonly Listed[]; load: () => void }>;

type LoaderAnswer = Readonly<{ categories: readonly Listed[]; failed: boolean }>;

/** Loads the list from the Categorías route (`?form=1`, so a failure answers a flag instead of reaching the page's error boundary). Typing never fires a request. */
export function useCategoryFetcher(href: string): CategorySource {
  const fetcher = useFetcher<LoaderAnswer>();
  const [asked, setAsked] = useState(false);
  const status = fetcher.state !== "idle" ? "loading" : !asked ? "idle" : fetcher.data && !fetcher.data.failed ? "ready" : "error";
  return { status, categories: fetcher.data?.categories ?? [], load: () => { setAsked(true); void fetcher.load(href); } };
}

type Props = Readonly<{
  chips: readonly CategoryChip[];
  onChange: (chips: readonly CategoryChip[]) => void;
  source: CategorySource;
  /** The refusal of the last save about the categories. */
  error?: string;
  disabled?: boolean;
}>;

/** The «Categorías» card of the product form: chips, and a search that opens from «+ Agregar categoría». */
export function ProductCategoriesCard({ chips, onChange, source, error, disabled }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  /** The highlighted option; none while nothing is typed, so Enter does nothing until the seller moves or types. */
  const [active, setActive] = useState<number | null>(null);
  const restoreFocus = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const addLink = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const full = chips.length >= categoryLimits.perProduct;
  // After a failed load the list is empty, but a typed name can still be created: the save resolves names.
  const search = source.status === "ready" || source.status === "error" ? searchCategories(text, chips, source.categories) : null;
  const options: readonly CategoryOption[] = search?.kind === "options" || search?.kind === "browse" ? search.options : [];
  const optionId = (index: number) => `${listId}-option-${index}`;

  useEffect(() => {
    if (open) input.current?.focus();
    else if (restoreFocus.current) { restoreFocus.current = false; addLink.current?.focus(); }
  }, [open]);

  function openSearch() {
    setOpen(true);
    if (source.status === "idle") source.load();
  }
  /** `returnFocus`: Esc and picking an option put focus back on the add link once it is rendered again; a click elsewhere keeps its own focus. */
  function close(returnFocus: boolean) {
    restoreFocus.current = returnFocus;
    setOpen(false);
    setText("");
    setActive(null);
  }
  function pick(option: CategoryOption | undefined) {
    if (!option || full) return;
    onChange([...chips, option.kind === "existing" ? { id: option.id, name: option.name } : { id: null, name: option.name }]);
    close(true);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((current) => Math.min((current ?? -1) + 1, Math.max(options.length - 1, 0))); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((current) => Math.max((current ?? 0) - 1, 0)); }
    else if (event.key === "Enter") { event.preventDefault(); pick(active === null ? undefined : options[active]); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); }
  }

  const optionLabel = (option: CategoryOption) => option.kind === "create" ? t("productCategories.createOption", { name: option.name }) : option.name;
  const message = source.status === "loading" ? t("productCategories.loading")
    : search?.kind === "assigned" ? t("productCategories.alreadyAssigned")
    : search?.kind === "invalid" ? t("productCategories.nameTooLong", { max: categoryLimits.nameLength })
    : search?.kind === "options" && search.limit ? t("productCategories.companyLimit", { max: categoryLimits.perCompany })
    : source.status === "ready" && search?.kind === "browse" && search.options.length === 0 && source.categories.length > 0 ? t("productCategories.allAssigned")
    : source.status === "ready" && source.categories.length === 0 && text.trim() === "" ? t("productCategories.firstCategory")
    : null;

  return <section aria-labelledby="categories-heading">
    <Card>
      <CardHeader>
        <CardTitle id="categories-heading" className="text-base">{t("productCategories.cardTitle")}</CardTitle>
        <p className="text-sm text-muted-foreground">{t("productCategories.cardCaption")}</p>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((chip, index) => <span key={`${chip.id ?? "new"}-${index}`} data-testid="category-chip" className="inline-flex items-center gap-1 rounded-[var(--radius-badge)] border border-border bg-muted/40 py-0.5 pr-1 pl-2 text-xs">
            {chip.name}
            <button type="button" disabled={disabled} aria-label={t("productCategories.remove", { name: chip.name })} className="inline-flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => onChange(chips.filter((_, other) => other !== index))}><X className="size-3" aria-hidden /></button>
          </span>)}
          {!open && (full
            ? <p className="text-xs text-muted-foreground">{t("productCategories.productLimit", { max: categoryLimits.perProduct })}</p>
            : <button ref={addLink} type="button" disabled={disabled} onClick={openSearch} className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                <Plus className="size-3" aria-hidden />{t("productCategories.add")}</button>)}
        </div>
        {open && <div className="grid gap-1" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close(false); }}>
          <input ref={input} role="combobox" aria-expanded={options.length > 0} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={active !== null && options[active] ? optionId(active) : undefined}
            value={text} onChange={(event) => { setText(event.target.value); setActive(event.target.value.trim() === "" ? null : 0); }} onKeyDown={onKeyDown} placeholder={t("productCategories.searchPlaceholder")} aria-label={t("productCategories.searchPlaceholder")}
            className="h-9 w-full rounded-[var(--radius-control)] border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <ul id={listId} role="listbox" className="grid">
            {options.map((option, index) => <li key={option.kind === "existing" ? option.id : "create"} id={optionId(index)} role="option" aria-selected={index === active}
              className={`cursor-pointer rounded-sm px-2 py-1.5 text-sm ${index === active ? "bg-accent text-accent-foreground" : ""}`}
              onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)} onMouseEnter={() => setActive(index)}>{optionLabel(option)}</li>)}
          </ul>
          {message && <p role="status" className="px-2 text-xs text-muted-foreground">{message}</p>}
          {source.status === "error" && <p className="flex flex-wrap items-center gap-2 px-2 text-xs text-muted-foreground">{t("productCategories.loadError")}
            <button type="button" className="underline hover:text-foreground" onClick={source.load}>{t("productCategories.retry")}</button></p>}
        </div>}
        {error && <FieldError>{error}</FieldError>}
      </CardContent>
    </Card>
  </section>;
}
