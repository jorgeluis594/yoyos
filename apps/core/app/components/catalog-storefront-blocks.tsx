import { useEffect, useRef, useState, type ReactNode } from "react";
import { MessageCircle } from "lucide-react";
import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { PaymentMethodName } from "@core/src/features/catalog/domain/payment-method-names";
import { useCatalogText } from "@core/app/components/catalog-text";
import { Button } from "@core/app/components/ui/button";
import { cn } from "@core/app/lib/utils";
import { chatLink, type ChatText } from "@core/app/storefront/chat-link";
import type { ChatTarget, StorefrontContentData } from "@core/app/storefront/storefront-data";
import type { ProductPurchase } from "@core/app/storefront/use-product-purchase";

/** The strip above the header with the store's announcement, in the primary colors; it scrolls away with the page. */
export function CatalogAnnouncementBar({ text }: Readonly<{ text: string }>) {
  const catalogText = useCatalogText();
  return <section data-store-part="announcement" aria-label={catalogText("catalogStorefront.announcementLabel")}
    className="bg-primary px-4 py-2 text-center text-sm font-medium text-primary-foreground text-balance">{text}</section>;
}

/**
 * The home's hero: a 4:3 box that reserves its space before the image loads and never crops it. When the image fails to load
 * the block renders nothing, so no empty box stays (the page shifts once). An image that failed while the server-rendered page
 * loaded fires `error` before hydration attaches the handler, so the mount also checks it.
 */
export function CatalogHero({ hero, className }: Readonly<{ hero: NonNullable<StorefrontContentData["hero"]>; className?: string }>) {
  const [failed, setFailed] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (image.current?.complete && image.current.naturalWidth === 0) setFailed(true);
  }, []);
  if (failed) return null;
  return <div data-store-part="hero" className={cn("mx-auto aspect-[4/3] w-full overflow-hidden md:max-w-[640px]", className)}>
    <img ref={image} src={hero.url} alt={hero.alt} width={1600} height={1200} loading="eager" fetchPriority="high"
      className="size-full object-contain" onError={() => setFailed(true)} />
  </div>;
}

/** The typed translator takes literal keys, so each template is bound once here. */
function chatTextOf(text: ReturnType<typeof useCatalogText>): ChatText {
  return {
    store: (values) => text("catalogStorefront.storeMessage", values),
    product: (values) => text("catalogStorefront.productMessage", values),
    productOptions: (values) => text("catalogStorefront.productOptionsMessage", values),
  };
}

/** The `wa.me` link that opens a chat with the store, for any block that offers one. */
export function useStoreChatHref(chat: ChatTarget) {
  const text = useCatalogText();
  return chatLink(chat, { kind: "store" }, chatTextOf(text));
}

function ChatGlyph() {
  return <MessageCircle aria-hidden="true" className="size-7" />;
}

/** A 56 px round link at the bottom right; the primary fill with its text color for the glyph and a 2 px edge in the text color. It hides itself under any open dialog (store-theme.css). */
export function CatalogFloatingChat({ chat, className }: Readonly<{ chat: ChatTarget; className?: string }>) {
  const text = useCatalogText();
  const href = useStoreChatHref(chat);
  return <a data-store-part="chat-float" href={href} target="_blank" rel="noopener noreferrer" aria-label={text("catalogStorefront.floatingChatLabel")}
    className={cn("fixed right-4 bottom-4 z-40 flex size-14 items-center justify-center rounded-full border-2 border-foreground bg-primary text-primary-foreground shadow-md", className)}>
    <ChatGlyph />
  </a>;
}

/** The secondary button under **Agregar al carrito**: outlined, never filled with the primary color. */
export function CatalogChatOrder({ chat, product, purchase }: Readonly<{ chat: ChatTarget; product: Pick<CatalogProduct, "id" | "name">; purchase: Pick<ProductPurchase, "variant"> }>) {
  const text = useCatalogText();
  const options = purchase.variant ? Object.values(purchase.variant.attributes) : [];
  const href = chatLink(chat, { kind: "product", product: { id: product.id, name: product.name }, options }, chatTextOf(text));
  return <Button asChild variant="outline" size="lg" className="h-11">
    <a data-store-part="chat-order" href={href} target="_blank" rel="noopener noreferrer" aria-label={text("catalogStorefront.orderByChatLabel")}>
      <ChatGlyph />{text("catalogStorefront.orderByChat")}
    </a>
  </Button>;
}

/** «Precio unitario» in small text; the page puts it directly above the price. */
export function CatalogUnitPriceCaption() {
  const text = useCatalogText();
  return <p data-store-part="unit-price-caption" className="text-sm text-muted-foreground">{text("catalogStorefront.unitPrice")}</p>;
}

/** The names a buyer reads for the store's payment methods: «Yape», «Transferencia BCP». */
export function usePaymentMethodNames(methods: readonly PaymentMethodName[] | null): readonly string[] {
  const text = useCatalogText();
  return (methods ?? []).map((method) => method.kind === "wallet" ? method.provider : text("catalogStorefront.transfer", { bank: method.bank }));
}

/** «Medios de pago: Yape · Transferencia BCP»; nothing when the store offers no method. */
export function CatalogPaymentMethods({ methods }: Readonly<{ methods: readonly PaymentMethodName[] | null }>): ReactNode {
  const text = useCatalogText();
  const names = usePaymentMethodNames(methods);
  if (names.length === 0) return null;
  return <p data-store-part="payment-methods" className="text-sm text-muted-foreground">{text("catalogStorefront.paymentMethods", { methods: names.join(" · ") })}</p>;
}
