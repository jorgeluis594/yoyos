import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { sellerNoticeDataSchema } from "@shared/contracts/seller-notices";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";
import { formatAmount } from "@core/src/shared/presentation/format-amount";
import { sellerNoticeTarget, type SellerNotice } from "@core/src/features/orders/domain/seller-notice";
import { suggestedQuestionText } from "@core/src/features/orders/presentation/suggested-question-texts";
import type { NoticeContext, NoticeLocale, RenderedSellerNotice } from "@core/src/features/orders/application/describe-chat-message-notice";

type Text = Readonly<{ title: string; body: string }>;
/** The products of a list: up to three names and how many more there are, counting the ones with no name. */
type ProductList = Readonly<{ names: readonly string[]; more: number }>;
/** What a locale needs to write a notice; the cases that name an order have a variant for an order that no longer exists. */
type Texts = Readonly<{
  notRecognized: (source: "photo" | "text") => Text;
  notClear: (names: readonly string[], more: number) => Text;
  variantMissing: (name: string | null, attributes: readonly string[]) => Text;
  variantNotAvailable: (name: string | null, offered: readonly string[]) => Text;
  askedVariantNotFound: (names: readonly string[]) => Text;
  quantityAboveLimit: (name: string | null) => Text;
  unclearItem: (orderNumber: number | null) => Text;
  unnamedAdd: Text;
  variantOnly: Text;
  imageWithRequest: Text;
  orderClosed: (orderNumber: number | null) => Text;
  severalProblems: (count: number, names: readonly string[], more: number) => Text;
  failed: Text;
  onlyItemKept: (orderNumber: number | null) => Text;
  ready: (orderNumber: number | null) => Text;
  newOrder: (orderNumber: number | null, previous: number | null) => Text;
  notApplied: (orderNumber: number | null) => Text;
  paymentRequest: (order: "open" | "closed" | "none", orderNumber: number | null, missing: ProductList) => Text;
  orderChangedAfterLink: (orderNumber: number | null) => Text;
  changedAfterLink: string;
  grewWithPayment: (orderNumber: number | null, balance: string | null) => Text;
  grewWithReceipt: (orderNumber: number | null, total: string) => Text;
  alsoChanged: (orderNumber: number | null) => string;
  productNotAvailable: (name: string | null) => Text;
  productHidden: (name: string | null) => Text;
  readyWithPendings: (orderNumber: number | null, missing: ProductList) => Text;
  variantForSeveralPendings: (missing: ProductList) => Text;
  newOrderNote: (orderNumber: number) => string;
  replyNotSent: Text;
  lowerPrice: Text;
  paymentReported: Text;
  needsAnswer: Text;
  shortStock: (orderNumber: number | null, products: ProductList) => Text;
  withoutStock: (name: string | null) => Text;
  captureToReview: (orderNumber: number | null, leftOut: ProductList, withoutDelivery: boolean) => Text;
  captureWithoutOrder: (cancelled: number | null) => Text;
  photoUnknown: Text;
  orderAfterCapture: (orderNumber: number | null) => Text;
  alsoWrote: string;
  deliveryUnclear: Text;
  deliveryShortStock: (orderNumber: number | null, name: string | null) => Text;
  voucherUnclear: (orderNumber: number | null, courier: string) => Text;
  shipmentUnpaid: (orderNumber: number | null) => Text;
  shipmentShortStock: (orderNumber: number | null, name: string | null) => Text;
}>;

const maxQuantity = 99;

