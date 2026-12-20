import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from "@core/app/components/ui/combobox";
import { Label } from "@core/app/components/ui/label";
import { SelectPortalContainer } from "@core/app/components/ui/select";
import { stockVariantSearchLimits } from "@shared/contracts/stock";
import { searchVariants, type SearchVariants } from "@core/src/features/products/presentation/stock-client";
import { rowName, type SearchProduct, type SearchVariant } from "@core/src/features/products/presentation/stock-adjustment-model";

export type VariantEntry = Readonly<{ product: SearchProduct; variant: SearchVariant }>;

/** What the search shows now; `searching` keeps the previous results listed so the popup does not flicker while typing. */
export type VariantSearchView =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "searching"; previous: readonly VariantEntry[] }>
  | Readonly<{ kind: "results"; entries: readonly VariantEntry[] }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "error" }>;

const flatten = (products: readonly SearchProduct[]): readonly VariantEntry[] => products.flatMap((product) => product.variants.map((variant) => ({ product, variant })));

/**
 * The text typed and the results for it. Each change waits `delayMs` before asking (it starts at 1 character) and only the answer to the latest text is shown:
 * an answer that arrives after the text changed, or after the field unmounted, is dropped.
 */
export function useVariantSearch(search: SearchVariants = searchVariants, delayMs = 300) {
  const [text, setTextState] = useState("");
  const [view, setView] = useState<VariantSearchView>({ kind: "idle" });
  const [attempt, setAttempt] = useState(0);
  const lastEntries = useRef<readonly VariantEntry[]>([]);
  useEffect(() => {
    const typed = text.trim().slice(0, stockVariantSearchLimits.searchLength);
    if (typed === "") return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const result = await search(typed, controller.signal);
      if (controller.signal.aborted) return;
      if (!result.success) { setView({ kind: "error" }); return; }
      const entries = flatten(result.data);
      lastEntries.current = entries;
      setView(entries.length === 0 ? { kind: "empty" } : { kind: "results", entries });
    }, delayMs);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [text, attempt, search, delayMs]);
  const searching = () => setView({ kind: "searching", previous: lastEntries.current });
  return {
    text, view,
    setText: (next: string) => {
      setTextState(next);
      if (next.trim() === "") { lastEntries.current = []; setView({ kind: "idle" }); } else searching();
    },
    retry: () => { searching(); setAttempt((count) => count + 1); },
    clear: () => { lastEntries.current = []; setTextState(""); setView({ kind: "idle" }); },
  };
}
export type VariantSearchModel = ReturnType<typeof useVariantSearch>;

const entryId = (entry: VariantEntry) => entry.variant.id;
const entryLabel = (entry: VariantEntry) => `${entry.product.name} ${rowName({ ...entry.product, productName: entry.product.name, ...entry.variant })}`;
const noEntries: readonly VariantEntry[] = [];

type Props = Readonly<{
  id: string;
  label: string;
  /** `adjust` lists each variant with its stock under its product's name; `filter` lists «Producto · combinación». */
  mode: "adjust" | "filter";
  onPick: (entry: VariantEntry) => void;
  /** Variants already in the adjustment: listed but not pickable. */
  pickedIds?: ReadonlySet<string>;
  disabled?: boolean;
  /** For tests: a prepared search instead of the network one. */
  model?: VariantSearchModel;
  /** Why the field cannot be used (the limit of variants), shown under it. */
  hint?: string;
}>;

