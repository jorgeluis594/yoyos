import { useState, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import type { PublicCheckoutResponse } from "@shared/contracts/order-checkout";
import type { BuyerPaymentView } from "@shared/contracts/orders";
import { Button } from "@core/app/components/ui/button";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { PhoneField, type PhoneFieldProps } from "@core/app/components/phone-field";
import { Input } from "@core/app/components/ui/input";
import { SelectPortalContainer } from "@core/app/components/ui/select";
import { dispatchText, type CheckoutDeliveryDraft } from "@core/app/components/checkout-delivery-fields";
import { formatCurrency } from "@core/app/format-currency";
import { splitAgencyAddress } from "@core/app/agency-address";
import { deliveryAmountText, isDeliveryGiven } from "@core/app/delivery-amount";
import { FreeDeliveryPrice } from "@core/app/components/free-delivery-price";
import { ReducedPrice } from "@core/app/components/ui/reduced-price";
import type { PublicStoreAppearance } from "@core/src/features/store-appearance/presentation/store-appearance-schemas";
import { StoreBrandHeader } from "@core/src/features/store-appearance/presentation/store-brand-header";
import { ProductThumbnail } from "@core/src/features/store-appearance/presentation/product-thumbnail";
import { StoreTheme } from "@core/src/features/store-appearance/presentation/store-theme";
import { PaidAtDestinationMark, destinationDeliveryOf, type DestinationDelivery, type DestinationExtraFee } from "@core/app/components/paid-at-destination";
import { BuyerPaymentContent } from "@core/src/features/orders/presentation/buyer-payment-content";
import { checkoutScreen } from "@core/src/features/orders/presentation/buyer-checkout-screen";
import { locationsFor } from "@shared/countries/locations";

const checkoutAmount = (money: Money, language: string) => formatCurrency(money.amount, money.currency, language);

/** Total the buyer would pay: the order total once confirmed, or the one core computed for the chosen delivery while pending. Nothing is summed here. */
export function checkoutTotal(checkout: PublicCheckoutResponse, deliveryDraft: CheckoutDeliveryDraft | null): Money | null {
  return checkout.state.kind !== "pending" ? checkout.total : deliveryDraft?.orderTotal ?? null;
}

/** What the buyer saves with what the summary shows, as core says it; null when there is nothing to show. */
export function checkoutSavings(checkout: PublicCheckoutResponse, deliveryDraft: CheckoutDeliveryDraft | null): Money | null {
  if (checkout.state.kind === "cancelled") return null;
  const savings = checkout.state.kind === "confirmed" ? checkout.savings?.withDelivery
    : deliveryDraft ? deliveryDraft.savings : checkout.savings?.beforeDelivery;
  return savings && savings.amount > 0 ? savings : null;
}

/** One coherent group of the checkout; every section shares this surface so groups read apart from each other. */
export const checkoutCard = "flex flex-col gap-4 rounded-[var(--radius-card)] border bg-card p-4 text-card-foreground sm:p-6";
const sectionTitle = "text-lg font-semibold";
const page = "mx-auto w-full max-w-5xl px-4 sm:px-8";

export function CheckoutShell({ appearance, checkout, banner, headerNotice, summary, children }: Readonly<{
  appearance: PublicStoreAppearance | null;
  checkout: Pick<PublicCheckoutResponse, "companyName" | "number" | "state">;
  /** Rendered inside the theme, above the page (the preview bar). */
  banner?: ReactNode;
  /** Under the order title: the cancelled block or the closing card, chosen by whoever knows the screen. */
  headerNotice?: ReactNode;
  /** `<CheckoutOrderSummary>`: products above the form on small screens, beside it on wide ones. */
  summary?: ReactNode;
  children: ReactNode;
}>) {
  const { t } = useTranslation();
  return <StoreTheme appearance={appearance}>{banner}
    <header>
      <div data-store-part="header" className="border-b bg-card"><div style={{ justifyContent: "var(--store-header-justify, flex-start)" }} className={`${page} flex min-h-16 items-center py-3`}><StoreBrandHeader companyName={checkout.companyName} logoUrl={appearance?.logoUrl ?? null} /></div></div>
      <div className={`${page} pt-6 pb-5 sm:pt-10 sm:pb-8`}><h1 data-store-part="order-title" className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{t("checkoutSections.order", { number: checkout.number })}</h1><p className="mt-1 text-muted-foreground">{t("checkoutSections.reviewHint")}</p>{headerNotice}</div>
    </header>
    <main className={`${page} grid gap-4 pb-12 [grid-template-areas:'products'_'main'_'totals'] lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:[grid-template-areas:'main_products'_'main_totals']`}>
      <div className="flex min-w-0 flex-col gap-4 [grid-area:main]">{children}</div>
      {summary}
    </main>
  </StoreTheme>;
}

export function CheckoutCancelledNotice() {
  const { t } = useTranslation();
  return <section data-store-part="status" className="mt-5 flex flex-col gap-1 rounded-[var(--radius-card)] border border-transparent bg-[var(--error-surface)] p-4 text-[var(--error)] sm:p-6"><h2 id="checkout-cancelled-title" tabIndex={-1} className={sectionTitle}>{t("checkoutSections.cancelledTitle")}</h2><p>{t("checkoutSections.cancelledBody")}</p></section>;
}

export function CheckoutOrderSummary({ checkout, deliveryDraft, action }: Readonly<{
  checkout: PublicCheckoutResponse; deliveryDraft: CheckoutDeliveryDraft | null;
  /** `<CheckoutConfirmAction>`, kept beside the amount it commits to. */
  action?: ReactNode;
}>) {
  const { t, i18n } = useTranslation();
  const amount = (money: Money) => checkoutAmount(money, i18n.language);
  const total = checkoutTotal(checkout, deliveryDraft);
  // The fee paid at destination shows its cost with the icon, never «Gratis», and is not part of the total.
  // `undefined` is «no delivery chosen yet»; `null` is a delivery without a price.
  const delivery: Money | null | undefined = checkout.state.kind !== "pending" ? checkout.deliveryCost : deliveryDraft?.price;
  const atDestination = checkout.state.kind !== "pending" ? destinationDeliveryOf(checkout) !== null : deliveryDraft?.deliveryPayment === "at_destination";
  // The extra fee row only exists above zero: the quoted or stored fee, with its own mark when it is paid at destination.
  const extraFee = checkout.state.kind !== "pending" ? (checkout.delivery && checkout.delivery.method !== "store" ? checkout.delivery.pricing.extraFee : null) : deliveryDraft?.extraFee ?? null;
  const deliveryCharge = checkout.state.kind !== "pending" ? checkout.deliveryCharge : deliveryDraft?.deliveryCharge;
  const given = delivery && isDeliveryGiven(delivery, deliveryCharge, atDestination ? "at_destination" : "prepaid") ? delivery : null;
  const savings = checkoutSavings(checkout, deliveryDraft);
  const totalLabel = t(checkout.state.kind === "pending" ? "checkoutSections.total" : "checkoutSections.orderTotal");
  return <>
    <section aria-labelledby="products-title" data-store-part="card" className={`${checkoutCard} [grid-area:products]`}><h2 id="products-title" data-store-part="section-title" className={sectionTitle}>{t("checkoutSections.products")}</h2>
      <ul>{checkout.items.map((item, index) => <li key={index} data-store-part="product-row" className="flex items-center gap-3">
        <ProductThumbnail name={item.productName} url={item.imageUrl} />
        <div className="min-w-0 flex-1 break-words"><p data-store-part="product-name" className="font-medium">{item.productName}</p>{Object.keys(item.variantAttributes).length > 0 && <p data-store-part="product-meta" className="text-sm text-muted-foreground">{Object.values(item.variantAttributes).join(" · ")}</p>}<p data-store-part="product-meta" className="text-sm text-muted-foreground tabular-nums">{item.quantity} × {item.regularUnitPrice
          ? <ReducedPrice regular={amount(item.regularUnitPrice)} price={amount(item.unitPrice)} spokenText={t("checkoutCustomer.priceBefore", { regular: amount(item.regularUnitPrice), price: amount(item.unitPrice) })} />
          : amount(item.unitPrice)}</p></div>
        <span data-store-part="price" className="shrink-0 font-medium tabular-nums">{amount(item.subtotal)}</span></li>)}</ul>
    </section>
    <section aria-label={totalLabel} data-store-part="card" className={`${checkoutCard} self-start [grid-area:totals] lg:sticky lg:top-6`}>
      <dl className="flex flex-col gap-2 text-sm">
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{t("checkoutSections.subtotal")}</dt><dd className="tabular-nums">{amount(checkout.itemsTotal)}</dd></div>
        {checkout.discountAmount && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{t("checkoutCustomer.discount")}</dt><dd className="tabular-nums">−{amount(checkout.discountAmount)}</dd></div>}
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{t("checkoutSections.delivery")}{delivery && atDestination && <PaidAtDestinationMark layout="underLabel" />}</dt>
          <dd data-store-part={given || (delivery?.amount === 0 && !atDestination) ? "free" : undefined} className={delivery ? "tabular-nums" : "text-muted-foreground"}>{delivery === undefined ? t("checkoutSections.selectOption") : given ? <FreeDeliveryPrice cost={given} /> : deliveryAmountText(delivery, atDestination ? "at_destination" : "prepaid", t, i18n.language, "checkoutSections.free")}</dd></div>
        {extraFee && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{extraFee.name}{extraFee.payment === "at_destination" && <PaidAtDestinationMark layout="underLabel" />}</dt>
          <dd className="tabular-nums">{amount(extraFee.amount)}</dd></div>}
        <div data-store-part="total" className="mt-2 flex items-baseline justify-between gap-4 border-t pt-4"><dt data-store-part="total-label" className="text-base font-semibold">{totalLabel}</dt><dd data-store-part="total-amount" className={total ? "text-2xl font-semibold tabular-nums" : "text-muted-foreground"}>{total ? amount(total) : t("checkoutSections.selectDelivery")}</dd></div>
        {savings && <div data-store-part="savings" className="flex justify-between gap-4 font-medium"><dt>{t("checkoutCustomer.savings")}</dt><dd className="tabular-nums">{amount(savings)}</dd></div>}
      </dl>
      {action}
    </section>
  </>;
}

type PhoneControl = Omit<PhoneFieldProps, "id" | "invalid" | "describedBy">;

/** The content of the review form; whoever renders it supplies the `<form>`. */
export function CheckoutReviewFields({ message, document, name, nameError, phone, phoneError, lookupStatus, invoice, recipient, delivery }: Readonly<{
  message: string | null;
  /** «Documento (opcional)», first because it is what finds the customer. */
  document?: ReactNode;
  /** `<CheckoutLookupStatus>`, the screen reader status of the autocomplete; it takes no room. */
  lookupStatus?: ReactNode;
  /** «Necesito factura» and its fields, after «Celular». */
  invoice?: ReactNode;
  name: ComponentProps<typeof Input>; nameError?: string;
  phone: PhoneControl; phoneError?: string;
  /** «Otra persona recibe el pedido»; leave it out when the delivery keeps the recipient it already has. */
  recipient?: Readonly<{ other: boolean; onOtherChange: (other: boolean) => void; name: ComponentProps<typeof Input>; nameError?: string; phone: PhoneControl; phoneError?: string }>;
  /** The delivery fieldset (`<CheckoutDeliveryFields>`). */
  delivery: ReactNode;
}>) {
  const { t } = useTranslation();
  // The selects open inside the card, so their lists take the store theme instead of the page's default look.
  const [card, setCard] = useState<HTMLElement | null>(null);
  const [deliveryCard, setDeliveryCard] = useState<HTMLElement | null>(null);
  return <>
    {message && <p role="alert" data-store-part="status" className="rounded-[var(--radius-card)] border border-transparent bg-[var(--error-surface)] p-4 text-[var(--error)]">{message}</p>}
    <section ref={setCard} aria-labelledby="buyer-title" data-store-part="card" className={checkoutCard}><SelectPortalContainer.Provider value={card}><h2 id="buyer-title" data-store-part="section-title" className={sectionTitle}>{t("checkoutSections.yourData")}</h2><div data-store-part="field-group" className="flex flex-col gap-4">
      {document}
      <Field data-store-part="field" data-invalid={Boolean(nameError)}><FieldLabel htmlFor="buyer-name">{t("checkoutSections.name")}</FieldLabel><Input {...name} id="buyer-name" autoComplete="name" required aria-invalid={Boolean(nameError)} aria-describedby={nameError ? "name-error" : undefined} />{nameError && <FieldError id="name-error">{nameError}</FieldError>}</Field>
      <Field data-store-part="field" data-invalid={Boolean(phoneError)}><FieldLabel htmlFor="buyer-phone">{t("checkoutSections.phone")}</FieldLabel><PhoneField {...phone} id="buyer-phone" required invalid={Boolean(phoneError)} describedBy={phoneError ? "phone-error" : undefined} />{phoneError && <FieldError id="phone-error">{phoneError}</FieldError>}</Field>
      {lookupStatus}
      {invoice}
      {recipient && <>
        <Field data-store-part="field" orientation="horizontal"><Checkbox id="other-recipient" checked={recipient.other} aria-describedby="other-recipient-hint" onCheckedChange={checked => recipient.onOtherChange(checked === true)} />
          <FieldContent><FieldLabel htmlFor="other-recipient">{t("checkoutRecipient.other")}</FieldLabel><FieldDescription id="other-recipient-hint">{t("checkoutRecipient.otherHint")}</FieldDescription></FieldContent></Field>
        {recipient.other && <>
          <Field data-store-part="field" data-invalid={Boolean(recipient.nameError)}><FieldLabel htmlFor="recipient-name">{t("checkoutRecipient.name")}</FieldLabel><Input {...recipient.name} id="recipient-name" autoComplete="off" required aria-invalid={Boolean(recipient.nameError)} aria-describedby={recipient.nameError ? "recipient-name-error" : undefined} />{recipient.nameError && <FieldError id="recipient-name-error">{recipient.nameError}</FieldError>}</Field>
          <Field data-store-part="field" data-invalid={Boolean(recipient.phoneError)}><FieldLabel htmlFor="recipient-phone">{t("checkoutRecipient.phone")}</FieldLabel><PhoneField {...recipient.phone} id="recipient-phone" required invalid={Boolean(recipient.phoneError)} describedBy={recipient.phoneError ? "recipient-phone-error" : undefined} />{recipient.phoneError && <FieldError id="recipient-phone-error">{recipient.phoneError}</FieldError>}</Field>
        </>}
      </>}</div>
    </SelectPortalContainer.Provider></section>
    <div ref={setDeliveryCard} data-store-part="card" className={checkoutCard}><SelectPortalContainer.Provider value={deliveryCard}>{delivery}</SelectPortalContainer.Provider></div>
  </>;
}

/** The single confirmation button; `form` ties it to the review form when it renders outside it. */
export function CheckoutConfirmAction({ form, type, disabled, pending }: Readonly<{ form?: string; type: "submit" | "button"; disabled: boolean; pending: boolean }>) {
  const { t } = useTranslation();
  return <div className="flex flex-col gap-3">
    <Button form={form} type={type} disabled={disabled} className="h-12 w-full text-base">{pending ? t("checkoutSections.confirming") : t("checkoutSections.confirm")}</Button>
    <p className="text-center text-sm text-muted-foreground text-pretty">{t("checkoutSections.confirmNote")}</p>
  </div>;
}

type Delivery = NonNullable<PublicCheckoutResponse["delivery"]>;
/** A place as the buyer reads it, as lines: the name first when it has one, then the street, the district line and any reference or instructions (muted). */
type PlaceLines = Readonly<{ label: "agency" | "address" | "pickupPoint"; name: string | null; lines: readonly string[]; notes: readonly string[] }>;

// The stored place says its own country; the names as stored when that country has no catalog.
const areaLine = (place: Readonly<{ country: string; districtCode: string; district: string; province: string; department: string }>) => {
  const { district, province, department } = locationsFor(place.country)?.districtPlaceNames(place) ?? place;
  return [district, province, department].join(", ");
};

/** Where the order goes: the agency, the home address or the pickup point, split into the lines the summary shows. */
function placeLines(delivery: Delivery, reference: (text: string) => string): PlaceLines {
  if (delivery.method === "agency") {
    const { street, reference: agencyReference } = splitAgencyAddress(delivery.agency.address);
    return { label: "agency", name: delivery.agency.name, lines: [street, areaLine(delivery.agency.location)], notes: agencyReference ? [reference(agencyReference)] : [] };
  }
  if (delivery.method === "home") return { label: "address", name: null, lines: [delivery.destination.address, areaLine(delivery.destination)], notes: delivery.destination.instructions ? [delivery.destination.instructions] : [] };
  return { label: "pickupPoint", name: delivery.pickupPoint.name, lines: [delivery.pickupPoint.address], notes: delivery.pickupPoint.instructions ? [delivery.pickupPoint.instructions] : [] };
}

/** One label/value pair; the label takes the theme's field-label style, so the five themes keep one structure. */
function DetailRow({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <><dt data-slot="label" className="text-xs font-medium text-muted-foreground sm:pt-0.5">{label}</dt><dd className="mb-3 min-w-0 break-words last:mb-0 sm:mb-0">{children}</dd></>;
}

/** «Datos del comprador» as a label/value list: name, phone, delivery mode and, when there is one, where it goes. */
export function CheckoutBuyerDetails({ buyer, delivery, dispatch }: Readonly<{ buyer: PublicCheckoutResponse["buyer"]; delivery: PublicCheckoutResponse["delivery"]; dispatch?: PublicCheckoutResponse["dispatch"] }>) {
  const { t, i18n } = useTranslation();
  if (!buyer) return null;
  const place = delivery ? placeLines(delivery, reference => t("checkoutSections.reference", { reference })) : null;
  return <section data-store-part="card" className={checkoutCard}><h2 data-store-part="section-title" className={sectionTitle}>{t("checkoutSections.buyerDetails")}</h2>
    <dl data-testid="buyer-details" className="grid grid-cols-1 gap-y-1 sm:grid-cols-[minmax(6rem,max-content)_1fr] sm:gap-x-8 sm:gap-y-4">
      <DetailRow label={t("checkoutSections.name")}>{buyer.name}</DetailRow>
      <DetailRow label={t("checkoutSections.phone")}><span className="tabular-nums">{buyer.phone}</span></DetailRow>
      {delivery && <DetailRow label={t("checkoutSections.delivery")}>{t(`checkoutDelivery.method.${delivery.method}`)}</DetailRow>}
      {place && <DetailRow label={t(`checkoutSections.${place.label}`)}>
        {place.name && <span className="block font-medium">{place.name}</span>}
        {place.lines.map((line, index) => <span key={index} className={`block ${place.name ? "text-muted-foreground" : ""}`}>{line}</span>)}
        {place.notes.map((note, index) => <span key={index} className="mt-1 block text-sm text-muted-foreground">{note}</span>)}
      </DetailRow>}
      {dispatch && <DetailRow label={t("checkoutDelivery.dispatch")}>{t("checkoutDelivery.dispatchSummary", dispatchText(dispatch, i18n.language))}</DetailRow>}
    </dl></section>;
}

export function CheckoutPayment({ view, notice, onReportSettled, destinationDelivery, destinationExtraFee }: Readonly<{ view: BuyerPaymentView; notice?: ReactNode; onReportSettled?: () => void; destinationDelivery?: DestinationDelivery | null; destinationExtraFee?: DestinationExtraFee | null }>) {
  const { t } = useTranslation();
  const screen = checkoutScreen({ state: "confirmed", view });
  if (screen.kind !== "payment" && screen.kind !== "paid" && screen.kind !== "payment_unavailable") return null;
  return <section aria-label={t("checkoutSections.payment")} className="flex flex-col gap-4">{notice}<BuyerPaymentContent screen={screen} onReportSettled={onReportSettled} destinationDelivery={destinationDelivery} destinationExtraFee={destinationExtraFee} /></section>;
}
