import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Dialog } from "radix-ui";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, Search, X } from "lucide-react";
import { catalogCategoryRow } from "@core/src/features/catalog/presentation/category-row";
import type { CatalogCategory } from "@core/src/features/products/application/catalog-products";
import type { CatalogMainCategory } from "@core/src/features/products/domain/catalog-product";
import { normalizeCategoryName, type CategoryId } from "@core/src/features/products/domain/category";
import { Input } from "@core/app/components/ui/input";
import { cn } from "@core/app/lib/utils";

/**
 * The catalog has no locale yet (the brand host has none), so its texts are Spanish whatever the request language is.
 * The app-wide provider follows the request language; this hook pins `es` on the same instance. When the catalog gets a locale, only this hook changes.
 */
export function useCatalogText() {
  const { i18n } = useTranslation();
  return useMemo(() => i18n.getFixedT("es"), [i18n]);
}

/** More categories than this and the panel offers its own search. */
const panelSearchThreshold = 12;

const chipClass = "inline-flex h-8 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-[var(--radius-control)] border border-input px-3 text-sm font-medium outline-offset-2 not-aria-[current=true]:hover:bg-accent/60 aria-[current=true]:border-transparent aria-[current=true]:bg-[var(--accent-strong,var(--primary))] aria-[current=true]:text-[var(--input-surface,var(--primary-foreground))]";

type CategoryRowProps = Readonly<{
  categories: readonly CatalogCategory[];
  total: number;
  activeId: CategoryId | null;
  /** The catalog address for a category, or for «Todos» when null; it keeps the search and drops the page. */
  linkFor: (categoryId: CategoryId | null) => string;
}>;

/** The filter row between the search and the grid; a store without categories with offered products renders nothing. */
export function CatalogCategoryRow({ categories, total, activeId, linkFor }: CategoryRowProps) {
  const text = useCatalogText();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const row = useMemo(() => catalogCategoryRow(categories, activeId), [categories, activeId]);
  const list = useRef<HTMLUListElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  // The row is one line that scrolls within itself: bring the active chip into view without moving the page (scrollIntoView can).
  useEffect(() => {
    const element = list.current;
    const active = element?.querySelector<HTMLElement>('[aria-current="true"]');
    if (element && active) element.scrollLeft = Math.max(0, active.offsetLeft - 8);
  }, [activeId, categories]);
  if (categories.length === 0) return null;
  return <nav data-store-part="catalog-categories" aria-label={text("catalogCategories.rowLabel")} className="min-w-0">
    <ul ref={list} className="relative flex flex-nowrap items-center gap-2 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <li><Link data-store-part="catalog-chip" to={linkFor(null)} aria-current={activeId === null} aria-label={text("catalogCategories.allLabel", { count: total })} preventScrollReset className={chipClass}>
        {activeId === null && <Check aria-hidden="true" className="size-3.5" />}
        {text("catalogCategories.all")}<span className={cn("text-xs font-normal tabular-nums", activeId !== null && "text-muted-foreground")}>{total}</span>
      </Link></li>
      {row.visible.map((chip) => <li key={chip.id}>
        <Link data-store-part="catalog-chip" to={linkFor(chip.id)} aria-current={chip.id === activeId} aria-label={text("catalogCategories.chipLabel", { name: chip.name, count: chip.count })} title={chip.label === chip.name ? undefined : chip.name} preventScrollReset className={chipClass}>
          {chip.id === activeId && <Check aria-hidden="true" className="size-3.5" />}
          {chip.label}<span className={cn("text-xs font-normal tabular-nums", chip.id !== activeId && "text-muted-foreground")}>{chip.count}</span>
        </Link>
      </li>)}
      {row.overflow !== null && <li>
        <button ref={opener} type="button" data-store-part="catalog-chip" aria-label={text("catalogCategories.seeAllLabel", { count: row.overflow })} onClick={() => setPanelOpen(true)}
          className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap px-2 text-sm font-medium text-muted-foreground underline-offset-4 outline-offset-2 hover:underline">
          {text("catalogCategories.seeAll")}<span className="text-xs font-normal tabular-nums text-muted-foreground">{row.overflow}</span>
        </button>
      </li>}
    </ul>
    <div ref={setHost} data-store-part="catalog-categories-panel" />
    {row.overflow !== null && <CategoriesPanel opener={opener} open={panelOpen} onOpenChange={setPanelOpen} host={host} categories={categories} activeId={activeId} linkFor={linkFor} />}
  </nav>;
}