/** «Agregar variante» / «Variante»: a combobox over the company's products and variants, hidden and inactive ones included. */
export function StockVariantCombobox({ id, label, mode, onPick, pickedIds, disabled, model, hint }: Props) {
  const { t } = useTranslation();
  const own = useVariantSearch();
  const { text, view, setText, retry, clear } = model ?? own;
  const [open, setOpen] = useState(false);
  const entries = view.kind === "results" ? view.entries : view.kind === "searching" ? view.previous : noEntries;
  const message = view.kind === "searching" ? t("stock.searching") : view.kind === "empty" ? t("stock.noResults", { search: text.trim() })
    : view.kind === "error" ? t("stock.searchFailed") : null;
  return <div className={mode === "filter" ? "relative grid gap-2" : "grid gap-2"}>
    <Label htmlFor={id}>{label}</Label>
    <SelectPortalContainer.Provider value={null}>
      <Combobox<VariantEntry> items={entries} filter={null} value={null} open={open && entries.length > 0} disabled={disabled} inputValue={text}
        itemToStringLabel={entryLabel} itemToStringValue={entryId}
        onOpenChange={setOpen}
        // Only typing changes the text: picking or closing never writes a name into the field.
        onInputValueChange={(next, details) => { if (details.reason === "input-change") { setOpen(true); setText(next); } }}
        onValueChange={(entry) => { if (entry && !pickedIds?.has(entry.variant.id)) { onPick(entry); clear(); setOpen(false); } }}>
        <ComboboxInput id={id} showTrigger={false} autoComplete="off" placeholder={t("stock.searchPlaceholder")} maxLength={stockVariantSearchLimits.searchLength} />
        <ComboboxContent className="overflow-hidden">
          <ComboboxList aria-label={label} className="max-h-[min(18rem,calc(var(--available-height)-2.5rem))]">
            {(entry: VariantEntry) => <ComboboxItem key={entry.variant.id} value={entry} disabled={pickedIds?.has(entry.variant.id)}
              className="min-h-11 shrink-0 cursor-pointer flex-col items-stretch justify-center px-2.5">
              {mode === "adjust"
                ? <AdjustOption entry={entry} picked={pickedIds?.has(entry.variant.id) ?? false} />
                : <FilterOption entry={entry} />}
            </ComboboxItem>}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </SelectPortalContainer.Provider>
    {/* In the filter row the status floats under the input, so the field lines up with its neighbours; in the adjustment it keeps its own line. */}
    <div className={mode === "filter" ? "absolute inset-x-0 top-full z-10 mt-1 grid justify-items-start gap-2" : "contents"}>
      <div role="status" aria-live="polite" className={mode === "filter" ? "text-sm text-muted-foreground" : "min-h-5 text-sm text-muted-foreground"}>{message}</div>
      {view.kind === "error" && <Button type="button" variant="outline" className="w-fit" onClick={retry}>{t("stock.retry")}</Button>}
    </div>
    {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
  </div>;
}

function Marks({ entry }: Readonly<{ entry: VariantEntry }>) {
  const { t } = useTranslation();
  const marks = [entry.variant.status !== "active" ? t("stock.inactive") : null, entry.product.hidden ? t("stock.hidden") : null].filter(Boolean);
  return marks.length > 0 ? <span className="text-muted-foreground">({marks.join(", ")})</span> : null;
}

function AdjustOption({ entry, picked }: Readonly<{ entry: VariantEntry; picked: boolean }>) {
  const { t } = useTranslation();
  const name = { ...entry.product, productName: entry.product.name, ...entry.variant };
  return <>
    <span className="truncate text-xs text-muted-foreground">{entry.product.name}</span>
    <span className="flex flex-wrap items-baseline gap-x-2"><span className="font-medium">{rowName(name)}</span>
      <span className="text-muted-foreground">· {t("stock.inStock", { count: entry.variant.stock })}</span><Marks entry={entry} />
      {picked && <span className="text-muted-foreground">· {t("stock.inAdjustment")}</span>}</span>
  </>;
}

function FilterOption({ entry }: Readonly<{ entry: VariantEntry }>) {
  const name = { ...entry.product, productName: entry.product.name, ...entry.variant };
  const title = entry.product.hasOptions ? `${entry.product.name} · ${rowName(name)}` : entry.product.name;
  return <span className="flex flex-wrap items-baseline gap-x-2"><span className="font-medium">{title}</span><Marks entry={entry} /></span>;
}
