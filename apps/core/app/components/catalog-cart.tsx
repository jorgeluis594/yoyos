import { catalogAddress } from "@core/src/features/catalog/presentation/browse-schemas";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactElement } from "react";
import { Link, useLocation } from "react-router";
import type { Money } from "@shared/money";
import { Minus, Plus, ShoppingBag, ShoppingCart } from "lucide-react";
import { Alert, AlertAction, AlertDescription } from "@core/app/components/ui/alert";
import { ProductThumbnail } from "@core/src/features/store-appearance/presentation/product-thumbnail";
import { Button } from "@core/app/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@core/app/components/ui/empty";
import { Sheet, SheetClose, SheetContent, SheetTrigger } from "@core/app/components/ui/sheet";
import { formatCurrency } from "@core/app/format-currency";
import { cn } from "@core/app/lib/utils";
import { ReducedPrice } from "@core/app/components/ui/reduced-price";
import { useCatalogText } from "@core/app/components/catalog-text";
import { freeDeliveryProgress, type CartFreeDelivery } from "@core/src/features/catalog/domain/cart-free-delivery";
import { clearCartForOrder, emptyCart, markContinued, removeLine, setLineQuantity, applyRefresh, cartSubtotal, lineAmount, lineRegularPrice, lineUnitPrice, readCart, useCatalogCart, type CatalogCart, type CatalogCartLine } from "@core/app/lib/catalog-cart-storage";
import type { CartRefreshResponse, CheckOrderResponse, ContinueResponse } from "@core/app/routes/catalog-cart";

type LineIssue = Extract<ContinueResponse, { code: "LINES_UNAVAILABLE" }>["issues"][number];
type Failure = "lines" | "closed" | "offline" | "in_doubt" | "rate_limited" | "failed";
const failures: Record<Failure, string> = {
  lines: "Algunos productos ya no están disponibles. Quítalos para continuar",
  closed: "Esta tienda ya no está recibiendo pedidos por el catálogo",
  offline: "No pudimos continuar. Revisa tu conexión",
  in_doubt: "No sabemos si tu pedido se creó. Vuelve a intentar: no se duplicará",
  rate_limited: "Hiciste muchos pedidos seguidos. Espera unos minutos y vuelve a intentar",
  failed: "No pudimos continuar. Vuelve a intentar",
};
const money = (amount: number, currency: string) => formatCurrency(amount, currency, "es");
const issueText = (issue: LineIssue) => issue.reason === "sold_out" ? "Se agotó" : issue.reason === "unavailable" ? "Ya no está disponible"
  : issue.reason === "other_currency" ? "No se puede pedir junto con los demás productos" : issue.available === 1 ? "Solo queda 1" : `Solo quedan ${issue.available}`;

const cartRoute = "/carrito";

/** The current data of the cart's variants; null when the answer is not usable. */
async function fetchCart(variantIds: string, signal?: AbortSignal): Promise<CartRefreshResponse | null> {
  const response = await fetch(`${cartRoute}?${new URLSearchParams({ v: variantIds })}`, { signal });
  return response.ok ? await response.json() as CartRefreshResponse : null;
}

let orderChecked = false;
/** Lets a test mount the storefront again as a new document load. */
export function resetOrderCheck() { orderChecked = false; }

/** Asks core whether the order the cart sent to Continuar was confirmed in the checkout; any failure leaves the cart as it is. */
async function checkOrder(companyId: string, orderId: string) {
  try {
    const response = await fetch(cartRoute, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent: "check_order", orderId }) });
    if (!response.ok) return;
    const body = await response.json() as CheckOrderResponse;
    if ("order" in body && body.order === "confirmed") clearCartForOrder(companyId, orderId);
  } catch { /* offline, rate-limited or a bad answer: the next document load or restored page asks again */ }
}

/**
 * Once per document load, and again when the back button restores a bfcache page, empties the cart whose order was confirmed.
 * Only a cart with lines whose current order id was already sent to Continuar asks, so a buyer who never continued sends nothing.
 */
function useConfirmedOrderCheck(companyId: string) {
  useEffect(() => {
    const ask = () => {
      const cart = readCart(companyId);
      if (cart.continued && cart.lines.length) void checkOrder(companyId, cart.orderId);
    };
    if (!orderChecked) { orderChecked = true; ask(); }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) ask(); };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [companyId]);
}

