import { useEffect, useEffectEvent, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { isRouteErrorResponse, Link } from "react-router";
import { Search } from "lucide-react";
import { StoreBrandHeader } from "@core/src/features/store-appearance/presentation/store-brand-header";
import { StoreTheme } from "@core/src/features/store-appearance/presentation/store-theme";
import type { PublicStoreAppearance } from "@core/src/features/store-appearance/presentation/store-appearance-schemas";
import type { CatalogCard, CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import { formatCurrency } from "@core/app/format-currency";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { ReducedPrice } from "@core/app/components/ui/reduced-price";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { cn } from "@core/app/lib/utils";
import { useCatalogText } from "@core/app/components/catalog-text";
import { CatalogAnnouncementBar, CatalogFloatingChat } from "@core/app/components/catalog-storefront-blocks";
import type { StorefrontChrome } from "@core/app/storefront/storefront-data";
import type { Money } from "@shared/money";

export const catalogPage = "mx-auto w-full max-w-5xl px-4 sm:px-8";
export const catalogHeaders = { "Referrer-Policy": "no-referrer" };
export const catalogMeta = (title: string) => [{ title }, { name: "robots", content: "noindex, nofollow" }];

export const formatCatalogAmount = (money: Money) => formatCurrency(money.amount, money.currency, "es");
/** `from` is the translated «Desde», said before the lowest of several prices. */
export const formatCatalogPrice = ({ kind, amount }: CatalogProduct["price"], from: string) =>
  kind === "from" ? `${from} ${formatCatalogAmount(amount)}` : formatCatalogAmount(amount);

/** A card or product price: with a promotion, the regular price struck through before the reduced one. */
export function CatalogPriceText({ price }: Readonly<{ price: CatalogProduct["price"] }>) {
  const text = useCatalogText();
  const { kind, amount, regular } = price;
  if (!regular) return formatCatalogPrice(price, text("catalogDiscounts.from"));
  const [before, now] = [formatCatalogAmount(regular), formatCatalogAmount(amount)];
  const from = kind === "from" ? `${text("catalogDiscounts.from")} ` : "";
  return <>{from && <span aria-hidden="true">{from}</span>}<ReducedPrice regular={before} price={now}
    spokenText={`${from}${text("catalogDiscounts.priceBeforeAndNow", { before, now })}`} /></>;
}

/**
 * The store's theme paints every buyer page of the catalog, with the same scope and fixed color scheme as the checkout. `cart` is the cart icon at the end of the header; the store logo and name link to the catalog home unless `linkHome` is false (the inert editor preview).
 * A layout may replace the brand row with its own `header` and add a `footer` after the page.
 */
export function CatalogShell({ appearance, storeName, cart, linkHome = true, chrome, header, footer, children }: Readonly<{
  appearance: PublicStoreAppearance; storeName: string; cart?: ReactNode; linkHome?: boolean; chrome?: StorefrontChrome | null; header?: ReactNode; footer?: ReactNode; children: ReactNode;
}>) {
  return <StoreTheme appearance={appearance} surface="catalog">
    <div className="flex min-h-screen flex-col text-foreground">
      {chrome?.announcement && <CatalogAnnouncementBar text={chrome.announcement} />}
      {/* The empty first column mirrors the cart icon, so the store name stays centered on the page. */}
      {header ?? <header data-store-part="header"><div className={`${catalogPage} grid min-h-16 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 pt-4 pb-1`}>
        <div className="col-start-2 flex min-w-0 justify-center"><StoreBrandHeader companyName={storeName} logoUrl={appearance.logoUrl} to={linkHome ? "/" : undefined} /></div>
        {cart && <div className="col-start-3 flex justify-end">{cart}</div>}
      </div></header>}
      <main className={cn(catalogPage, "flex flex-1 flex-col gap-5 pt-3", footer ? "pb-12" : "pb-24")}>{children}</main>
      {footer}
      {chrome?.chat && <CatalogFloatingChat chat={chrome.chat} />}
    </div>
  </StoreTheme>;
}

/** The search field of the catalog, a pill with its magnifier; the editor preview passes `readOnly` to draw it inert. */
export function CatalogSearchField({ className, ...props }: Omit<ComponentProps<typeof Input>, "type" | "placeholder" | "aria-label" | "autoComplete">) {
  const text = useCatalogText();
  return <div className="relative">
    <Search data-store-part="catalog-search-icon" aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2" />
    <Input data-store-part="catalog-search" type="search" maxLength={80} placeholder={text("catalogStorefront.searchPlaceholder")} aria-label={text("catalogStorefront.searchLabel")} autoComplete="off" className={cn("h-12 pr-4 pl-12", className)} {...props} />
  </div>;
}

/** The product grid, with the columns and gaps the catalog uses. */
export function CatalogGrid({ children, ...props }: ComponentProps<"ul">) {
  return <ul className="grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-4 lg:gap-x-5 lg:gap-y-5" {...props}>{children}</ul>;
}

/** Empty cards in the grid's shape, while products load. */
export function ProductGridSkeleton({ count = 8 }: Readonly<{ count?: number }>) {
  return <CatalogGrid aria-busy="true" aria-label="Cargando productos">
    {Array.from({ length: count }, (_, index) => <li key={index} data-slot="card-placeholder" className="flex flex-col gap-2">
      <Skeleton className="aspect-square w-full" /><Skeleton className="h-4 w-3/4" /><Skeleton className="h-4 w-1/3" />
    </li>)}
  </CatalogGrid>;
}

/** A card of the grid: the square photo, the name and the price. Without `to` it is inert, for the editor preview. */
export type CatalogCardProps = Readonly<{ item: Omit<CatalogCard, "id">; to?: string }>;
export function CatalogProductCard({ item, to }: CatalogCardProps) {
  const className = "group flex h-full flex-col gap-1.5 rounded-[var(--radius-card)] outline-offset-4";
  const content = <>
    <div className="relative">
      <CatalogProductImage name={item.name} url={item.imageUrl} part="catalog-card-photo" />
      {item.soldOut && <span data-store-part="catalog-sold-out" className="absolute top-2 left-2 rounded-full bg-background/90 px-2 py-0.5 text-xs font-medium">Agotado</span>}
    </div>
    <span data-store-part="product-name" className="mt-1.5 line-clamp-2 text-sm group-hover:underline">{item.name}</span>
    <span data-store-part="price" className="font-semibold"><CatalogPriceText price={item.price} /></span>
  </>;
  return to
    ? <Link data-store-part="catalog-card" to={to} state={{ fromCatalog: true }} className={className}>{content}</Link>
    : <div data-store-part="catalog-card" className={className}>{content}</div>;
}

/** Without photo, or when it fails to load, a neutral block with the initial; never a broken image. `priority` loads it first (the product page primary); `onSettled` reports that it loaded or failed. */
export function CatalogProductImage({ name, url, part, className, priority = false, onSettled }: Readonly<{ name: string; url: string | null; part: "catalog-card-photo" | "catalog-product-photo"; className?: string; priority?: boolean; onSettled?: () => void }>) {
  const [failed, setFailed] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const settled = useEffectEvent(() => onSettled?.());
  // The image can load or fail before React attaches its handlers during hydration.
  useEffect(() => {
    if (!image.current?.complete) return;
    if (image.current.naturalWidth === 0) setFailed(true);
    settled();
  }, []);
  const frame = cn("aspect-square w-full overflow-hidden rounded-[var(--radius-card)] bg-muted", className);
  // Without a URL there is nothing to wait for, so the page can release what depends on it.
  useEffect(() => { if (!url) settled(); }, [url]);
  if (!url || failed) return <div data-store-part={part} className={cn(frame, "flex items-center justify-center text-4xl font-semibold text-muted-foreground")} aria-hidden="true">
    {name.trim().charAt(0).toUpperCase()}
  </div>;
  return <div data-store-part={part} className={frame}>
    <img ref={image} src={url} alt="" loading={priority ? "eager" : "lazy"} fetchPriority={priority ? "high" : undefined} className="size-full object-cover"
      onLoad={onSettled} onError={() => { setFailed(true); onSettled?.(); }} />
  </div>;
}

export const headingFont = { fontFamily: "var(--store-font-heading, inherit)", fontWeight: "var(--store-weight-heading, 600)" };

/** The store's own «No encontramos esta página», in its theme, for any path the brand host does not serve. */
export function StoreNotFound({ storeName, appearance, chrome }: Readonly<{ storeName: string; appearance: PublicStoreAppearance; chrome?: StorefrontChrome | null }>) {
  return <CatalogShell appearance={appearance} storeName={storeName} chrome={chrome}>
    <title>{`No encontramos esta página · ${storeName}`}</title>
    <meta name="robots" content="noindex, nofollow" />
    <section className="flex flex-col items-start gap-4 py-6">
      <h1 className="text-2xl font-semibold" style={headingFont}>No encontramos esta página</h1>
      <p className="text-muted-foreground">Revisa el link o mira los productos de la tienda.</p>
      <Button asChild><Link to="/">Volver al catálogo</Link></Button>
    </section>
  </CatalogShell>;
}

export function CatalogMessage({ title, children }: Readonly<{ title: string; children?: ReactNode }>) {
  return <main className="mx-auto flex max-w-lg flex-col items-start gap-4 p-6"><title>{title}</title><meta name="robots" content="noindex, nofollow" /><h1 className="text-2xl font-semibold">{title}</h1>{children}</main>;
}

export function CatalogLoadError() {
  return <CatalogMessage title="No pudimos cargar el catálogo. Revisa tu conexión">
    {/* A full reload retries even when the failure happened during a client navigation. */}
    <Button asChild><a href="">Reintentar</a></Button>
  </CatalogMessage>;
}

/** The error boundary of the catalog routes: a hidden or missing store is «Catálogo no disponible», any other failure the load error. */
export function CatalogRouteError({ error }: Readonly<{ error: unknown }>) {
  const text = useCatalogText();
  if (isRouteErrorResponse(error) && error.status === 404) return <CatalogMessage title={text("catalogStorefront.unavailableTitle")} />;
  return <CatalogLoadError />;
}
