import { Fragment, useEffect, useRef, useState, type ReactNode, type SVGProps } from "react";
import { ChevronLeft, ChevronRight, Heart, House, LayoutGrid, Lock, ShoppingCart, Sparkles, Truck } from "lucide-react";
import { Link, NavLink } from "react-router";
import { catalogAddress } from "@core/src/features/catalog/presentation/browse-schemas";
import type { CatalogCategory } from "@core/src/features/products/application/catalog-products";
import { useCatalogText } from "@core/app/components/catalog-text";
import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { ProductImage } from "@core/src/shared/images/presentation/product-image";
import { CatalogGrid, CatalogProductImage, catalogPage, CatalogPriceText, headingFont, type CatalogCardProps } from "@core/app/components/catalog-sections";
import { CatalogFloatingChat, CatalogHero, useStoreChatHref } from "@core/app/components/catalog-storefront-blocks";
import { cn } from "@core/app/lib/utils";
import type { ChatTarget, HomeSectionsData, StoreProfile, StorefrontCard, StorefrontContentData } from "@core/app/storefront/storefront-data";

/**
 * The rosa layouts' own blocks, made for Bah import (mocks in `.impeccable/mocks/storefront-rosa-home/v2-*`). What has no owner
 * in the data is fixed here for this client: the banner without a hero image, the promo, the trust strip and the footer.
 * Social links are placeholders until the client sends her accounts.
 */
const rosaSocialLinks = [
  { name: "Instagram", href: "https://www.instagram.com/", Icon: InstagramGlyph },
  { name: "TikTok", href: "https://www.tiktok.com/", Icon: TikTokGlyph },
  { name: "Facebook", href: "https://www.facebook.com/", Icon: FacebookGlyph },
] as const;

const productsPath = catalogAddress({ q: "", categoryId: null, page: 1 });
const categoryPath = (id: CatalogCategory["id"]) => catalogAddress({ q: "", categoryId: id, page: 1 });
const productPath = (id: string) => `/productos/${id}`;
/** Section titles in the heading font at a firmer weight than the theme's light headings, so the sections read as a hierarchy. */
const titleFont = { ...headingFont, fontWeight: 600 };
/** The soft band behind the brand and the listing title: the primary color washed into the page background. */
const bandSurface = "bg-[linear-gradient(180deg,color-mix(in_oklab,var(--primary)_16%,var(--background)),color-mix(in_oklab,var(--primary)_10%,var(--background)))]";

/** The store's logo as a link home; its name in the heading font when there is no logo or it fails to load. */
export function RosaLogo({ store, className }: Readonly<{ store: StoreProfile; className?: string }>) {
  const [failed, setFailed] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const url = store.appearance.logoUrl;
  // The image can fail before React attaches `onError` during hydration.
  useEffect(() => {
    if (image.current?.complete && image.current.naturalWidth === 0) setFailed(true);
  }, []);
  return <Link data-store-part="header-brand" to="/" className="inline-flex min-w-0 items-center outline-offset-4">
    {url && !failed
      ? <img ref={image} src={url} alt={store.name} className={cn("h-12 w-auto object-contain mix-blend-multiply", className)} onError={() => setFailed(true)} />
      : <span className="text-2xl [overflow-wrap:anywhere]" style={headingFont}>{store.name}</span>}
  </Link>;
}

/** Inicio · Productos, from tablet up; the tab bar takes their place on a phone. */
function RosaNavLinks({ className }: Readonly<{ className?: string }>) {
  const text = useCatalogText();
  const item = ({ isActive }: { isActive: boolean }) => cn("inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium",
    isActive ? "border-primary text-[var(--link)]" : "border-transparent hover:text-[var(--link)]");
  return <nav data-store-part="rosa-nav" aria-label={text("rosaStorefront.navLabel")} className={cn("items-center gap-1", className)}>
    <NavLink to="/" end className={item}>{text("rosaStorefront.navHome")}</NavLink>
    <NavLink to="/productos" className={item}>{text("rosaStorefront.navProducts")}</NavLink>
  </nav>;
}