/** The buyer's cart inside the cart sheet: refreshes prices on open and turns into an order with **Continuar**, through the `/carrito` resource route of the brand host. */
export function CatalogCartPanel({ companyId, catalogPath }: Readonly<{ companyId: string; catalogPath: string }>) {
  const [cart, update] = useCatalogCart(companyId);
  const { pathname } = useLocation();
  const [maxQuantities, setMaxQuantities] = useState<ReadonlyMap<string, number>>(new Map());
  const [issues, setIssues] = useState<ReadonlyMap<string, LineIssue>>(new Map());
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState<CatalogCart | null>(null);
  const [freeDelivery, setFreeDelivery] = useState<CartFreeDelivery | null>(null);
  /** The subtotal to announce after **Continuar** found other prices. */
  const [repriced, setRepriced] = useState<Money | null>(null);
  const text = useCatalogText();
  const undoTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const variantIds = cart.lines.map((line) => line.variantId).join(",");

  /** Puts the current prices, stock and free delivery in the cart, and returns it updated. */
  const applyAnswer = useCallback(({ variants, freeDelivery }: CartRefreshResponse): CatalogCart => {
    setMaxQuantities(new Map(variants.map((variant) => [variant.variantId, variant.maxQuantity])));
    setFreeDelivery(freeDelivery);
    const next = applyRefresh(readCart(companyId), variants);
    update(next);
    return next;
  }, [companyId, update]);

  useEffect(() => {
    if (!variantIds) return;
    const controller = new AbortController();
    fetchCart(variantIds, controller.signal)
      .then((answer) => { if (answer) applyAnswer(answer); })
      // Offline or failed refresh: the cart keeps the prices last seen; Continuar compares them with the current ones.
      .catch(() => undefined);
    return () => controller.abort();
  }, [applyAnswer, variantIds]);
  useEffect(() => () => clearTimeout(undoTimer.current), []);

  const edit = (line: CatalogCartLine, next: CatalogCart) => {
    setFailure(null);
    setRepriced(null);
    setIssues((current) => { const without = new Map(current); without.delete(line.variantId); return without; });
    update(next);
  };
  const remove = (line: CatalogCartLine) => {
    setRemoved(cart);
    edit(line, removeLine(cart, line.variantId));
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setRemoved(null), 5000);
  };

  async function continueToCheckout(current: CatalogCart, retried = false): Promise<void> {
    if (!navigator.onLine) { setFailure("offline"); return; }
    let response: Response;
    try {
      response = await fetch(cartRoute, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "continue", orderId: current.orderId, 
          lines: current.lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity, expectedUnitPrice: lineUnitPrice(line) })) }) });
    } catch { setFailure("in_doubt"); return; }
    const body = await response.json().catch(() => null) as ContinueResponse | null;
    // The checkout lives on the app host, so the whole URL is needed; the flag lets this page ask later whether it was confirmed.
    if (body && "checkoutUrl" in body) { markContinued(companyId, current.orderId); window.location.assign(body.checkoutUrl); return; }
    if (body?.code === "ORDER_ID_CONFLICT" && !retried) {
      const fresh = { lines: current.lines, orderId: emptyCart().orderId };
      update(fresh);
      return continueToCheckout(fresh, true);
    }
    if (body?.code === "PRICES_CHANGED") {
      const answer = await fetchCart(current.lines.map((line) => line.variantId).join(",")).catch(() => null);
      const subtotal = answer && cartSubtotal(applyAnswer(answer).lines);
      if (subtotal) setRepriced(subtotal);
      else setFailure("failed");
      return;
    }
    if (body?.code === "LINES_UNAVAILABLE") {
      setIssues(new Map(body.issues.map((issue) => [issue.variantId, issue])));
      setFailure("lines");
    } else setFailure(body?.code === "CATALOG_UNAVAILABLE" ? "closed" : body?.code === "RATE_LIMITED" ? "rate_limited" : "failed");
  }
  const submit = async () => {
    setBusy(true);
    setFailure(null);
    setRepriced(null);
    try { await continueToCheckout(cart); } finally { setBusy(false); }
  };

  const undo = removed && <Alert><AlertDescription>Producto quitado</AlertDescription>
    <AlertAction><Button variant="outline" size="sm" onClick={() => { update(removed); setRemoved(null); }}>Deshacer</Button></AlertAction></Alert>;
  if (!cart.lines.length) return <div className="flex flex-col gap-4">{undo}<Empty><EmptyHeader><EmptyTitle>Tu carrito está vacío</EmptyTitle></EmptyHeader>
    {/* On the catalog itself, closing the sheet is enough and keeps the buyer's search. */}
    <SheetClose asChild>{pathname === catalogPath ? <Button>Ver productos</Button> : <Button asChild><Link to={catalogPath}>Ver productos</Link></Button>}</SheetClose></Empty></div>;
  const subtotal = cartSubtotal(cart.lines);
  const progress = freeDelivery && subtotal && freeDeliveryProgress(freeDelivery, subtotal);
  return <div className="flex flex-col gap-4">
    {undo}
    <ul className="flex flex-col divide-y">
      {cart.lines.map((line) => {
        const issue = issues.get(line.variantId);
        const max = Math.min(maxQuantities.get(line.variantId) ?? 99, 99);
        const unitPrice = lineUnitPrice(line);
        const regular = lineRegularPrice(line);
        const amount = lineAmount(line);
        const variant = Object.values(line.attributes).join(" · ");
        return <li key={line.variantId} data-store-part="cart-line" className="flex gap-3 py-3">
          <ProductThumbnail name={line.productName} url={line.imageUrl} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p data-store-part="product-name" className="line-clamp-2 font-medium">{line.productName}</p>
            {variant && <p className="text-sm text-muted-foreground">{variant}</p>}
            {issue && <p className="text-sm font-medium text-destructive">{issueText(issue)}</p>}
            <p className="text-sm text-muted-foreground tabular-nums">{unitPrice.amount < regular.amount
              ? <ReducedPrice regular={money(regular.amount, regular.currency)} price={money(unitPrice.amount, unitPrice.currency)}
                  spokenText={text("catalogDiscounts.priceBeforeAndNow", { before: money(regular.amount, regular.currency), now: money(unitPrice.amount, unitPrice.currency) })} />
              : money(unitPrice.amount, unitPrice.currency)} c/u</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1" role="group" aria-label={`Cantidad de ${line.productName}`}>
                <Button variant="outline" size="icon" aria-label="Quitar una unidad" disabled={line.quantity <= 1} onClick={() => edit(line, setLineQuantity(cart, line.variantId, line.quantity - 1))}><Minus aria-hidden="true" /></Button>
                <span className="min-w-8 text-center tabular-nums" aria-live="polite">{line.quantity}</span>
                <Button variant="outline" size="icon" aria-label="Agregar una unidad" disabled={line.quantity >= max} onClick={() => edit(line, setLineQuantity(cart, line.variantId, line.quantity + 1))}><Plus aria-hidden="true" /></Button>
              </div>
              <strong data-store-part="price" className="tabular-nums">{amount && money(amount.amount, amount.currency)}</strong>
            </div>
            <Button variant="link" className="w-fit px-0" onClick={() => remove(line)}>Quitar</Button>
          </div>
        </li>;
      })}
    </ul>
    <div className="flex flex-col gap-1 border-t pt-4">
      <p className="flex justify-between font-semibold"><span>Subtotal de productos:</span><span className="tabular-nums">{subtotal && money(subtotal.amount, subtotal.currency)}</span></p>
      <p className="text-sm text-muted-foreground">El envío se calcula en el siguiente paso</p>
    </div>
    {progress && <p data-store-part="cart-free-delivery" className="text-sm font-medium">
      {text(`catalogDiscounts.freeDelivery.${progress.kind}`, "missing" in progress ? { amount: money(progress.missing.amount, progress.missing.currency) } : {})}
      {freeDelivery.hasAtDestination && ` ${text("catalogDiscounts.freeDelivery.notAtDestination")}`}
    </p>}
    {repriced && <Alert><AlertDescription>{text("catalogDiscounts.pricesChanged", { subtotal: money(repriced.amount, repriced.currency) })}</AlertDescription></Alert>}
    {failure && <Alert variant="destructive"><AlertDescription>{failures[failure]}</AlertDescription>
      {(failure === "offline" || failure === "in_doubt" || failure === "failed") && <AlertAction><Button variant="outline" size="sm" disabled={busy} onClick={() => void submit()}>Reintentar</Button></AlertAction>}</Alert>}
    <Button size="lg" disabled={busy} aria-busy={busy} onClick={() => void submit()}><ShoppingBag aria-hidden="true" />{busy ? "Continuando…" : "Continuar"}</Button>
  </div>;
}

