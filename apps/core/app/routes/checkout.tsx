import { useState } from "react";
import { useController, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckoutDeliveryFields, type CheckoutDeliveryDraft } from "@core/app/components/checkout-delivery-fields";
import { redirect, data, isRouteErrorResponse, useFetcher, useLoaderData, useParams, type ActionFunctionArgs, type LoaderFunctionArgs, type ShouldRevalidateFunctionArgs } from "react-router";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { CheckoutConfirmAction, CheckoutOrderSummary, CheckoutReviewFields, CheckoutShell, checkoutTotal } from "@core/app/components/checkout-sections";
import { CheckoutStateView } from "@core/app/components/checkout-state-view";
import { brandHostCompanyContext } from "@core/app/brand-host-context";
import { orders } from "@core/src/features/orders/composition";
import { parseBuyer, parseCheckoutInvoice, type CheckoutAccess, type CheckoutBuyer } from "@core/src/features/orders/domain/checkout";
import { parseCustomerDocument } from "@core/src/features/customers/domain/customer";
import { checkoutFormSchema, otherPersonReceives, type CheckoutForm } from "@core/app/checkout-recipient";
import { internationalPhonePattern, savedPhoneForForm } from "@shared/phone";
import { recipientForCheckout, recipientForKeptDelivery, withBuyerAsRecipient } from "@core/src/features/orders/domain/checkout-recipient";
import { parseRatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import type { CheckoutDeliveryChange, CheckoutPage } from "@core/src/features/orders/application/checkout";
import type { Money } from "@shared/money";
import { deliverySettings } from "@core/src/features/delivery-settings";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { DeliveryCoverage } from "@shared/delivery-coverage";
import { bindCompanyToRequest, bindRequestOperation, log } from "@core/src/shared/infrastructure/logger";
import { buyerPaymentViewSchema, type BuyerPaymentView } from "@shared/contracts/orders";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { parseCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";
import { defaultStoreTheme } from "@shared/store-themes";
import type { ColorSchemeHandle } from "@core/app/color-scheme";
import { publicStoreAppearanceSchema, type PublicStoreAppearance } from "@core/src/features/store-appearance/presentation/store-appearance-schemas";
import { checkoutPathSchema, checkoutDeliveryOptionsSchema, checkoutLookupSchema, confirmCheckoutDeliverySchema, publicCheckoutSchema, type CheckoutDeliveryOptions, type PublicCheckoutResponse } from "@shared/contracts/order-checkout";

const privacyHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
export const headers = () => privacyHeaders;
// A rejected confirmation keeps the buyer's input; a successful one redirects here and needs the payment view.
export const shouldRevalidate = ({ formMethod, actionResult, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  formMethod?.toUpperCase() === "POST" && actionResult !== undefined ? false : defaultShouldRevalidate;
/** A checkout renders a fixed theme; an unavailable link (the loader threw) keeps following the buyer's system preference. */
export const handle = { colorScheme: (data: unknown) => (data as Partial<PageData> | undefined)?.checkout ? "fixed" : "system" } satisfies ColorSchemeHandle;
export const meta = () => [{ title: "Revisa tu pedido" }, { name: "robots", content: "noindex, nofollow" }];
const unavailable = "Enlace no disponible";
const retry = "No se pudo completar la solicitud. Inténtalo de nuevo.";
type PageData = { checkout: PublicCheckoutResponse | null; payment?: BuyerPaymentView; appearance?: PublicStoreAppearance | null; deliveryOptions?: CheckoutDeliveryOptions; message: string | null; fieldErrors?: { name?: string; phone?: string; recipientName?: string; recipientPhone?: string; documentNumber?: true; taxId?: true; invoiceName?: true }; unavailable?: boolean; code?: string; currentPrice?: Money };
const response = (value: PageData, status = 200) => data(value, { status, headers: privacyHeaders });

function serialize({ checkout, photos }: CheckoutPage): PublicCheckoutResponse {
  const parsed = publicCheckoutSchema.safeParse({ ...checkout,
    items: checkout.items.map(({ variantId, ...item }) => ({ ...item, imageUrl: photos.get(variantId) ?? null })),
    state: checkout.state.kind === "confirmed" ? { kind: "confirmed", confirmedAt: checkout.state.confirmedAt.toISOString() } : checkout.state });
  if (!parsed.success) {
    log.error({ event: "order_checkout_data_invalid", errorCode: "INVALID_CHECKOUT_RESPONSE" }, "Invalid checkout response");
    bindRequestOperation({ outcome: "technical_failure" });
    throw new Response(retry, { status: 503, headers: privacyHeaders });
  }
  return parsed.data;
}

/** The brand is decorative: any failure reading it falls back to the Yoyos look and never blocks the order. */
async function loadAppearance(companyId: string): Promise<PublicStoreAppearance | null> {
  const id = parseCompanyId(companyId);
  if (!id.success) {
    log.error({ event: "order_store_appearance_failed", errorCode: id.error.code }, "Checkout appearance unavailable");
    bindRequestOperation({ storeAppearance: "fallback", storeTheme: defaultStoreTheme });
    return null;
  }
  let kind: "default" | "custom" | "fallback";
  let appearance: PublicStoreAppearance | null = null;
  try {
    const result = await storeAppearance.getPublic(id.data);
    kind = result.kind;
    if (result.kind === "custom") {
      const parsed = publicStoreAppearanceSchema.safeParse(result.appearance);
      if (parsed.success) appearance = parsed.data;
      else {
        kind = "fallback";
        log.error({ event: "order_checkout_data_invalid", errorCode: "INVALID_APPEARANCE_RESPONSE" }, "Invalid checkout appearance response");
      }
    }
  } catch (cause) {
    kind = "fallback";
    log.error({ event: "order_store_appearance_failed", err: cause }, "Checkout appearance unavailable");
  }
  bindRequestOperation({ storeAppearance: kind, storeTheme: appearance?.theme ?? defaultStoreTheme });
  return appearance;
}

async function loadPayment(access: CheckoutAccess): Promise<BuyerPaymentView> {
  const payment = await orders.getBuyerPaymentView(access.orderId, access.companyId);
  if (!payment.success) log.error({ event: "order_checkout_payment_unavailable", errorCode: payment.error.code }, "Checkout payment view unavailable");
  const parsed = payment.success ? buyerPaymentViewSchema.safeParse(payment.data) : null;
  if (parsed?.success) return parsed.data;
  if (parsed) log.error({ event: "order_checkout_data_invalid", errorCode: "INVALID_PAYMENT_RESPONSE" }, "Invalid checkout payment response");
  bindRequestOperation({ outcome: "technical_failure" });
  throw new Response(retry, { status: 503, headers: privacyHeaders });
}

/** The company comes only from the brand host; the order is read under that company, so another company's order is «no disponible» and says nothing about it. */
function accessFor(context: LoaderFunctionArgs["context"], params: LoaderFunctionArgs["params"]): CheckoutAccess | null {
  const companyId = context.get(brandHostCompanyContext);
  const path = checkoutPathSchema.safeParse(params);
  return companyId && path.success ? { companyId, orderId: path.data.orderId as CheckoutAccess["orderId"] } : null;
}

export async function loader({ params, context }: LoaderFunctionArgs) {
  bindRequestOperation({ operation: "get_checkout" });
  const access = accessFor(context, params);
  if (!access) {
    bindRequestOperation({ outcome: "unavailable" });
    throw new Response(unavailable, { status: 404, headers: privacyHeaders });
  }
  bindCompanyToRequest(access.companyId);
  const result = await orders.getCheckout(access);
  if (!result.success) throw new Response(result.error.code === "CHECKOUT_UNAVAILABLE" ? unavailable : retry,
    { status: result.error.code === "CHECKOUT_UNAVAILABLE" ? 404 : 503, headers: privacyHeaders });
  const appearance = loadAppearance(access.companyId);
  if (result.data.checkout.state.kind === "confirmed") {
    const [payment, branded] = await Promise.all([loadPayment(access), appearance]);
    return response({ checkout: serialize(result.data), payment, appearance: branded, message: null });
  }
  if (result.data.checkout.state.kind !== "pending") return response({ checkout: serialize(result.data), appearance: await appearance, message: null });
  const [settings, branded] = await Promise.all([withTenantIsolation(access.companyId, () => deliverySettings.getCheckoutDeliveryOptions(access.companyId)), appearance]);
  if (!settings.success) {
    bindRequestOperation({ outcome: "technical_failure" });
    throw new Response(retry, { status: 503, headers: privacyHeaders });
  }
  const offered = (places: DeliveryCoverage["home"]) => places ? { offered: true, places } : { offered: false };
  const options = checkoutDeliveryOptionsSchema.safeParse({
    home: offered(settings.data.coverage.home), agency: offered(settings.data.coverage.agency), store: settings.data.settings.store });
  if (!options.success) {
    const issue = options.error.issues[0];
    log.error({ event: "checkout_delivery_options_invalid", field: issue.path.join("."), issueCode: issue.code }, "Invalid checkout delivery options");
    bindRequestOperation({ outcome: "technical_failure" });
    throw new Response(retry, { status: 503, headers: privacyHeaders });
  }
  return response({ checkout: serialize(result.data), deliveryOptions: options.data, appearance: branded, message: null });
}

const recipientFieldErrors = (recipient?: { name: string; phone: string }): NonNullable<PageData["fieldErrors"]> => ({
  ...(!recipient?.name.trim() ? { recipientName: "Ingresa el nombre de quien recibe." } : {}),
  ...(!recipient || !internationalPhonePattern.test(recipient.phone.trim()) ? { recipientPhone: "Ingresa el teléfono de quien recibe, por ejemplo 977 909 427." } : {}),
});
const sentRecipient = (body: unknown) => (body as { delivery?: { selection?: { recipient?: { name: string; phone: string } } } } | null)?.delivery?.selection?.recipient;
/** The no-JS form: the four fields of the confirmation, and optionally the personal document and the factura (the checkbox only travels when checked). */
const formSchema = z.strictObject({ name: z.string(), phone: z.string(), expectedTotal: z.string(), delivery: z.string(),
  documentType: z.string().optional(), documentNumber: z.string().optional(), needInvoice: z.string().optional(), taxId: z.string().optional(), invoiceName: z.string().optional(), invoiceAddress: z.string().optional() });
const lookupIntent = "lookup_customer";
const lookupResponse = (match: { name: string; phone?: string | null } | null, status = 200) => data({ match }, { status, headers: privacyHeaders });

function formBody(fields: FormData): unknown {
  const parsed = formSchema.safeParse(Object.fromEntries(fields));
  if (!parsed.success || [...fields.keys()].length !== new Set(fields.keys()).size) return null;
  const form = parsed.data;
  return { buyer: { name: form.name, phone: form.phone, ...form.documentNumber?.trim() ? { document: { type: form.documentType, number: form.documentNumber } } : {} },
    ...form.needInvoice ? { invoice: { taxId: form.taxId ?? "", name: form.invoiceName ?? "", address: form.invoiceAddress ?? null } } : {},
    expectedTotal: JSON.parse(form.expectedTotal), delivery: JSON.parse(form.delivery) };
}

async function readBody(request: Request): Promise<unknown> {
  try {
    if (request.headers.get("content-type")?.includes("application/json")) return await request.json();
    return formBody(await request.formData());
  } catch {
    return null;
  }
}

/** The buyer's lookup of their customer: it answers the same «no match» for everything that is not an exact match on this pending checkout. */
async function lookupCustomer(body: { lookup?: unknown }, access: CheckoutAccess | null) {
  if (!access) {
    bindRequestOperation({ outcome: "unavailable" });
    return lookupResponse(null);
  }
  const lookup = checkoutLookupSchema.safeParse(body.lookup);
  const document = lookup.success && lookup.data.kind === "document" ? parseCustomerDocument(lookup.data.document) : null;
  if (!lookup.success || (document && !document.success)) {
    bindRequestOperation({ outcome: "invalid_input" });
    return lookupResponse(null, 422);
  }
  bindCompanyToRequest(access.companyId);
  try {
    const found = await orders.lookupCheckoutCustomer(lookup.data.kind === "document" && document?.success ? { kind: "document", document: document.data } : { kind: "phone", phone: lookup.data.kind === "phone" ? lookup.data.phone : "" }, access);
    return lookupResponse(found.match);
  } catch (cause) {
    log.error({ event: "order_checkout_request_failed", err: cause }, "Checkout lookup failed");
    bindRequestOperation({ operation: "lookup_checkout_customer", outcome: "technical_failure" });
    return lookupResponse(null, 503);
  }
}

const checkoutFieldErrors = (field: string | undefined): NonNullable<PageData["fieldErrors"]> =>
  field === "buyer.document.number" ? { documentNumber: true } : field === "invoice.taxId" ? { taxId: true } : field === "invoice.name" ? { invoiceName: true } : {};
export async function action({ request, params, context }: ActionFunctionArgs) {
  const body = await readBody(request);
  const intent = (body as { intent?: unknown } | null)?.intent;
  bindRequestOperation({ operation: intent === lookupIntent ? "lookup_checkout_customer" : "confirm_checkout" });
  const access = accessFor(context, params);
  if (intent === lookupIntent) return lookupCustomer(body as { lookup?: unknown }, access);
  if (!access) {
    bindRequestOperation({ outcome: "unavailable" });
    return response({ checkout: null, message: unavailable, unavailable: true }, 404);
  }
  const parsed = confirmCheckoutDeliverySchema.safeParse(withBuyerAsRecipient(body));
  if (!parsed.success) {
    bindRequestOperation({ outcome: "invalid_input" });
    const fieldErrors: NonNullable<PageData["fieldErrors"]> = {};
    for (const issue of parsed.error.issues) {
      if (issue.path.join(".") === "buyer.document.number") fieldErrors.documentNumber = true;
      if (issue.path.join(".") === "invoice.taxId") fieldErrors.taxId = true;
      if (issue.path.join(".") === "invoice.name") fieldErrors.invoiceName = true;
      if (issue.path[0] === "buyer" && issue.path[1] === "name") fieldErrors.name = "Ingresa tu nombre.";
      if (issue.path[0] === "buyer" && issue.path[1] === "phone") fieldErrors.phone = "Ingresa un teléfono válido, por ejemplo 977 909 427.";
      if (issue.path.join(".") === "delivery.selection.recipient.name") Object.assign(fieldErrors, recipientFieldErrors(sentRecipient(body)));
    }
    return response({ checkout: null, message: "Revisa los datos del formulario.", fieldErrors }, 422);
  }
  const buyer = parseBuyer({ name: parsed.data.buyer.name, phone: parsed.data.buyer.phone });
  const document = parsed.data.buyer.document ? parseCustomerDocument(parsed.data.buyer.document) : null;
  const invoice = parseCheckoutInvoice(parsed.data.invoice);
  if (!buyer.success || (document && !document.success) || !invoice.success) return response({ checkout: null, message: "Revisa los datos del comprador." }, 422);
  const confirmedBuyer: CheckoutBuyer = { ...buyer.data, ...document?.success ? { document: document.data } : {} };
  bindCompanyToRequest(access.companyId);
  try {
    let delivery: CheckoutDeliveryChange;
    if (parsed.data.delivery.kind === "keep") {
      const recipient = recipientForKeptDelivery(parsed.data.delivery.recipient, buyer.data, parsed.data.otherRecipient);
      if (!recipient.success) return response({ checkout: null, message: "Revisa los datos de quien recibe.", fieldErrors: recipientFieldErrors(parsed.data.delivery.recipient) }, 422);
      delivery = { kind: "keep", recipient: recipient.data };
    } else {
      const recipient = recipientForCheckout(parsed.data.delivery.selection, buyer.data, parsed.data.otherRecipient);
      if (!recipient.success) return response({ checkout: null, message: "Revisa los datos de quien recibe.", fieldErrors: recipientFieldErrors(parsed.data.delivery.selection.recipient) }, 422);
      const selection = parseRatedDeliverySelection(recipient.data);
      if (!selection.success) return response({ checkout: null, message: "Revisa el destino y los datos de entrega.", code: selection.error.code }, 422);
      delivery = { kind: "replace", selection: selection.data, expectedPrice: parsed.data.delivery.expectedPrice };
    }
    const result = await orders.confirmCheckoutDelivery({ buyer: confirmedBuyer, ...invoice.data ? { invoice: invoice.data } : {}, expectedTotal: parsed.data.expectedTotal, delivery }, access);
    if (result.success) return redirect(`/checkout/${access.orderId}`, { headers: privacyHeaders });
    if (result.error.code === "CHECKOUT_UNAVAILABLE") return response({ checkout: null, message: unavailable, unavailable: true }, 404);
    if (result.error.code === "TOTAL_CHANGED" || result.error.code === "ORDER_CANCELLED") {
      const latest = await orders.getCheckout(access);
      if (!latest.success) {
        const missing = latest.error.code === "CHECKOUT_UNAVAILABLE";
        bindRequestOperation({ operation: "confirm_checkout", outcome: missing ? "unavailable" : "technical_failure" });
        return response({ checkout: null, message: missing ? unavailable : retry, unavailable: missing }, missing ? 404 : 503);
      }
      bindRequestOperation({ operation: "confirm_checkout", outcome: result.error.code === "TOTAL_CHANGED" ? "total_changed" : "cancelled" });
      return response({ checkout: serialize(latest.data), code: result.error.code,
        ...("currentPrice" in result.error ? { currentPrice: result.error.currentPrice } : {}), message: result.error.code === "TOTAL_CHANGED"
        ? "El total cambió. Revisa el nuevo importe y vuelve a confirmar." : null }, 409);
    }
    if (result.error.code === "INVALID_BUYER" && "field" in result.error) return response({ checkout: null, message: "Revisa los datos del formulario.", fieldErrors: checkoutFieldErrors(result.error.field) }, 422);
    if (["RATE_UNAVAILABLE", "INVALID_DELIVERY_RATE", "INVALID_DISTRICT", "DELIVERY_METHOD_DISABLED", "INVALID_CHECKOUT", "INVALID_ORDER", "DELIVERY_LOCKED"].includes(result.error.code))
      return response({ checkout: null, code: result.error.code, message: "Revisa la entrega y vuelve a confirmar." }, 422);
    return response({ checkout: null, message: retry }, 503);
  } catch (cause) {
    if (cause instanceof Response) return response({ checkout: null, message: retry }, cause.status);
    log.error({ event: "order_checkout_request_failed", err: cause }, "Checkout request failed");
    bindRequestOperation({ operation: "confirm_checkout", outcome: "technical_failure" });
    return response({ checkout: null, message: retry }, 503);
  }
}

export default function Checkout() {
  const { t } = useTranslation();
  const initialData = useLoaderData<typeof loader>();
  const initial = initialData.checkout!;
  const { orderId = "" } = useParams();
  const fetcher = useFetcher<typeof action>();
  const checkout = initial.state.kind === "confirmed" ? initial : fetcher.data?.checkout ?? initial;
  const savedRecipient = initial.delivery?.recipient ?? null;
  const buyerForm = useForm<CheckoutForm>({ resolver: zodResolver(checkoutFormSchema), defaultValues: {
    name: initial.buyer?.name ?? "", phone: savedPhoneForForm(initial.buyer?.phone ?? ""), otherRecipient: otherPersonReceives(savedRecipient, initial.buyer),
    recipientName: savedRecipient?.name ?? "", recipientPhone: savedPhoneForForm(savedRecipient?.phone ?? "") } });
  const name = useController({ name: "name", control: buyerForm.control });
  const phone = useController({ name: "phone", control: buyerForm.control });
  const other = useController({ name: "otherRecipient", control: buyerForm.control });
  const recipientName = useController({ name: "recipientName", control: buyerForm.control });
  const recipientPhone = useController({ name: "recipientPhone", control: buyerForm.control });
  const [deliveryDraft, setDeliveryDraft] = useState<CheckoutDeliveryDraft | null>(null);
  const recipient = other.field.value ? { name: recipientName.field.value, phone: recipientPhone.field.value } : { name: name.field.value, phone: phone.field.value };
  const total = checkoutTotal(checkout, deliveryDraft);
  const recoveryVersion = fetcher.data?.code && ["TOTAL_CHANGED", "RATE_UNAVAILABLE", "INVALID_DISTRICT", "INVALID_DELIVERY_RATE", "DELIVERY_METHOD_DISABLED"].includes(fetcher.data.code) ? fetcher.data : undefined;
  const pending = fetcher.state !== "idle";
  const errors = { name: name.fieldState.error ? t("checkoutPage.nameRequired") : fetcher.data?.fieldErrors?.name,
    phone: phone.fieldState.error ? t("checkoutPage.phoneInvalid") : fetcher.data?.fieldErrors?.phone,
    recipientName: recipientName.fieldState.error ? t("checkoutRecipient.nameRequired") : fetcher.data?.fieldErrors?.recipientName,
    recipientPhone: recipientPhone.fieldState.error ? t("checkoutRecipient.phoneInvalid") : fetcher.data?.fieldErrors?.recipientPhone };
  if (fetcher.data?.unavailable) return <main className="mx-auto max-w-lg p-6"><h1 className="text-2xl font-semibold">{t("checkoutPage.unavailable")}</h1><p>{t("checkoutPage.askSeller")}</p></main>;
  if (checkout.state.kind !== "pending") return <CheckoutStateView appearance={initialData.appearance ?? null} checkout={checkout} payment={initialData.payment ?? null} />;
  return <CheckoutShell appearance={initialData.appearance ?? null} checkout={checkout}
    summary={<CheckoutOrderSummary checkout={checkout} deliveryDraft={deliveryDraft}
      action={<CheckoutConfirmAction form="checkout-form" type="submit" disabled={pending || !deliveryDraft || !total} pending={pending} />} />}>
    <fetcher.Form id="checkout-form" method="post" noValidate className="flex flex-col gap-4" onSubmit={buyerForm.handleSubmit(form => {
      if (pending || !deliveryDraft || !total) return;
      const { delivery } = deliveryDraft;
      const kept = delivery.kind === "keep" && form.otherRecipient ? { kind: "keep" as const, recipient: { name: form.recipientName, phone: form.recipientPhone } } : delivery;
      fetcher.submit({ buyer: { name: form.name, phone: form.phone }, delivery: kept, expectedTotal: total, otherRecipient: form.otherRecipient }, { method: "post", encType: "application/json" });
    })}>
      <CheckoutReviewFields message={fetcher.data?.message ?? null} name={name.field} nameError={errors.name} phone={phone.field} phoneError={errors.phone}
        recipient={{ other: other.field.value, onOtherChange: other.field.onChange, name: { ...recipientName.field }, nameError: errors.recipientName,
          phone: recipientPhone.field, phoneError: errors.recipientPhone }}
        delivery={<CheckoutDeliveryFields orderId={orderId} checkout={checkout} options={initialData.deliveryOptions!} recipient={recipient} onChange={setDeliveryDraft} recoveryVersion={recoveryVersion} disabled={pending} />} />
    </fetcher.Form>
  </CheckoutShell>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const missing = isRouteErrorResponse(error) && error.status === 404;
  return <main className="mx-auto flex max-w-lg flex-col gap-4 p-6"><h1 className="text-2xl font-semibold">{missing ? t("checkoutPage.unavailable") : t("checkoutPage.loadError")}</h1><p>{missing ? t("checkoutPage.askSeller") : t("checkoutPage.loadErrorHint")}</p>{!missing && <Button asChild><a href="">{t("checkoutPage.retry")}</a></Button>}</main>;
}