/** Hearts and sparkles floating on the brand band; decoration only. */
function BandDecoration() {
  const heart = "absolute fill-current text-white/70";
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
    <Heart className={cn(heart, "top-3 left-[6%] size-7 -rotate-12")} />
    <Heart className={cn(heart, "bottom-4 left-[16%] size-4 rotate-12 text-white/60")} />
    <Heart className={cn(heart, "top-2 right-[18%] size-4 rotate-6")} />
    <Heart className={cn(heart, "right-[5%] bottom-3 size-9 rotate-12 text-white/60")} />
    <Sparkles className="absolute top-5 left-[28%] size-4 text-white/80" />
    <Sparkles className="absolute right-[30%] bottom-5 size-3.5 text-white/80" />
  </div>;
}

/**
 * The top of every rosa page. `banner` (the store home) puts the logo large and centered on the pink band, with the search and the
 * cart on a white row under it; otherwise a white bar with the logo on the left and the cart on the right. `below` is a full-width
 * block under the header (the listing's title band).
 */
export function RosaHeader({ store, cart, search, banner = false, below }: Readonly<{ store: StoreProfile; cart: ReactNode; search?: ReactNode; banner?: boolean; below?: ReactNode }>) {
  // Its own part name: the themes style `header` as the shared brand row, which this header replaces.
  return <header data-store-part="rosa-header">
    {banner
      ? <>
        <div data-store-part="rosa-brand-band" className={cn("relative", bandSurface)}>
          <BandDecoration />
          <div className={`${catalogPage} relative flex justify-center py-2 md:py-3`}><RosaLogo store={store} className="h-28 max-w-[16rem] md:h-36 md:max-w-sm" /></div>
        </div>
        <div className="border-b border-border bg-card">
          <div className={`${catalogPage} flex min-h-16 items-center gap-3 py-2`}>
            <RosaNavLinks className="hidden md:flex" />
            {search && <div className="min-w-0 flex-1 md:ml-auto md:max-w-sm">{search}</div>}
            <div className="shrink-0">{cart}</div>
          </div>
        </div>
      </>
      : <div className="border-b border-border bg-card">
        <div className={`${catalogPage} flex min-h-16 items-center gap-6 py-2`}>
          <RosaLogo store={store} className="h-11 max-w-[9rem]" />
          <RosaNavLinks className="hidden md:flex" />
          <div className="ml-auto shrink-0">{cart}</div>
        </div>
      </div>}
    {below}
  </header>;
}

/** The phone's bottom bar: Inicio, Productos, the cart and WhatsApp (when the store has a chat). Hidden from tablet up. */
export function RosaTabBar({ companyId, chat }: Readonly<{ companyId: string; chat: ChatTarget | null }>) {
  const text = useCatalogText();
  const tab = "relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium";
  const navTab = ({ isActive }: { isActive: boolean }) => cn(tab, isActive ? "text-[var(--link)] before:absolute before:inset-x-4 before:top-0 before:h-0.5 before:rounded-full before:bg-primary" : "text-muted-foreground");
  return <nav data-store-part="rosa-tabs" aria-label={text("rosaStorefront.tabsLabel")}
    className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden">
    <ul className={cn("grid", chat ? "grid-cols-4" : "grid-cols-3")}>
      <li><NavLink to="/" end className={navTab}><House aria-hidden="true" className="size-6" />{text("rosaStorefront.navHome")}</NavLink></li>
      <li><NavLink to="/productos" className={navTab}><LayoutGrid aria-hidden="true" className="size-6" />{text("rosaStorefront.navProducts")}</NavLink></li>
      <li><CatalogCartButton companyId={companyId} trigger={(units) => <button type="button" data-store-part="rosa-tab-cart" className={cn(tab, "w-full text-muted-foreground")}>
        <span className="relative">
          <ShoppingCart aria-hidden="true" className="size-6" />
          {units > 0 && <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums">{units}</span>}
        </span>
        {text("rosaStorefront.navCart")}
      </button>} /></li>
      {chat && <li><TabChat chat={chat} className={cn(tab, "text-muted-foreground")} /></li>}
    </ul>
  </nav>;
}

function TabChat({ chat, className }: Readonly<{ chat: ChatTarget; className: string }>) {
  const text = useCatalogText();
  return <a data-store-part="rosa-tab-chat" href={useStoreChatHref(chat)} target="_blank" rel="noopener noreferrer" aria-label={text("catalogStorefront.floatingChatLabel")} className={className}>
    <WhatsAppGlyph aria-hidden="true" className="size-6" />{text("rosaStorefront.navWhatsapp")}
  </a>;
}

/** The end of a browsing page: the footer, the phone's tab bar and, from tablet up, the floating chat. */
export function RosaPageEnd({ store, companyId, chat }: Readonly<{ store: StoreProfile; companyId: string; chat: ChatTarget | null }>) {
  return <>
    <RosaFooter store={store} chat={chat} className="pb-20 md:pb-0" />
    <RosaTabBar companyId={companyId} chat={chat} />
    {chat && <CatalogFloatingChat chat={chat} className="hidden md:flex" />}
  </>;
}

/** A section title on a white bar with its **Ver más** and, for a carousel, its arrows. */
function SectionBar({ title, to, children }: Readonly<{ title: string; to: string; children?: ReactNode }>) {
  const text = useCatalogText();
  return <header className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] bg-card py-1.5 pr-2 pl-4 shadow-sm">
    <h2 className="min-w-0 text-lg text-foreground [overflow-wrap:anywhere]" style={titleFont}>{title}</h2>
    <div className="flex shrink-0 items-center gap-1.5">
      <Link data-store-part="home-section-more" to={to} aria-label={text("catalogStorefront.seeMoreLabel", { name: title })}
        className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-[var(--link)] underline-offset-4 hover:underline md:min-h-9 md:rounded-full md:border md:border-[var(--link)] md:px-3 md:hover:bg-accent md:hover:no-underline">{text("catalogStorefront.seeMore")}</Link>
      {children}
    </div>
  </header>;
}