function CategoriesPanel({ opener, open, onOpenChange, host, categories, activeId, linkFor }: Omit<CategoryRowProps, "total"> & Readonly<{ opener: RefObject<HTMLButtonElement | null>; open: boolean; onOpenChange: (open: boolean) => void; host: HTMLElement | null }>) {
  const text = useCatalogText();
  const [search, setSearch] = useState("");
  const ordered = useMemo(() => [...categories].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "es", { sensitivity: "base" })), [categories]);
  const wanted = normalizeCategoryName(search);
  const shown = wanted ? ordered.filter(({ name }) => normalizeCategoryName(name).includes(wanted)) : ordered;
  const rowClass = "flex min-h-11 w-full items-start justify-between gap-3 py-3 rounded-[var(--radius-control)] px-3 text-left text-sm outline-offset-2 not-aria-[current=true]:hover:bg-accent/60 aria-[current=true]:font-medium aria-[current=true]:bg-[var(--accent-strong,var(--primary))] aria-[current=true]:text-[var(--input-surface,var(--primary-foreground))]";
  return <Dialog.Root open={open} onOpenChange={(next) => { onOpenChange(next); if (!next) setSearch(""); }}>
    <Dialog.Portal container={host}>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-foreground/20 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <Dialog.Content onCloseAutoFocus={(event) => { event.preventDefault(); opener.current?.focus(); }} className="fixed inset-x-0 bottom-0 z-50 flex max-h-[80vh] flex-col gap-3 rounded-t-[12px] border bg-background p-5 text-foreground shadow-lg outline-none sm:inset-x-auto sm:inset-y-4 sm:right-4 sm:max-h-none sm:w-[380px] sm:rounded-[12px]">
        <header className="flex items-center justify-between gap-4">
          <Dialog.Title className="text-lg font-semibold">{text("catalogCategories.panelTitle")}</Dialog.Title>
          <Dialog.Close className="inline-flex size-9 items-center justify-center rounded-[var(--radius-control)] outline-offset-2 hover:bg-accent/60" aria-label={text("catalogCategories.close")}><X aria-hidden="true" className="size-5" /></Dialog.Close>
        </header>
        <Dialog.Description className="sr-only">{text("catalogCategories.rowLabel")}</Dialog.Description>
        {categories.length > panelSearchThreshold && <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} autoComplete="off"
            placeholder={text("catalogCategories.panelSearch")} aria-label={text("catalogCategories.panelSearch")} className="h-9 pl-9" />
        </div>}
        <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
          {shown.map((category) => <li key={category.id}>
            <Link to={linkFor(category.id)} aria-current={category.id === activeId} aria-label={text("catalogCategories.chipLabel", { name: category.name, count: category.count })} className={rowClass} onClick={() => onOpenChange(false)}>
              <span className="flex min-w-0 items-start gap-2">
                {category.id === activeId && <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">{category.name}</span>
              </span>
              <span className={cn("shrink-0 tabular-nums", category.id !== activeId && "text-muted-foreground")}>{category.count}</span>
            </Link>
          </li>)}
          {shown.length === 0 && <li className="px-3 py-4 text-sm text-muted-foreground">{text("catalogCategories.panelNoMatches", { search: search.trim() })}</li>}
        </ul>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/** «Catálogo › Polos» above the product name; a product without category shows only «Catálogo». «Catálogo» goes back to the list entry when the buyer came from it, so search, page and scroll return as they were. */
export function CatalogBreadcrumb({ category, className }: Readonly<{ category: CatalogMainCategory | null; className?: string }>) {
  const text = useCatalogText();
  const location = useLocation();
  const navigate = useNavigate();
  const fromCatalog = (location.state as { fromCatalog?: boolean } | null)?.fromCatalog === true;
  const link = "text-muted-foreground underline-offset-4 hover:underline";
  return <nav aria-label={text("catalogCategories.breadcrumbLabel")} className={cn("text-xs", className)}>
    <ol className="flex flex-wrap items-center gap-1">
      <li>{fromCatalog
        ? <button type="button" className={link} onClick={() => navigate(-1)}>{text("catalogCategories.breadcrumbCatalog")}</button>
        : <Link className={link} to="/">{text("catalogCategories.breadcrumbCatalog")}</Link>}</li>
      {category && <>
        <li aria-hidden="true"><ChevronRight className="size-3 text-muted-foreground" /></li>
        <li><Link className={link} to={`/?${new URLSearchParams({ categoria: category.id })}`}>{category.name}</Link></li>
      </>}
    </ol>
  </nav>;
}
