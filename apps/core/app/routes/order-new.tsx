import type { RatedSetDeliveryInput } from "@core/src/features/orders/application/set-delivery";
import { deliverySettings, toDeliverySettingsResponse } from "@core/src/features/delivery-settings";
import { parseRatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CountryPlaces } from "@core/app/components/places";
import { companyPath } from "@core/app/locale";
import { formatCurrency } from "@core/app/format-currency";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { useCallback, useEffect, useRef, useState } from "react";
import { data, useActionData, useLoaderData, useNavigate, useNavigation, useSubmit, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs, useRouteError } from "react-router";
import { countryCurrencies, type Country } from "@shared/country";
import type { DispatchDate } from "@shared/dispatch-date";
import { z } from "zod";
import { attachTakingOrder } from "@core/src/features/automatic-replies/composition";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { completeOrderSchema, newOrderLoaderSchema, orderActionErrorSchema } from "@shared/contracts/orders";
import type { CompanyId, UserId } from "@shared/identity";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { isPlaceRefusal, reportPlaceRefused } from "@core/src/features/branches/presentation/place-refused";
import { readSaleBranch } from "@core/src/features/branches/presentation/read-sale-branch";
import { SaleBranch, useSaleBranch } from "@core/src/features/branches/presentation/sale-branch";
import { branchStockQuery } from "@core/src/features/orders/presentation/use-catalog-search";
import { privateUserContext } from "@core/app/private-user-context";
import { createConfiguredOrder, orders } from "@core/src/features/orders/composition";
import { toOrderCustomerInput } from "@core/src/features/orders/presentation/order-customer-input";
import type { OrderId, PaymentId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { PageHeader } from "@core/app/components/ui/page-header";
import { OrderView, type ViewNotice } from "@core/src/features/orders/presentation/order-view";
import { readOrderCheck } from "@core/src/features/orders/presentation/cancellation-client";
import { toPaymentChoice } from "@core/src/features/orders/presentation/payment-choice";
import { applyRateRecovery, clearSaleSaved, markSaleSaved, saleOutcome, type SaleActionResult, type SaleOutcome } from "@core/src/features/orders/presentation/new-sale-outcome";
import { buildCreateRequest, clearCustomer, estimate, initialDraft, invalidFields, isEmptyDraft, setCustomer, withLineStock, type CustomerDraft, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import { usePaymentMethods } from "@core/src/features/orders/presentation/use-payment-methods";
import { useUnsavedChangesGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";
import type { PageCrumb } from "@core/app/routes/private-layout";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { discountLimitOf } from "@core/app/lib/discount-limit";
import { sellingAccessOf } from "@core/src/features/orders/application/selling-access";

/** The top bar's breadcrumb ends with «Nueva venta», as a saved order's ends with «Pedido #N»: the page itself has no breadcrumb. */
export const handle: { crumb: PageCrumb } = { crumb: (_data, t) => t("orderView.header.newSale") };

/** What the sale of a chat sends beside the sale itself. */
const chatSaleSchema = z.strictObject({ chatId: z.uuid().transform((value) => value as ChatId),
  seenOrderNumber: z.number().int().positive().transform((value) => value as OrderNumber).nullable() });

/** The chat named by `?chat=`, with what its sale starts with. */
async function readChatSale(url: URL, country: Country) {
  const chatId = z.uuid().safeParse(url.searchParams.get("chat"));
  const opened = chatId.success ? await orders.openChatSale(chatId.data as ChatId) : null;
  if (!opened?.success) throw data(null, { status: !opened || opened.error.code === "CHAT_NOT_FOUND" ? 404 : 503 });
  const { customer, seenOrderNumber } = opened.data;
  const prefill: CustomerDraft | null = customer?.name && customer.phone
    ? { kind: "picked", customerId: customer.id, name: customer.name, phone: customer.phone, document: customer.document, lastBilling: customer.lastBilling } : null;
  return { chatId: chatId.data!, seenOrderNumber, customer: prefill, path: companyPath(url.pathname, country, `/messages/${chatId.data}`) };
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "orders.sell");
  const access = context.get(privateUserContext);
  const url = new URL(request.url);
  const fromChat = url.searchParams.has("chat");
  if (fromChat) requirePagePermission(context, "chats.attend");
  const chat = fromChat ? await readChatSale(url, access.company.country as Country) : null;
  const settings = await deliverySettings.get({ companyId: access.company.id, userId: access.user.id });
  const base = companyPath(new URL(request.url).pathname, access.company.country, "/orders");
  const saleBranch = await readSaleBranch({ companyId: access.company.id as CompanyId, userId: access.user.id as UserId, permissions: access.permissions, features: access.features }, request);
  return { ...chat ? { chat } : {}, saleBranch, ...newOrderLoaderSchema.parse({ base, orderId: crypto.randomUUID(), currency: countryCurrencies[access.company.country as Country] }),
    settings: settings.success ? toDeliverySettingsResponse(settings.data) : null,
    userName: access.user.name, country: access.company.country,
    discountLimit: await discountLimitOf(access),
    canConfigure: access.permissions.includes("settings.manage"), canCreateProducts: access.permissions.includes("products.manage") };
}

export async function action({ request, context }: ActionFunctionArgs) {
  requireActionPermission(context, request, "orders.sell");
  const access = context.get(privateUserContext);
  let raw: unknown;
  let rawChat: unknown = null;
  try {
    const form = await request.formData();
    raw = JSON.parse(String(form.get("order")));
    if (form.has("chat")) rawChat = JSON.parse(String(form.get("chat")));
  }
  catch { return orderActionErrorSchema.parse({ code: "INVALID_ORDER", error: "Revisa los datos de la venta." }); }
  if (rawChat !== null) requireActionPermission(context, request, "chats.attend");
  const chat = rawChat === null ? null : chatSaleSchema.safeParse(rawChat);
  if (chat && !chat.success) return orderActionErrorSchema.parse({ code: "INVALID_ORDER", error: "Revisa los datos de la venta." });
  const parsed = completeOrderSchema.safeParse(raw);
  if (!parsed.success) return orderActionErrorSchema.parse({ code: "INVALID_ORDER", error: "Revisa los datos de la venta." });
  const [first, ...rest] = parsed.data.items;
  if (!first) return orderActionErrorSchema.parse({ code: "INVALID_ORDER", error: "Revisa los datos de la venta." });
  const item = (selection: typeof first) => ({ variantId: selection.variantId as VariantId, quantity: selection.quantity as PositiveInteger });
  const lineDiscounts = parsed.data.items.flatMap((line) => line.discount ? [{ variantId: line.variantId as VariantId, discount: line.discount }] : []);
  const discounts = lineDiscounts.length > 0 || parsed.data.orderDiscount ? { lines: lineDiscounts, order: parsed.data.orderDiscount ?? null,
    authorName: access.user.name, authority: sellingAccessOf(access).discountAuthority } : undefined;
  let delivery: Omit<RatedSetDeliveryInput, "orderId"> | undefined;
  if (parsed.data.delivery) {
    const input = parsed.data.delivery;
    const selected = parseRatedDeliverySelection(input.delivery);
    if (!selected.success) return orderActionErrorSchema.parse({ code: "INVALID_ORDER", error: "Revisa la entrega." });
    delivery = { delivery: selected.data, expectedPrice: input.expectedPrice };
  }
  // Only a sale of a chat gives its order to a taking.
  const takings: [takings: Readonly<{ attachOrder: typeof attachTakingOrder }>] | [] = chat ? [{ attachOrder: attachTakingOrder }] : [];
  const result = await createConfiguredOrder({ id: parsed.data.id as OrderId, ...parsed.data.customer ? { customer: toOrderCustomerInput(parsed.data.customer) } : {}, source: "seller_sale",
    place: { kind: "person", branchId: parsed.data.branchId as BranchId | undefined ?? null, permissions: access.permissions, features: access.features }, pricing: "automatic_discounts",
    items: [item(first), ...rest.map(item)], ...discounts ? { discounts } : {},
    payments: parsed.data.payments?.map(payment => ({ paymentId: payment.paymentId as PaymentId, amount: payment.amount, choice: toPaymentChoice(payment),
      deductStockIfPartial: payment.deductStockIfPartial })),
    delivery,
    ...parsed.data.scheduledDispatchDate ? { scheduledDispatchDate: parsed.data.scheduledDispatchDate as DispatchDate } : {},
    deliverImmediately: parsed.data.deliverImmediately, ...chat ? { chat: chat.data } : {} },
  { companyId: access.company.id, userId: access.user.id }, ...takings);
  if (!result.success && isPlaceRefusal(result.error.code))
    reportPlaceRefused({ companyId: access.company.id, userId: access.user.id, operation: "create_order", code: result.error.code, readsBranches: true });
  // The shared schema of a refusal has no order to point at.
  if (!result.success && result.error.code === "CHAT_ORDER_CREATED")
    return { code: result.error.code, error: result.error.message, orderId: result.error.orderId, number: result.error.number };
  if (!result.success) return orderActionErrorSchema.parse({ code: result.error.code,
    ...(result.error.code === "TOTAL_CHANGED" && "currentPrice" in result.error ? { currentPrice: result.error.currentPrice } : {}),
    ...(result.error.code === "VARIANT_NOT_FOUND" && "variantId" in result.error ? { variantId: result.error.variantId } : {}),
    ...(result.error.code === "SELLER_DISCOUNT_LIMIT" ? { cause: result.error.cause, maximum: result.error.maximum, discounts: result.error.discounts } : {}), error: result.error.code === "INSUFFICIENT_STOCK" ? "No hay stock suficiente para uno de los productos." :
    result.error.code === "ORDER_ALREADY_EXISTS" ? "Esta venta ya se registró. Revisa el historial antes de intentar otra." :
    result.error.code === "VARIANT_NOT_FOUND" ? "Uno de los productos ya no está disponible." :
    result.error.code === "CURRENCY_MISMATCH" ? "Los productos deben tener la misma moneda." :
    isPlaceRefusal(result.error.code) ? "Elige la sucursal de la venta." :
    result.error.code === "PAYMENT_EXCEEDS_BALANCE" ? "Los pagos suman más que el total de la venta. Revisa los montos de los pagos." :
    result.error.code === "PERSISTENCE_UNAVAILABLE" ? "No se pudo completar la venta. Inténtalo de nuevo." : "Revisa los datos de la venta." });
  const saved = chat ? `/messages/${chat.data.chatId}` : `/orders/${result.data.order.id}`;
  return Response.redirect(new URL(companyPath(new URL(request.url).pathname, access.company.country, saved), request.url));
}

/** A request that never reached the server is a connection problem; a gateway failure after it left is an uncertain result that the view resolves by reading the order. */
export async function clientAction({ serverAction }: ClientActionFunctionArgs) {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    const lost = lostResponse(cause);
    if (!lost) throw cause;
    return data({ lost }, { status: lostResponseStatus });
  }
}

type Doubt = "checking" | "failed" | null;

export default function OrderNew() {
  const { t, i18n } = useTranslation();
  const loaded = useLoaderData<typeof loader>();
  const result = useActionData() as SaleActionResult | undefined;
  const submit = useSubmit();
  const paymentMethods = usePaymentMethods();
  const { branch, choose, ready } = useSaleBranch(loaded.saleBranch);
  const branchId = branch?.id ?? null;
  const navigate = useNavigate();
  const navigation = useNavigation();
  // As the sale was opened: a later reload of the loader must not count an order written meanwhile as seen.
  const [chat] = useState(() => loaded.chat ?? null);
  // A sale of a chat goes back to it, where the seller also came from: only leaving on purpose skips the question.
  const [leaving, setLeaving] = useState<"discarded" | "saved" | null>(null);
  const [seenOrderNumber, setSeenOrderNumber] = useState(() => chat?.seenOrderNumber ?? null);
  const [state, setState] = useState<OrderViewState>(() => {
    const draft = initialDraft({ kind: "new", orderId: loaded.orderId, currency: loaded.currency });
    return chat?.customer ? setCustomer(draft, chat.customer) : draft;
  });
  const [attempts, setAttempts] = useState(0);
  const [outcome, setOutcome] = useState<SaleOutcome | null>(null);
  const [doubt, setDoubt] = useState<Doubt>(null);
  const [catalogEpoch, setCatalogEpoch] = useState(0);
  const orderPath = `${loaded.base}/${state.draft.orderId}`;
  // The guard stays active while the save is in flight; only the navigation to the order this sale creates passes.
  // The customer of the chat, filled in by the screen, is not something the seller would lose.
  const typed = chat?.customer && state.draft.customer === chat.customer ? clearCustomer(state) : state;
  const guard = useUnsavedChangesGuard({ dirty: !leaving && !isEmptyDraft(typed), inDoubt: !leaving && doubt !== null, allowedPath: orderPath });
  const saving = navigation.state !== "idle" && navigation.formMethod?.toUpperCase() === "POST";
  const money = (amount: { amount: number; currency: string }) => formatCurrency(amount.amount, amount.currency, i18n.language);

  // Stock and «✓ n» never stay stale: every loader revalidation drops the picker's cached search.
  const firstLoad = useRef(true);
  useEffect(() => {
    if (firstLoad.current) { firstLoad.current = false; return; }
    setCatalogEpoch((epoch) => epoch + 1);
  }, [loaded]);

  // A lost answer is resolved by reading the order with the same id: found, the sale was saved; missing, the form is intact and saving again can never make a second order.
  const orderId = state.draft.orderId;
  // A refused save stored nothing: its mark would blame current prices for the total of a later save.
  useEffect(() => { if (result && "code" in result) clearSaleSaved(orderId); }, [result]); // eslint-disable-line react-hooks/exhaustive-deps
  const queryClient = useQueryClient();
  const readOrder = useCallback(() => void readOrderCheck(queryClient, orderId, "existence").then((found) => {
    // `save()` already marked the sale, with the total the seller saw.
    if (found.success) {
      if (chat) setLeaving("saved"); else navigate(orderPath, { replace: true });
      return;
    }
    if (found.error.code !== "ORDER_NOT_FOUND") { setDoubt("failed"); return; }
    // Missing: the form is intact and saving again can never make a second order.
    setDoubt(null);
    setOutcome(saleOutcome({ lost: "offline" }, { t, formatMoney: () => "", orderPath }));
  }), [queryClient, navigate, chat, orderPath, orderId, t]);
  useEffect(() => { if (doubt === "checking") readOrder(); }, [doubt, readOrder]);

  // Each answer of the action is read once, when it arrives: the outcome belongs to the answer that produced it.
  const [answered, setAnswered] = useState<SaleActionResult | undefined>(undefined);
  if (result !== undefined && result !== answered) {
    const next = saleOutcome(result, { t, formatMoney: money, orderPath, branchName: branch?.name });
    setAnswered(result);
    setOutcome(next);
    setState(applyRateRecovery(state, next.rate));
    setDoubt(next.check ? "checking" : null);
  }

  // After the guard has seen that the seller is leaving.
  useEffect(() => { if (leaving && chat) navigate(chat.path, { replace: leaving === "saved" }); }, [leaving]); // eslint-disable-line react-hooks/exhaustive-deps

  function save(seen: number | null = seenOrderNumber) {
    const request = buildCreateRequest(state, branchId);
    setOutcome(null);
    if (invalidFields(state).length > 0 || !request.success) { setAttempts((count) => count + 1); return; }
    setOutcome(null);
    const shown = estimate(state);
    // A sale of a chat lands on the chat, which announces nothing.
    if (!chat) markSaleSaved(orderId, shown.success ? shown.data.total : null);
    submit({ order: JSON.stringify(request.data), ...chat ? { chat: JSON.stringify({ chatId: chat.chatId, seenOrderNumber: seen }) } : {} }, { method: "post", replace: true });
  }

  // Another branch has other units: the lines stay, and the picker and their warnings read the new ones.
  function changeBranch(next: string) {
    choose(next);
    setOutcome(null);
    setCatalogEpoch((epoch) => epoch + 1);
    const variantIds = state.draft.items.map((line) => line.variantId);
    if (variantIds.length === 0) return;
    void queryClient.fetchQuery(branchStockQuery(variantIds, next))
      .then((products) => setState((current) => withLineStock(current, new Map(products.flatMap((product) => product.variants.map((variant) => [variant.id, variant.stock] as const))))))
      // The save checks the stock again, so an unread figure never lets a short sale through.
      .catch(() => setState((current) => withLineStock(current, new Map())));
  }

  function saveAnother(number: number) {
    setSeenOrderNumber(number as OrderNumber);
    save(number);
  }

  function discard() {
    if (chat) { setLeaving("discarded"); return; }
    setState(initialDraft({ kind: "new", orderId: crypto.randomUUID(), currency: loaded.currency }));
    setAttempts(0);
    setOutcome(null);
  }

  const notice: ViewNotice | null = doubt ? { kind: "doubt", checking: doubt === "checking" } : outcome?.notice ?? null;
  const branchLine = <SaleBranch choice={loaded.saleBranch} branch={branch} onChoose={changeBranch} disabled={saving || doubt !== null} />;
  // Without a branch there is nothing to sell from; the draft stays for when there is one.
  if (!ready) return <div className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("orderView.header.newSale")}</PageHeader.Title></PageHeader.Heading></PageHeader>
    {branchLine}
  </div>;
  const view = <OrderView state={state} onStateChange={setState} settings={loaded.settings} paymentMethods={paymentMethods}
    links={{ sales: loaded.base, deliverySettings: loaded.canConfigure ? loaded.base.replace(/\/orders$/, "/settings/delivery") : null,
      paymentSettings: loaded.canConfigure ? loaded.base.replace(/\/orders$/, "/settings/payments") : null,
      createProduct: loaded.canCreateProducts ? loaded.base.replace(/\/orders$/, "/products") + "/new" : null }}
    catalogEpoch={catalogEpoch} catalogScope={branchId ? { branchId } : null} guard={guard} saving={saving} notice={notice} attempts={attempts}
    unavailableVariantId={outcome?.unavailableVariantId ?? null} coverRequired={outcome?.coverRequired ?? false}
    format={{ amount: money, date: (iso) => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(iso)) }}
    userName={loaded.userName} discountLimit={loaded.discountLimit} onDismissNotice={() => setOutcome((current) => current && { ...current, notice: null })}
    newPaymentId={() => crypto.randomUUID()} onSave={() => save()} fromChat={chat ? { onSaveAnother: () => { if (notice?.kind === "chat_order_created") saveAnother(notice.number); } } : undefined} onCheckAgain={() => setDoubt("checking")} onDiscard={discard} />;
  return <CountryPlaces country={loaded.country}>{loaded.saleBranch.kind === "off" ? view : <div className="flex flex-col gap-3">{branchLine}{view}</div>}</CountryPlaces>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("orders.pointOfSaleError")} description={t("common.retry")} action={<Button asChild variant="outline"><a href="">{t("products.retry")}</a></Button>} />;
}