/** The home's banner: the loaded hero image when there is one, otherwise a pink banner with the newest products' photos around the copy. */
export function RosaHero({ hero, items }: Readonly<{ hero: StorefrontContentData["hero"]; items: readonly StorefrontCard[] }>) {
  const text = useCatalogText();
  if (hero) return <CatalogHero hero={hero} className="aspect-auto rounded-[var(--radius-card)] shadow-md md:max-w-none" />;
  const photos = items.flatMap((item) => item.imageUrl ? [item.imageUrl] : []).slice(0, 4);
  const places = ["-top-4 -left-7 -rotate-12", "-bottom-5 -left-5 rotate-6", "-top-4 -right-7 rotate-12", "-right-5 -bottom-5 -rotate-6"];
  return <section data-store-part="rosa-hero" aria-labelledby="rosa-hero-title"
    className="relative isolate overflow-hidden rounded-[var(--radius-card)] bg-gradient-to-br from-primary to-[var(--accent-strong)] px-16 py-12 text-center text-primary-foreground shadow-md sm:px-48 sm:py-16">
    {photos.map((url, index) => <ProductImage key={url} url={url} alt="" aria-hidden="true" loading="eager"
      className={cn("absolute -z-10 size-[5.25rem] rounded-xl border-[3px] border-white/85 object-cover shadow-lg sm:size-40 sm:rounded-2xl sm:border-4", places[index])} />)}
    <Sparkles aria-hidden="true" className="absolute top-4 left-[34%] -z-10 size-4 text-white/70" />
    <Sparkles aria-hidden="true" className="absolute right-[32%] bottom-4 -z-10 size-5 text-white/70" />
    <h2 id="rosa-hero-title" className="text-2xl text-balance sm:text-4xl" style={titleFont}>{text("rosaStorefront.heroTitle")}</h2>
    <p className="mt-2 text-sm font-medium text-pretty sm:text-base">{text("rosaStorefront.heroText")}</p>
    <Link to={productsPath} className="mt-5 inline-flex min-h-11 items-center rounded-full bg-white px-6 whitespace-nowrap text-sm font-semibold text-[var(--accent-strong)] shadow-sm hover:bg-white/90">{text("rosaStorefront.heroCta")}</Link>
  </section>;
}