/** The look of the **Carrito** button: bag, label and unit count. Presentational, so the editor preview can draw it without a cart. */
export function CatalogCartButtonFace({ units, className, ...props }: Readonly<{ units: number } & Omit<ComponentProps<typeof Button>, "children">>) {
  const unitsText = `${units} ${units === 1 ? "unidad" : "unidades"}`;
  return <Button data-store-part="cart-button" variant="ghost" size="icon" className={cn("relative size-11", className)} aria-label={`Carrito, ${unitsText}`} {...props}>
    <ShoppingCart aria-hidden="true" className="size-7" />
    {units > 0 && <span data-store-part="cart-count" className="absolute -top-0.5 -right-0.5 min-w-5 rounded-full px-1 text-center text-xs leading-5 font-semibold tabular-nums">{units}</span>}
  </Button>;
}

/**
 * The cart icon of the header with the unit count; opens the cart in a side sheet. Render it inside `CatalogShell`: the sheet portals next to the button so it keeps the store theme.
 * A layout may draw another opener with `trigger` (a tab bar's «Carrito»), given the cart's units.
 */
export function CatalogCartButton({ companyId, trigger }: Readonly<{ companyId: string; trigger?: (units: number) => ReactElement }>) {
  const [cart] = useCatalogCart(companyId);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const units = cart.lines.reduce((sum, line) => sum + line.quantity, 0);
  const unitsText = `${units} ${units === 1 ? "unidad" : "unidades"}`;
  useConfirmedOrderCheck(companyId);
  return <Sheet>
    <div ref={setHost} data-store-part="cart-sheet" />
    <SheetTrigger asChild>{trigger ? trigger(units) : <CatalogCartButtonFace units={units} />}</SheetTrigger>
    <SheetContent title="Carrito" description={unitsText} container={host}>
      <div className="flex-1 overflow-y-auto p-5">
        <CatalogCartPanel companyId={companyId} catalogPath={catalogAddress({ q: "", categoryId: null, page: 1 })} />
      </div>
    </SheetContent>
  </Sheet>;
}