const es: Texts = {
  notRecognized: (source) => ({ title: "Producto no reconocido", body: source === "photo"
    ? "Un cliente envió una foto que no coincide con tu catálogo. Revisa el chat."
    : "Un cliente pidió un producto que no encontramos en tu catálogo. Revisa el chat." }),
  notClear: (names, more) => ({ title: "Producto no claro", body: `Un cliente pidió un producto que coincide con varios de tu catálogo${names.length ? `: ${names.join(", ")}${more ? ` y ${more} más` : ""}` : ""}. Revisa el chat.` }),
  variantMissing: (name, attributes) => ({ title: "Falta la variante", body: `Un cliente pidió ${name ?? "un producto"} pero no dijo qué ${attributes.length ? attributes.join(" o ") : "variante"}. Revisa el chat.` }),
  variantNotAvailable: (name, offered) => ({ title: "Variante no disponible", body: `Un cliente pidió una variante de ${name ?? "un producto"} que no existe o no está a la venta.${offered.length ? ` Solo se vende en ${joinList(offered, " y ")}.` : ""} Revisa el chat.` }),
  askedVariantNotFound: (names) => ({ title: "Variante no disponible", body: `Un cliente pidió una variante que no encontramos.${names.length ? ` De ese modelo hay: ${joinList(names, " y ")}.` : ""} Revisa el chat.` }),
  quantityAboveLimit: (name) => ({ title: "Revisa el chat", body: `Un cliente pidió más de ${maxQuantity} unidades de ${name ?? "un producto"}. No se agregaron.` }),
  unclearItem: (number) => ({ title: "Revisa el chat", body: number === null
    ? "Un cliente pidió quitar o cambiar un producto, pero no tiene un pedido abierto."
    : `Un cliente pidió quitar o cambiar un producto del pedido #${number}, pero no sabemos cuál.` }),
  unnamedAdd: { title: "Revisa el chat", body: "Un cliente pidió más de un producto sin decir cuál." },
  variantOnly: { title: "Revisa el chat", body: "Un cliente mencionó una variante sin decir qué producto cambiar." },
  imageWithRequest: { title: "Revisa el chat", body: "Un cliente envió una imagen que no es un producto y pidió algo en el texto." },
  orderClosed: (number) => ({ title: "Revisa el chat", body: number === null
    ? "Un cliente pidió cambiar un pedido que ya no se puede modificar."
    : `Un cliente pidió cambiar el pedido #${number}, que ya no se puede modificar.` }),
  severalProblems: (count, names, more) => ({ title: "Revisa el chat", body: `Un cliente pidió varias cosas y no pudimos aplicar ${count}${names.length ? `: ${joinList([...names, ...(more ? [more === 1 ? "otra" : `otras ${more}`] : [])], " y ")}` : ""}.` }),
  failed: { title: "No pudimos revisar un mensaje", body: "Un mensaje de un cliente no se pudo revisar. Revísalo en el chat." },
  onlyItemKept: (number) => ({ title: `Revisa el pedido${ref(number)}`, body: "Un cliente pidió quitar el único producto del pedido." }),
  ready: (number) => ({ title: number === null ? "Pedido listo" : `Pedido #${number} listo`, body: "Un cliente dice que terminó su pedido. Revísalo y obtén el enlace." }),
  newOrder: (number, previous) => ({ title: `Pedido nuevo${ref(number)}`, body: `Un cliente pidió más productos después de cerrar ${previous === null ? "el pedido anterior" : `el pedido #${previous}`}.` }),
  notApplied: (number) => ({ title: "Revisa el chat", body: number === null
    ? "Un cliente escribió algo que no pudimos aplicar a un pedido."
    : `Un cliente escribió algo sobre el pedido #${number} que no pudimos aplicar.` }),
  paymentRequest: (order, number, { names, more }) => {
    const missing = names.length ? listWithMore(names, more, " y ", (n) => `${n} más`) : more === 1 ? "un producto" : `${more} productos`;
    const title = "Revisa el chat";
    if (order === "closed") return { title, body: `Un cliente quiere pagar, pero el pedido${ref(number)} ya tiene un pago o está cerrado. Revisa el chat.` };
    if (names.length + more > 0) return { title, body: `Un cliente quiere pagar${number === null ? "" : ` el pedido #${number}`}, pero falta completar ${missing}.` };
    return { title, body: `Un cliente quiere pagar${number === null ? "" : ` el pedido #${number}`}.` };
  },
  orderChangedAfterLink: (number) => ({ title: `Pedido${ref(number)} cambió`, body: `Un cliente cambió el pedido${ref(number)} después de recibir el enlace. Revísalo antes de cobrar.` }),
  changedAfterLink: "El pedido cambió después de enviar el enlace.",
  grewWithPayment: (number, balance) => ({ title: `Pedido${ref(number)} cambió`, body: `Un cliente agregó productos al pedido${ref(number)}, que ya tiene un pago. ${balance === null ? "No falta cobrar nada." : `Falta cobrar ${balance}.`}` }),
  grewWithReceipt: (number, total) => ({ title: `Pedido${ref(number)} cambió`, body: `Un cliente agregó productos al pedido${ref(number)}, que tiene un pago por revisar. El total ahora es ${total}.` }),
  alsoChanged: (number) => `El pedido${ref(number)} también cambió.`,
  productNotAvailable: (name) => ({ title: "Producto no disponible", body: `Un cliente pidió ${name === null ? "un producto" : name}${name === null ? "" : ","} que ya no está a la venta. Revisa el chat.` }),
  productHidden: (name) => ({ title: "Producto no disponible", body: `Un cliente pidió ${name === null ? "un producto" : name}${name === null ? "" : ","} que es un producto oculto. Revisa el chat: puedes agregarlo tú al pedido o mostrarlo de nuevo en Productos.` }),
  readyWithPendings: (number, { names, more }) => ({ title: "Revisa el chat", body: `Un cliente dice que terminó ${number === null ? "su pedido" : `el pedido #${number}`}, pero falta completar ${names.length ? listWithMore(names, more, " y ", (n) => `${n} más`) : more === 1 ? "un producto" : `${more} productos`}.` }),
  variantForSeveralPendings: ({ names, more }) => ({ title: "Revisa el chat", body: `Un cliente mencionó una variante sin decir de cuál ${names.length ? `producto: ${listWithMore(names, more, " y ", (n) => `${n} más`)}` : `de ${more} productos`}.` }),
  newOrderNote: (number) => `Se creó el pedido nuevo #${number}.`,
  replyNotSent: { title: "No pudimos responderle a un cliente", body: "Revisa el chat y contéstale." },
  lowerPrice: { title: "Revisa el chat", body: "Un cliente pidió otro precio." },
  paymentReported: { title: "Revisa el chat", body: "Un cliente dice que ya pagó." },
  needsAnswer: { title: "Revisa el chat", body: "Un cliente escribió algo que necesita tu respuesta." },
  shortStock: (number, { names, more }) => ({ title: "Revisa el chat", body: `El pedido${ref(number)} no tiene stock suficiente de ${names.length ? listWithMore(names, more, " y ", (n) => `${n} más`) : more === 1 ? "un producto" : `${more} productos`}.` }),
  withoutStock: (name) => ({ title: "Revisa el chat", body: `Un cliente pidió ${name ?? "un producto"}, que no tiene stock.` }),
  captureToReview: (number, { names, more }, withoutDelivery) => {
    const delivery = "Aún falta la entrega y el total puede cambiar. Espera a que esté antes de aprobarlo.";
    if (names.length + more === 0) return { title: `Pago por revisar en el pedido${ref(number)}`, body: delivery };
    const products = names.length ? listWithMore(names, more, " y ", (n) => `${n} más`) : more === 1 ? "un producto" : `${more} productos`;
    return { title: `Revisa el pedido${ref(number)}`, body: `El cliente mandó su captura y quedó fuera ${products}, sin completar. Agrégalo si corresponde.${withoutDelivery ? ` ${delivery}` : ""}` };
  },
  captureWithoutOrder: (cancelled) => ({ title: "Un cliente mandó una captura", body: cancelled === null
    ? "Aún no hay un pedido donde registrarla. Cuando lo haya, registra tú el pago."
    : `El pedido #${cancelled} está cancelado. Revisa el chat.` }),
  photoUnknown: { title: "Revisa el chat", body: "Un cliente mandó una foto que no pudimos reconocer." },
  orderAfterCapture: (number) => ({ title: `Pedido nuevo${ref(number)}`, body: "El cliente ya mandó su captura. Registra el pago." }),
  alsoWrote: "También escribió algo más.",
  deliveryUnclear: { title: "Revisa una entrega", body: "Un cliente escribió sobre la entrega de su pedido. Si ya lo tiene, márcalo como entregado." },
  deliveryShortStock: (number, name) => ({ title: `No marcamos el pedido${ref(number)} como entregado`, body: `Falta stock de ${name ?? "un producto"}.` }),
  voucherUnclear: (number, courier) => ({ title: `Revisa el voucher de ${courier}`, body: `No sabemos si es del pedido${ref(number)}. Si lo es, márcalo como enviado.` }),
  shipmentUnpaid: (number) => ({ title: `No marcamos el pedido${ref(number)} como enviado`, body: "No tiene un pago confirmado." }),
  shipmentShortStock: (number, name) => ({ title: `No marcamos el pedido${ref(number)} como enviado`, body: `Falta stock de ${name ?? "un producto"}.` }),
};

const pt: Texts = {
  notRecognized: (source) => ({ title: "Produto não reconhecido", body: source === "photo"
    ? "Um cliente enviou uma foto que não corresponde ao seu catálogo. Veja o chat."
    : "Um cliente pediu um produto que não encontramos no seu catálogo. Veja o chat." }),
  notClear: (names, more) => ({ title: "Produto não claro", body: `Um cliente pediu um produto que corresponde a vários do seu catálogo${names.length ? `: ${names.join(", ")}${more ? ` e mais ${more}` : ""}` : ""}. Veja o chat.` }),
  variantMissing: (name, attributes) => ({ title: "Falta a variante", body: `Um cliente pediu ${name ?? "um produto"} mas não disse qual ${attributes.length ? attributes.join(" ou ") : "variante"}. Veja o chat.` }),
  variantNotAvailable: (name, offered) => ({ title: "Variante indisponível", body: `Um cliente pediu uma variante de ${name ?? "um produto"} que não existe ou não está à venda.${offered.length ? ` Só é vendido em ${joinList(offered, " e ")}.` : ""} Veja o chat.` }),
  askedVariantNotFound: (names) => ({ title: "Variante indisponível", body: `Um cliente pediu uma variante que não encontramos.${names.length ? ` Desse modelo há: ${joinList(names, " e ")}.` : ""} Veja o chat.` }),
  quantityAboveLimit: (name) => ({ title: "Veja o chat", body: `Um cliente pediu mais de ${maxQuantity} unidades de ${name ?? "um produto"}. Nenhuma foi adicionada.` }),
  unclearItem: (number) => ({ title: "Veja o chat", body: number === null
    ? "Um cliente pediu para remover ou alterar um produto, mas não tem um pedido aberto."
    : `Um cliente pediu para remover ou alterar um produto do pedido #${number}, mas não sabemos qual.` }),
  unnamedAdd: { title: "Veja o chat", body: "Um cliente pediu mais de um produto sem dizer qual." },
  variantOnly: { title: "Veja o chat", body: "Um cliente mencionou uma variante sem dizer qual produto alterar." },
  imageWithRequest: { title: "Veja o chat", body: "Um cliente enviou uma imagem que não é um produto e pediu algo no texto." },
  orderClosed: (number) => ({ title: "Veja o chat", body: number === null
    ? "Um cliente pediu para alterar um pedido que não pode mais ser modificado."
    : `Um cliente pediu para alterar o pedido #${number}, que não pode mais ser modificado.` }),
  severalProblems: (count, names, more) => ({ title: "Veja o chat", body: `Um cliente pediu várias coisas e não conseguimos aplicar ${count}${names.length ? `: ${joinList([...names, ...(more ? [more === 1 ? "outra" : `outras ${more}`] : [])], " e ")}` : ""}.` }),
  failed: { title: "Não conseguimos revisar uma mensagem", body: "Uma mensagem de um cliente não pôde ser revisada. Veja no chat." },
  onlyItemKept: (number) => ({ title: `Revise o pedido${ref(number)}`, body: "Um cliente pediu para remover o único produto do pedido." }),
  ready: (number) => ({ title: number === null ? "Pedido pronto" : `Pedido #${number} pronto`, body: "Um cliente diz que terminou o pedido. Revise e obtenha o link." }),
  newOrder: (number, previous) => ({ title: `Novo pedido${ref(number)}`, body: `Um cliente pediu mais produtos depois do fechamento d${previous === null ? "o pedido anterior" : `o pedido #${previous}`}.` }),
  notApplied: (number) => ({ title: "Veja o chat", body: number === null
    ? "Um cliente escreveu algo que não conseguimos aplicar a um pedido."
    : `Um cliente escreveu algo sobre o pedido #${number} que não conseguimos aplicar.` }),
  paymentRequest: (order, number, { names, more }) => {
    const missing = names.length ? listWithMore(names, more, " e ", (n) => `mais ${n}`) : more === 1 ? "um produto" : `${more} produtos`;
    const title = "Veja o chat";
    if (order === "closed") return { title, body: `Um cliente quer pagar, mas o pedido${ref(number)} já tem um pagamento ou está fechado. Veja o chat.` };
    if (names.length + more > 0) return { title, body: `Um cliente quer pagar${number === null ? "" : ` o pedido #${number}`}, mas falta completar ${missing}.` };
    return { title, body: `Um cliente quer pagar${number === null ? "" : ` o pedido #${number}`}.` };
  },
  orderChangedAfterLink: (number) => ({ title: `Pedido${ref(number)} mudou`, body: `Um cliente mudou o pedido${ref(number)} depois de receber o link. Revise antes de cobrar.` }),
  changedAfterLink: "O pedido mudou depois de enviar o link.",
  grewWithPayment: (number, balance) => ({ title: `Pedido${ref(number)} mudou`, body: `Um cliente adicionou produtos ao pedido${ref(number)}, que já tem um pagamento. ${balance === null ? "Não falta cobrar nada." : `Falta cobrar ${balance}.`}` }),
  grewWithReceipt: (number, total) => ({ title: `Pedido${ref(number)} mudou`, body: `Um cliente adicionou produtos ao pedido${ref(number)}, que tem um pagamento para revisar. O total agora é ${total}.` }),
  alsoChanged: (number) => `O pedido${ref(number)} também mudou.`,
  productNotAvailable: (name) => ({ title: "Produto indisponível", body: `Um cliente pediu ${name ?? "um produto"}${name === null ? "" : ","} que não está mais à venda. Veja o chat.` }),
  productHidden: (name) => ({ title: "Produto indisponível", body: `Um cliente pediu ${name ?? "um produto"}${name === null ? "" : ","} que é um produto oculto. Veja o chat: você pode adicioná-lo ao pedido ou mostrá-lo de novo em Produtos.` }),
  readyWithPendings: (number, { names, more }) => ({ title: "Veja o chat", body: `Um cliente diz que terminou o pedido${number === null ? "" : ` #${number}`}, mas falta completar ${names.length ? listWithMore(names, more, " e ", (n) => `mais ${n}`) : more === 1 ? "um produto" : `${more} produtos`}.` }),
  variantForSeveralPendings: ({ names, more }) => ({ title: "Veja o chat", body: `Um cliente mencionou uma variante sem dizer de qual ${names.length ? `produto: ${listWithMore(names, more, " e ", (n) => `mais ${n}`)}` : `de ${more} produtos`}.` }),
  newOrderNote: (number) => `Foi criado o novo pedido #${number}.`,
  replyNotSent: { title: "Não conseguimos responder a um cliente", body: "Veja o chat e responda." },
  lowerPrice: { title: "Veja o chat", body: "Um cliente pediu outro preço." },
  paymentReported: { title: "Veja o chat", body: "Um cliente diz que já pagou." },
  needsAnswer: { title: "Veja o chat", body: "Um cliente escreveu algo que precisa da sua resposta." },
  shortStock: (number, { names, more }) => ({ title: "Veja o chat", body: `O pedido${ref(number)} não tem estoque suficiente de ${names.length ? listWithMore(names, more, " e ", (n) => `mais ${n}`) : more === 1 ? "um produto" : `${more} produtos`}.` }),
  withoutStock: (name) => ({ title: "Veja o chat", body: `Um cliente pediu ${name ?? "um produto"}, que não tem estoque.` }),
  captureToReview: (number, { names, more }, withoutDelivery) => {
    const delivery = "Ainda falta a entrega e o total pode mudar. Espere por ela antes de aprovar.";
    if (names.length + more === 0) return { title: `Pagamento para revisar no pedido${ref(number)}`, body: delivery };
    const products = names.length ? listWithMore(names, more, " e ", (n) => `mais ${n}`) : more === 1 ? "um produto" : `${more} produtos`;
    return { title: `Revise o pedido${ref(number)}`, body: `O cliente enviou o comprovante e ficou de fora ${products}, sem completar. Adicione se for o caso.${withoutDelivery ? ` ${delivery}` : ""}` };
  },
  captureWithoutOrder: (cancelled) => ({ title: "Um cliente enviou um comprovante", body: cancelled === null
    ? "Ainda não há um pedido onde registrá-lo. Quando houver, registre você o pagamento."
    : `O pedido #${cancelled} está cancelado. Veja o chat.` }),
  photoUnknown: { title: "Veja o chat", body: "Um cliente enviou uma foto que não conseguimos reconhecer." },
  orderAfterCapture: (number) => ({ title: `Novo pedido${ref(number)}`, body: "O cliente já enviou o comprovante. Registre o pagamento." }),
  alsoWrote: "Também escreveu outra coisa.",
  deliveryUnclear: { title: "Confira uma entrega", body: "Um cliente escreveu sobre a entrega do pedido. Se já recebeu, marque como entregue." },
  deliveryShortStock: (number, name) => ({ title: `Não marcamos o pedido${ref(number)} como entregue`, body: `Falta estoque de ${name ?? "um produto"}.` }),
  voucherUnclear: (number, courier) => ({ title: `Revise o voucher da ${courier}`, body: `Não sabemos se é do pedido${ref(number)}. Se for, marque como enviado.` }),
  shipmentUnpaid: (number) => ({ title: `Não marcamos o pedido${ref(number)} como enviado`, body: "Não tem um pagamento confirmado." }),
  shipmentShortStock: (number, name) => ({ title: `Não marcamos o pedido${ref(number)} como enviado`, body: `Falta estoque de ${name ?? "um produto"}.` }),
};

const textsOf: Readonly<Record<NoticeLocale, Texts>> = { es, "pt-BR": pt };
const maxNamedProducts = 3;

function ref(number: number | null) { return number === null ? "" : ` #${number}`; }

/** «A», «A y B», «A, B y C». */
function joinList(items: readonly string[], conjunction: string) {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")}${conjunction}${items.at(-1)}`;
}

/** «A, B y C», or «A, B y 2 más» when names are left over: the rest is counted, never written. */
function listWithMore(names: readonly string[], more: number, conjunction: string, rest: (count: number) => string) {
  return more === 0 ? joinList(names, conjunction) : `${names.join(", ")}${conjunction}${rest(more)}`;
}

function textOf(notice: SellerNotice, texts: Texts, { names }: NoticeContext): Text {
  const orderNumber = (id: OrderId | null) => (id === null ? null : names.orderNumbers.get(id) ?? null);
  const product = (id: ProductId) => names.products.get(id);
  const productName = (id: ProductId) => product(id)?.name ?? null;
  const namesOf = (ids: readonly ProductId[]) => ids.flatMap((id) => productName(id) ?? []);
  /** Up to three names; pendings with no name (doubtful or deleted product) and the names past the third are counted. */
  const listOf = (ids: readonly ProductId[], unnamed: number): ProductList => {
    const named = namesOf(ids);
    return { names: named.slice(0, maxNamedProducts), more: unnamed + (ids.length - named.length) + Math.max(0, named.length - maxNamedProducts) };
  };
  switch (notice.kind) {
    case "not_identified": return texts.notRecognized(notice.source);
    case "not_clear": {
      const named = namesOf(notice.productIds);
      return texts.notClear(named.slice(0, maxNamedProducts), Math.max(0, named.length - maxNamedProducts));
    }
    case "variant_missing": return texts.variantMissing(productName(notice.productId), product(notice.productId)?.attributeNames ?? []);
    case "variant_not_available": return texts.variantNotAvailable(productName(notice.productId), notice.offered?.values ?? []);
    case "asked_variant_not_found": return texts.askedVariantNotFound(namesOf(notice.productIds));
    case "quantity_above_limit": return texts.quantityAboveLimit(productName(notice.productId));
    case "unclear_item": return texts.unclearItem(orderNumber(notice.orderId));
    case "unnamed_add": return texts.unnamedAdd;
    case "variant_only": return texts.variantOnly;
    case "image_with_request": return texts.imageWithRequest;
    // «No open order» is the unclear item without an order to name.
    case "no_open_order": return texts.unclearItem(null);
    case "order_closed": return texts.orderClosed(orderNumber(notice.orderId));
    case "several_problems": {
      const named = namesOf(notice.productIds);
      return texts.severalProblems(notice.problemCount, named, notice.problemCount - named.length);
    }
    case "failed": return texts.failed;
    case "not_applied": return texts.notApplied(orderNumber(notice.orderId));
    case "payment_request": return texts.paymentRequest(notice.order.kind, notice.order.kind === "none" ? null : orderNumber(notice.order.orderId), listOf(notice.productIds, notice.unnamed));
    case "order_changed_after_link": {
      const number = orderNumber(notice.orderId);
      const found = names.standings.get(notice.orderId);
      if (found?.standing.kind === "to_review") return texts.grewWithReceipt(number, formatAmount(found.total));
      if (found?.standing.kind === "confirmed") return texts.grewWithPayment(number, found.standing.balance.amount > 0 ? formatAmount(found.standing.balance) : null);
      // Confirmed without a payment.
      return texts.orderChangedAfterLink(number);
    }
    case "product_not_available": return (notice.reason === "hidden" ? texts.productHidden : texts.productNotAvailable)(notice.productId === null ? null : productName(notice.productId));
    case "ready_with_pendings": return texts.readyWithPendings(orderNumber(notice.orderId), listOf(notice.productIds, notice.unnamed));
    case "variant_for_several_pendings": return texts.variantForSeveralPendings(listOf(notice.productIds, notice.unnamed));
    case "only_item_kept": return texts.onlyItemKept(orderNumber(notice.orderId));
    case "ready": return texts.ready(orderNumber(notice.orderId));
    case "new_order": return texts.newOrder(orderNumber(notice.orderId), orderNumber(notice.previousOrderId));
    case "reply_not_sent": return texts.replyNotSent;
    case "lower_price": return texts.lowerPrice;
    case "payment_reported": return texts.paymentReported;
    case "needs_answer": return texts.needsAnswer;
    case "short_stock": {
      const { names: named, more } = listOf(notice.productIds, 0);
      return texts.shortStock(orderNumber(notice.orderId), { names: named, more: more + notice.more });
    }
    case "without_stock": return texts.withoutStock(productName(notice.productId));
    case "capture_to_review": return texts.captureToReview(orderNumber(notice.orderId), listOf(notice.productIds, 0), notice.withoutDelivery);
    // A cancelled order whose number is gone still reads as one without an order.
    case "capture_without_order": return texts.captureWithoutOrder(orderNumber(notice.orderId));
    case "photo_unknown": return texts.photoUnknown;
    case "order_after_capture": return texts.orderAfterCapture(orderNumber(notice.orderId));
    case "delivery_unclear": return texts.deliveryUnclear;
    case "delivery_short_stock": return texts.deliveryShortStock(orderNumber(notice.orderId), notice.productId === null ? null : productName(notice.productId));
    case "voucher_unclear": return texts.voucherUnclear(orderNumber(notice.orderId), notice.courier);
    case "shipment_unpaid": return texts.shipmentUnpaid(orderNumber(notice.orderId));
    case "shipment_short_stock": return texts.shipmentShortStock(orderNumber(notice.orderId), notice.productId === null ? null : productName(notice.productId));
  }
}

/** The texts of a notice in the device's language. A buyer's message, phone or WhatsApp id never reaches them; the question names catalog products and attributes, plus the short value tokens the reader extracted. */
export function renderSellerNotice(notice: SellerNotice, locale: NoticeLocale, context: NoticeContext): Result<RenderedSellerNotice, Readonly<{ code: "INVALID_NOTICE_DATA"; message: string; retryable: false }>> {
  const texts = textsOf[locale];
  const { title, body: ownBody } = textOf(notice, texts, context);
  // The device's sentence about the link comes first; the question closes the body in the buyer's language.
  const suffixes = "changedAfterLink" in notice || "question" in notice
    ? [notice.changedAfterLink ? texts.changedAfterLink : null, notice.question ? suggestedQuestionText(notice.question) : null].flatMap((text) => text ?? [])
    : [];
  const created = "newOrderId" in notice && notice.newOrderId ? context.names.orderNumbers.get(notice.newOrderId) : undefined;
  // One ending at most: telling that the order changed takes the place of «También escribió algo más».
  const ending = notice.alsoChangedOrderId ? texts.alsoChanged(context.names.orderNumbers.get(notice.alsoChangedOrderId) ?? null) : notice.alsoWrote ? texts.alsoWrote : null;
  // The new-order sentence belongs to the device's own text, so the question still closes the body.
  const body = [ownBody, created === undefined ? null : texts.newOrderNote(created), ...suffixes, ending].flatMap((text) => text ?? []).join(" ");
  // The data is the contract the phone parses on tap: a payload that does not match is never sent.
  const data = sellerNoticeDataSchema.safeParse({ v: 1, companyId: context.companyId, messageId: context.messageId, target: sellerNoticeTarget(notice).kind });
  if (!data.success) return err({ code: "INVALID_NOTICE_DATA", message: "Invalid seller notice data", retryable: false });
  return ok({ title, body, data: data.data, groupKey: context.chatId });
}