/** «Compra por categoría»: one photo tile per home section's category, the newest photo of it; nothing when no category has a section. */
export function RosaCategoryTiles({ sections }: Readonly<{ sections: HomeSectionsData["sections"] }>) {
  const text = useCatalogText();
  if (sections.length === 0) return null;
  return <section data-store-part="rosa-categories" aria-labelledby="rosa-categories-title" className="flex flex-col gap-3">
    <h2 id="rosa-categories-title" className="text-xl text-[var(--link)]" style={titleFont}>{text("rosaStorefront.categoriesTitle")}</h2>
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5">
      {sections.map(({ category, items }) => {
        const photo = items.find((item) => item.imageUrl)?.imageUrl ?? null;
        return <li key={category.id}>
          <Link data-store-part="rosa-category-tile" to={categoryPath(category.id)} aria-label={text("rosaStorefront.categoryLabel", { name: category.name })}
            className="group relative flex aspect-[4/3] flex-col justify-end overflow-hidden rounded-[var(--radius-card)] bg-muted p-3 shadow-sm outline-offset-4">
            {photo && <ProductImage url={photo} alt="" loading="lazy" className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-105" />}
            <span aria-hidden="true" className={cn("absolute inset-0", photo ? "bg-gradient-to-t from-black/65 via-black/15 via-45% to-transparent" : "bg-primary/80")} />
            <span className="relative text-base leading-tight font-bold text-white [overflow-wrap:anywhere] [text-shadow:0_1px_3px_rgb(0_0_0/0.5)] sm:text-lg">{category.name}</span>
            <span className="relative text-xs font-medium text-white/90 [text-shadow:0_1px_2px_rgb(0_0_0/0.5)]">{text("rosaStorefront.productCount", { count: category.count })}</span>
          </Link>
        </li>;
      })}
    </ul>
  </section>;
}

/** The white card of the rosa grids and carousels: the photo inside the card, the name in two lines and the price. */
export function RosaTileCard({ item, to }: CatalogCardProps) {
  const className = "group flex h-full flex-col gap-2 rounded-[var(--radius-card)] bg-card p-2 shadow-sm outline-offset-4 transition-shadow hover:shadow-md";
  const content = <>
    {/* The themes square card photos (`catalog-card-photo`), so the rounded corners live on this frame. */}
    <div className="relative overflow-hidden rounded-xl">
      <CatalogProductImage name={item.name} url={item.imageUrl} part="catalog-card-photo" />
      {item.soldOut && <SoldOut />}
    </div>
    <span className="line-clamp-3 min-h-[2lh] px-1 text-[13px] leading-snug font-medium [overflow-wrap:anywhere] group-hover:underline">{item.name}</span>
    <span className="mt-auto px-1 pb-1 text-base font-bold tabular-nums"><CatalogPriceText price={item.price} /></span>
  </>;
  return to
    ? <Link data-store-part="catalog-card" to={to} state={{ fromCatalog: true }} className={className}>{content}</Link>
    : <div data-store-part="catalog-card" className={className}>{content}</div>;
}

/** «Nuevo ingreso»'s card: the photo beside the name, then the price and **Añadir**, which opens the product to choose and add it. */
function RosaRowCard({ item, to }: Readonly<{ item: StorefrontCard; to: string }>) {
  const text = useCatalogText();
  return <Link data-store-part="catalog-card" to={to} state={{ fromCatalog: true }}
    className="group flex h-full flex-col gap-3 rounded-[var(--radius-card)] bg-card p-2.5 shadow-sm outline-offset-4 transition-shadow hover:shadow-md">
    <div className="flex gap-2.5">
      <div className="size-[3.75rem] shrink-0 overflow-hidden rounded-lg lg:size-20">
        <CatalogProductImage name={item.name} url={item.imageUrl} part="catalog-card-photo" />
      </div>
      <span className="line-clamp-4 min-w-0 flex-1 text-[13px] leading-snug font-medium break-words group-hover:underline">{item.name}</span>
    </div>
    <div className="mt-auto flex items-center justify-between gap-2">
      <span className={cn("text-base font-bold tabular-nums", !item.price.regular && "whitespace-nowrap")}><CatalogPriceText price={item.price} /></span>
      {item.soldOut
        ? <span data-store-part="catalog-sold-out" className="text-xs font-medium text-muted-foreground">Agotado</span>
        : <span className="rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground group-hover:bg-[var(--primary-hover)]">{text("rosaStorefront.add")}</span>}
    </div>
  </Link>;
}

function SoldOut() {
  return <span data-store-part="catalog-sold-out" className="absolute top-2 left-2 rounded-full bg-background/90 px-2 py-0.5 text-xs font-medium">Agotado</span>;
}

/** «Nuevo ingreso»: the newest products in two columns on a phone, four from desktop up. */
export function RosaNewestSection({ title, items }: Readonly<{ title: string; items: readonly StorefrontCard[] }>) {
  return <section data-store-part="home-section" className="flex flex-col gap-3">
    <SectionBar title={title} to={productsPath} />
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5">{items.map((item) => <li key={item.id}><RosaRowCard item={item} to={productPath(item.id)} /></li>)}</ul>
  </section>;
}

/** A section with the white cards in the catalog grid: «Más productos» when no category has a section of its own. */
export function RosaGridSection({ title, items }: Readonly<{ title: string; items: readonly StorefrontCard[] }>) {
  return <section data-store-part="home-section" className="flex flex-col gap-3">
    <SectionBar title={title} to={productsPath} />
    <CatalogGrid>{items.map((item) => <li key={item.id}><RosaTileCard item={item} to={productPath(item.id)} /></li>)}</CatalogGrid>
  </section>;
}

/** A category's row: native horizontal scroll with snap, plus **anterior** and **siguiente** buttons on its bar. */
export function RosaCarouselSection({ title, to, items }: Readonly<{ title: string; to: string; items: readonly StorefrontCard[] }>) {
  const text = useCatalogText();
  const track = useRef<HTMLUListElement>(null);
  const step = (direction: 1 | -1) => track.current?.scrollBy({ left: direction * track.current.clientWidth * 0.8, behavior: "smooth" });
  const arrow = "inline-flex size-9 items-center justify-center rounded-full border border-border bg-background hover:bg-accent";
  return <section data-store-part="home-section" className="flex flex-col gap-3">
    <SectionBar title={title} to={to}>
      <button type="button" data-store-part="carousel-previous" className={arrow} aria-label={text("rosaStorefront.previous", { name: title })} onClick={() => step(-1)}><ChevronLeft aria-hidden="true" className="size-4" /></button>
      <button type="button" data-store-part="carousel-next" className={arrow} aria-label={text("rosaStorefront.next", { name: title })} onClick={() => step(1)}><ChevronRight aria-hidden="true" className="size-4" /></button>
    </SectionBar>
    <ul ref={track} data-store-part="carousel" className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pt-1 pb-3 [scrollbar-width:none] sm:-mx-8 sm:scroll-px-8 sm:px-8 lg:gap-5">
      {items.map((item) => <li key={item.id} className="w-[42%] shrink-0 snap-start sm:w-[30%] lg:w-[calc((100%-3*1.25rem)/4)]">
        <RosaTileCard item={item} to={productPath(item.id)} />
      </li>)}
    </ul>
  </section>;
}

/** The client's banner between sections; fixed copy until there is content for it. */
export function RosaPromoBanner() {
  const text = useCatalogText();
  return <section data-store-part="rosa-promo" aria-labelledby="rosa-promo-title"
    className="flex flex-col items-start gap-3 rounded-[var(--radius-card)] bg-gradient-to-r from-[var(--accent-strong)] to-primary px-5 py-5 text-primary-foreground shadow-md sm:flex-row sm:items-center sm:justify-between sm:px-6">
    <div className="flex flex-col gap-0.5">
      <h2 id="rosa-promo-title" className="text-lg text-balance sm:text-xl" style={titleFont}>{text("rosaStorefront.promoTitle")}</h2>
      <p className="text-sm font-medium">{text("rosaStorefront.promoText")}</p>
    </div>
    <Link to={productsPath} className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-white px-5 text-sm font-semibold text-[var(--accent-strong)] hover:bg-white/90">{text("rosaStorefront.promoCta")}</Link>
  </section>;
}

/** **Ver todos los productos**, the outlined pill at the end of the sections. */
export function RosaSeeAll() {
  const text = useCatalogText();
  return <Link data-store-part="rosa-see-all" to={productsPath}
    className="inline-flex min-h-12 items-center justify-center self-center rounded-full border border-[var(--link)] bg-card px-7 text-sm font-semibold text-[var(--link)] hover:bg-accent">{text("rosaStorefront.seeAllProducts")}</Link>;
}

export function RosaTrustStrip() {
  const text = useCatalogText();
  const items = [
    { icon: Truck, label: text("rosaStorefront.trustShipping") },
    { icon: Lock, label: text("rosaStorefront.trustSecure") },
    { icon: WhatsAppGlyph, label: text("rosaStorefront.trustChat") },
  ];
  return <section data-store-part="rosa-trust" aria-label={text("rosaStorefront.trustLabel")} className="rounded-[var(--radius-card)] bg-card px-3 py-5 shadow-sm md:px-8">
    <ul className="grid grid-cols-3 gap-2 text-center md:flex md:justify-around">
      {items.map(({ icon: Icon, label }) => <li key={label} className="flex flex-col items-center gap-2 text-xs font-medium text-balance sm:text-sm md:flex-row md:gap-3 md:text-left">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground md:size-9 md:bg-accent md:text-[var(--accent-strong)]"><Icon aria-hidden="true" className="size-5" /></span>
        {label}
      </li>)}
    </ul>
  </section>;
}

/** The listing's band under the header: «Inicio › Productos › Rostro», the title and the search, on the soft pink of the brand band. */
export function RosaListingBand({ title, category, children }: Readonly<{ title: string; category: CatalogCategory | null; children: ReactNode }>) {
  const text = useCatalogText();
  const trail = [{ label: text("rosaStorefront.navHome"), to: "/" }, { label: text("rosaStorefront.navProducts"), to: category ? productsPath : null }, ...(category ? [{ label: category.name, to: null }] : [])];
  return <div data-store-part="rosa-listing-band" className={bandSurface}>
    <div className={`${catalogPage} flex flex-col gap-3 py-5`}>
      <nav data-store-part="rosa-breadcrumb" aria-label={text("rosaStorefront.breadcrumbLabel")} className="text-sm text-foreground/80">
        <ol className="flex flex-wrap items-center gap-1">
          {trail.map(({ label, to }, index) => <Fragment key={label}>
            {index > 0 && <li aria-hidden="true"><ChevronRight className="size-3.5" /></li>}
            <li aria-current={to === null ? "page" : undefined} className={cn(to === null && "text-foreground")}>
              {to === null ? label : <Link to={to} className="font-medium text-[var(--link)] underline-offset-4 hover:underline">{label}</Link>}
            </li>
          </Fragment>)}
        </ol>
      </nav>
      <h1 data-store-part="rosa-listing-title" className="text-2xl [overflow-wrap:anywhere] sm:text-3xl" style={{ ...headingFont, fontWeight: 700 }}>{title}</h1>
      {children}
    </div>
  </div>;
}

/** «+51 987 654 321» from the chat's digits; other countries keep their digits after the plus sign. */
function displayPhone(phone: string): string {
  const peru = /^51(\d{3})(\d{3})(\d{3})$/.exec(phone);
  return peru ? `+51 ${peru[1]} ${peru[2]} ${peru[3]}` : `+${phone}`;
}

/** The footer of every rosa page: logo and tagline, the shop's two pages, contact, social links, payment methods and copyright. */
export function RosaFooter({ store, chat, className }: Readonly<{ store: StoreProfile; chat: ChatTarget | null; className?: string }>) {
  const text = useCatalogText();
  const title = "mb-2 text-sm font-semibold";
  const link = "inline-flex min-h-9 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";
  return <footer data-store-part="rosa-footer" className={cn("mt-4 border-t border-border bg-card text-card-foreground", className)}>
    <div className={`${catalogPage} grid grid-cols-2 gap-x-6 gap-y-8 py-10 sm:grid-cols-3 lg:grid-cols-[1.5fr_1fr_1fr_1fr]`}>
      <div className="col-span-full flex flex-col items-start gap-2 lg:col-span-1">
        <RosaLogo store={store} className="h-12 max-w-[10rem]" />
        <p className="text-sm text-muted-foreground">{text("rosaStorefront.footerTagline")}</p>
      </div>
      <div>
        <h2 className={title}>{text("rosaStorefront.footerShop")}</h2>
        <ul>
          <li><Link to="/" className={link}>{text("rosaStorefront.navHome")}</Link></li>
          <li><Link to={productsPath} className={link}>{text("rosaStorefront.listingTitle")}</Link></li>
        </ul>
      </div>
      <div>
        {chat && <>
          <h2 className={title}>{text("rosaStorefront.footerContact")}</h2>
          <FooterChat chat={chat} className={link} />
        </>}
        <h2 className={cn(title, chat && "mt-4")}>{text("rosaStorefront.footerFollow")}</h2>
        <ul className="flex gap-2">{rosaSocialLinks.map(({ name, href, Icon }) => <li key={name}>
          <a href={href} target="_blank" rel="noopener noreferrer" aria-label={text("rosaStorefront.footerSocialLabel", { name })}
            className="inline-flex size-11 items-center justify-center rounded-full bg-accent text-[var(--accent-strong)] hover:bg-primary hover:text-primary-foreground"><Icon aria-hidden="true" className="size-5" /></a>
        </li>)}</ul>
      </div>
      <div className="col-span-full sm:col-span-1">
        <h2 className={title}>{text("rosaStorefront.footerPayments")}</h2>
        <p className="text-sm text-muted-foreground">{text("rosaStorefront.footerPaymentList")}</p>
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t border-border px-4 py-4 text-center text-xs text-muted-foreground">
      <p>{text("rosaStorefront.footerCopyright", { year: new Date().getFullYear(), name: store.name })}</p>
      <span aria-hidden="true">·</span>
      <p data-store-part="rosa-made-with">{text("rosaStorefront.footerMadeWith")}{" "}
        <a href="https://yoyos.lat" target="_blank" rel="noopener noreferrer" className="font-medium underline-offset-4 hover:text-foreground hover:underline">Yoyos</a>
      </p>
    </div>
  </footer>;
}

function FooterChat({ chat, className }: Readonly<{ chat: ChatTarget; className: string }>) {
  const text = useCatalogText();
  return <a data-store-part="footer-chat" href={useStoreChatHref(chat)} target="_blank" rel="noopener noreferrer" aria-label={text("catalogStorefront.floatingChatLabel")} className={cn(className, "flex-col items-start")}>
    <span>{text("rosaStorefront.navWhatsapp")}</span>
    <span className="tabular-nums">{displayPhone(chat.phone)}</span>
  </a>;
}

function InstagramGlyph(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
    <rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
  </svg>;
}

function TikTokGlyph(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
    <path d="M16.6 3c.3 2.2 1.7 3.8 3.9 4v3.2a7 7 0 0 1-3.9-1.2v6.2A5.8 5.8 0 1 1 10.8 9.4v3.3a2.5 2.5 0 1 0 2.5 2.5V3h3.3Z" />
  </svg>;
}

function FacebookGlyph(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
    <path d="M13.5 21v-7.5H16l.4-3h-2.9V8.7c0-.9.3-1.5 1.5-1.5h1.5V4.5c-.3 0-1.2-.1-2.2-.1-2.2 0-3.8 1.4-3.8 3.9v2.2H8v3h2.5V21h3Z" />
  </svg>;
}

/** WhatsApp's mark, so buyers recognise where the order continues. */
function WhatsAppGlyph(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
    <path d="M12 2.5a9.4 9.4 0 0 0-8.1 14.2L2.6 21.4l4.8-1.3A9.4 9.4 0 1 0 12 2.5Zm0 17.2a7.8 7.8 0 0 1-4-1.1l-.3-.2-2.8.8.8-2.7-.2-.3A7.8 7.8 0 1 1 12 19.7Zm4.3-5.8c-.2-.1-1.4-.7-1.6-.8-.2-.1-.4-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1a6.4 6.4 0 0 1-3.2-2.8c-.2-.4.2-.4.7-1.2.1-.1 0-.3 0-.4l-.7-1.7c-.2-.4-.4-.4-.5-.4h-.5a.9.9 0 0 0-.7.3 2.8 2.8 0 0 0-.9 2.1 4.9 4.9 0 0 0 1 2.6 11.2 11.2 0 0 0 4.3 3.8c1.6.7 2.2.7 3 .6a2.6 2.6 0 0 0 1.7-1.2 2.1 2.1 0 0 0 .2-1.2c-.1-.1-.2-.2-.4-.3Z" />
  </svg>;
}
