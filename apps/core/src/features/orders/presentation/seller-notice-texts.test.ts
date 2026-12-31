import { describe, expect, test } from "vitest";
import { renderSellerNotice } from "@core/src/features/orders/presentation/seller-notice-texts";
import type { NoticeNames, NoticeStanding } from "@core/src/features/orders/application/describe-chat-message-notice";
import type { SellerNotice } from "@core/src/features/orders/domain/seller-notice";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const order = (n: number) => id(n) as OrderId;
const product = (n: number) => id(n) as ProductId;
const names: NoticeNames = {
  orderNumbers: new Map([[order(1), 1023], [order(2), 1024]]),
  products: new Map([
    [product(1), { name: "Polo básico", attributeNames: ["talla", "color"] }],
    [product(2), { name: "Polo premium", attributeNames: ["talla"] }],
    [product(3), { name: "Gorra", attributeNames: [] }],
    [product(4), { name: "Short", attributeNames: [] }],
  ]),
  standings: new Map(),
};
const context = { companyId: id(100), messageId: id(101), chatId: id(102), names };
const rendered = (result: ReturnType<typeof renderSellerNotice>) => {
  if (!result.success) throw new Error(result.error.code);
  return result.data;
};
const es = (notice: SellerNotice) => rendered(renderSellerNotice(notice, "es", context));
const pt = (notice: SellerNotice) => rendered(renderSellerNotice(notice, "pt-BR", context));

describe("renderSellerNotice", () => {
  test("the notice names every value and the question at most three, with the option's own name", () => {
    const values = ["Negro", "Rojo", "Azul", "Verde", "Gris"] as const;
    const notice: SellerNotice = { kind: "variant_not_available", productId: product(1), offered: { attribute: "Color", values: [...values] }, newOrderId: null,
      question: { language: "es", kind: "variant_unavailable", product: "Polo básico", asked: "blanco", attribute: "Color", values: [] } };
    const two: SellerNotice = { ...notice, offered: { attribute: "Sabor", values: ["Fresa", "Vainilla"] },
      question: { language: "es", kind: "variant_unavailable", product: "Yogurt", asked: "chocolate", attribute: "Sabor", values: ["Fresa", "Vainilla"] } };
    const spanish = es(notice).body;
    const portuguese = pt(notice).body;

    for (const value of values) {
      expect(spanish).toContain(value);
      expect(portuguese).toContain(value);
    }
    expect(spanish).toContain("Solo se vende en");
    expect(portuguese).toContain("Só é vendido em");
    expect(es(two).body).toContain("¿En qué sabor, Fresa o Vainilla?");
    expect(es(notice).body).not.toContain("¿En qué color, Negro");
  });

  test("renders the product not recognized notice in Spanish with the data the phone opens by", () => {
    expect(es({ kind: "not_identified", source: "photo", newOrderId: null })).toEqual({
      title: "Producto no reconocido",
      body: "Un cliente envió una foto que no coincide con tu catálogo. Revisa el chat.",
      data: { v: 1, companyId: id(100), messageId: id(101), target: "message" },
      groupKey: id(102),
    });
    expect(es({ kind: "not_identified", source: "text", newOrderId: null }).body).toBe("Un cliente pidió un producto que no encontramos en tu catálogo. Revisa el chat.");
  });

  test("renders pt-BR texts for a pt-BR device", () => {
    expect(pt({ kind: "not_identified", source: "photo", newOrderId: null })).toMatchObject({
      title: "Produto não reconhecido",
      body: "Um cliente enviou uma foto que não corresponde ao seu catálogo. Veja o chat.",
    });
    expect(pt({ kind: "ready", orderId: order(1) })).toMatchObject({ title: "Pedido #1023 pronto", body: "Um cliente diz que terminou o pedido. Revise e obtenha o link." });
    expect(pt({ kind: "variant_missing", productId: product(1), newOrderId: null }).body).toBe("Um cliente pediu Polo básico mas não disse qual talla ou color. Veja o chat.");
  });

  test("names up to three products of an unclear product and counts the rest", () => {
    const body = (productIds: readonly ProductId[]) => es({ kind: "not_clear", productIds, newOrderId: null }).body;
    expect(body([product(1), product(2)])).toBe("Un cliente pidió un producto que coincide con varios de tu catálogo: Polo básico, Polo premium. Revisa el chat.");
    expect(body([product(1), product(2), product(3), product(4)])).toBe("Un cliente pidió un producto que coincide con varios de tu catálogo: Polo básico, Polo premium, Gorra y 1 más. Revisa el chat.");
  });

  test("asks for the attributes the product's variants have", () => {
    const body = (n: number) => es({ kind: "variant_missing", productId: product(n), newOrderId: null }).body;
    expect(body(1)).toBe("Un cliente pidió Polo básico pero no dijo qué talla o color. Revisa el chat.");
    expect(body(2)).toBe("Un cliente pidió Polo premium pero no dijo qué talla. Revisa el chat.");
    expect(body(3)).toBe("Un cliente pidió Gorra pero no dijo qué variante. Revisa el chat.");
  });

  test("renders the variant, quantity and unclear item notices", () => {
    expect(es({ kind: "variant_not_available", productId: product(1), newOrderId: null })).toMatchObject({
      title: "Variante no disponible", body: "Un cliente pidió una variante de Polo básico que no existe o no está a la venta. Revisa el chat." });
    expect(es({ kind: "quantity_above_limit", productId: product(1), newOrderId: null })).toMatchObject({
      title: "Revisa el chat", body: "Un cliente pidió más de 99 unidades de Polo básico. No se agregaron." });
    const unclear = (orderId: OrderId | null) => es({ kind: "unclear_item", orderId, namedItem: false, namedProductId: null, newOrderId: null }).body;
    expect(unclear(order(1))).toBe("Un cliente pidió quitar o cambiar un producto del pedido #1023, pero no sabemos cuál.");
    expect(unclear(null)).toBe("Un cliente pidió quitar o cambiar un producto, pero no tiene un pedido abierto.");
    expect(unclear(order(9))).toBe("Un cliente pidió quitar o cambiar un producto, pero no tiene un pedido abierto.");
  });

  test("names the order of a notice from the ids it carries, not from the chat's current order", () => {
    expect(es({ kind: "order_closed", orderId: order(1), newOrderId: null }).body).toBe("Un cliente pidió cambiar el pedido #1023, que ya no se puede modificar.");
    expect(es({ kind: "order_closed", orderId: order(9), newOrderId: null }).body).toBe("Un cliente pidió cambiar un pedido que ya no se puede modificar.");
  });

  test("opens the order for order notices and the message for every other notice", () => {
    expect(es({ kind: "ready", orderId: order(1) })).toMatchObject({ title: "Pedido #1023 listo", data: { target: "order" } });
    expect(es({ kind: "only_item_kept", orderId: order(1) })).toMatchObject({ title: "Revisa el pedido #1023", body: "Un cliente pidió quitar el único producto del pedido.", data: { target: "order" } });
    expect(es({ kind: "new_order", orderId: order(2), previousOrderId: order(1) })).toMatchObject({
      title: "Pedido nuevo #1024", body: "Un cliente pidió más productos después de cerrar el pedido #1023.", data: { target: "order" } });
    expect(es({ kind: "failed", newOrderId: null })).toMatchObject({ title: "No pudimos revisar un mensaje", body: "Un mensaje de un cliente no se pudo revisar. Revísalo en el chat.", data: { target: "message" } });
  });

  test("names the products of several problems and counts the rest", () => {
    const several = (problemCount: number, productIds: readonly ProductId[]) => es({ kind: "several_problems", problemCount, productIds, newOrderId: null });
    expect(several(2, [product(3)]).body).toBe("Un cliente pidió varias cosas y no pudimos aplicar 2: Gorra y otra.");
    expect(several(5, [product(3), product(1)]).body).toBe("Un cliente pidió varias cosas y no pudimos aplicar 5: Gorra, Polo básico y otras 3.");
    expect(several(2, []).body).toBe("Un cliente pidió varias cosas y no pudimos aplicar 2.");
    expect(several(2, [product(3)]).title).toBe("Revisa el chat");
  });

  test("tells a problem notice that a new order was created", () => {
    expect(es({ kind: "unnamed_add", newOrderId: order(2) }).body).toBe("Un cliente pidió más de un producto sin decir cuál. Se creó el pedido nuevo #1024.");
    expect(pt({ kind: "unnamed_add", newOrderId: order(2) }).body).toBe("Um cliente pediu mais de um produto sem dizer qual. Foi criado o novo pedido #1024.");
    expect(es({ kind: "unnamed_add", newOrderId: order(9) }).body).toBe("Un cliente pidió más de un producto sin decir cuál.");
  });

  test("refuses to render push data that does not match the shared contract", () => {
    expect(renderSellerNotice({ kind: "failed", newOrderId: null }, "es", { ...context, messageId: "not-a-uuid" }))
      .toMatchObject({ success: false, error: { code: "INVALID_NOTICE_DATA", retryable: false } });
  });
});

describe("renderSellerNotice with the single reader", () => {
  const ready = (orderId: OrderId | null, productIds: readonly ProductId[], unnamed: number): SellerNotice => ({ kind: "ready_with_pendings", orderId, productIds, unnamed });
  const several = (productIds: readonly ProductId[], unnamed: number): SellerNotice => ({ kind: "variant_for_several_pendings", productIds, unnamed, newOrderId: null });

  test("writes «falta completar Polo básico y 1 más» with one named and one doubtful pending", () => {
    expect(es(ready(order(1), [product(1)], 1))).toMatchObject({
      title: "Revisa el chat", body: "Un cliente dice que terminó el pedido #1023, pero falta completar Polo básico y 1 más.", data: { target: "message" } });
    expect(pt(ready(order(1), [product(1)], 1))).toMatchObject({
      title: "Veja o chat", body: "Um cliente diz que terminou o pedido #1023, mas falta completar Polo básico e mais 1." });
    expect(es(ready(null, [product(1)], 0)).body).toBe("Un cliente dice que terminó su pedido, pero falta completar Polo básico.");
    expect(pt(ready(null, [product(1)], 0)).body).toBe("Um cliente diz que terminou o pedido, mas falta completar Polo básico.");
    expect(es(ready(order(9), [product(1), product(2)], 0)).body).toBe("Un cliente dice que terminó su pedido, pero falta completar Polo básico y Polo premium.");
  });

  test("writes «falta completar 2 productos» when no pending has a name", () => {
    expect(es(ready(order(1), [], 1)).body).toBe("Un cliente dice que terminó el pedido #1023, pero falta completar un producto.");
    expect(es(ready(order(1), [], 2)).body).toBe("Un cliente dice que terminó el pedido #1023, pero falta completar 2 productos.");
    expect(pt(ready(order(1), [], 1)).body).toBe("Um cliente diz que terminou o pedido #1023, mas falta completar um produto.");
    expect(pt(ready(order(1), [], 2)).body).toBe("Um cliente diz que terminou o pedido #1023, mas falta completar 2 produtos.");
    // A product deleted since the message has no name either.
    expect(es(ready(order(1), [product(99)], 1)).body).toBe("Un cliente dice que terminó el pedido #1023, pero falta completar 2 productos.");
  });

  test("writes the several-pendings variant text with up to three names", () => {
    expect(es(several([product(1), product(2)], 0))).toMatchObject({
      title: "Revisa el chat", body: "Un cliente mencionó una variante sin decir de cuál producto: Polo básico y Polo premium.", data: { target: "message" } });
    expect(pt(several([product(1), product(2)], 0)).body).toBe("Um cliente mencionou uma variante sem dizer de qual produto: Polo básico e Polo premium.");
    expect(es(several([product(1), product(2), product(3), product(4)], 0)).body).toBe("Un cliente mencionó una variante sin decir de cuál producto: Polo básico, Polo premium, Gorra y 1 más.");
    expect(es(several([product(1), product(2)], 2)).body).toBe("Un cliente mencionó una variante sin decir de cuál producto: Polo básico, Polo premium y 2 más.");
    expect(es(several([], 3)).body).toBe("Un cliente mencionó una variante sin decir de cuál de 3 productos.");
    expect(pt(several([], 3)).body).toBe("Um cliente mencionou uma variante sem dizer de qual de 3 produtos.");
  });

  test("writes the product-not-available text without a name for a deleted product", () => {
    const notice = (productId: ProductId | null): SellerNotice => ({ kind: "product_not_available", productId, reason: "not_sold", newOrderId: null });
    expect(es(notice(product(1)))).toMatchObject({ title: "Producto no disponible", body: "Un cliente pidió Polo básico, que ya no está a la venta. Revisa el chat.", data: { target: "message" } });
    expect(pt(notice(product(1)))).toMatchObject({ title: "Produto indisponível", body: "Um cliente pediu Polo básico, que não está mais à venda. Veja o chat." });
    expect(es(notice(null)).body).toBe("Un cliente pidió un producto que ya no está a la venta. Revisa el chat.");
    expect(es(notice(product(99))).body).toBe("Un cliente pidió un producto que ya no está a la venta. Revisa el chat.");
    expect(pt(notice(null)).body).toBe("Um cliente pediu um produto que não está mais à venda. Veja o chat.");
  });

  test("renders a payment request on an open order in es and pt-BR", () => {
    const notice: SellerNotice = { kind: "payment_request", order: { kind: "open", orderId: order(1) }, productIds: [], unnamed: 0, newOrderId: null };
    expect(es(notice)).toMatchObject({ title: "Revisa el chat", body: "Un cliente quiere pagar el pedido #1023.", data: { target: "message" } });
    expect(pt(notice)).toMatchObject({ title: "Veja o chat", body: "Um cliente quer pagar o pedido #1023." });
  });

  test("renders a payment request with no order, or on an order that is closed", () => {
    const none: SellerNotice = { kind: "payment_request", order: { kind: "none" }, productIds: [], unnamed: 0, newOrderId: null };
    expect(es(none).body).toBe("Un cliente quiere pagar.");
    expect(pt(none).body).toBe("Um cliente quer pagar.");
    const closed: SellerNotice = { kind: "payment_request", order: { kind: "closed", orderId: order(1) }, productIds: [product(1)], unnamed: 0, newOrderId: null };
    expect(es(closed).body).toBe("Un cliente quiere pagar, pero el pedido #1023 ya tiene un pago o está cerrado. Revisa el chat.");
    expect(pt(closed).body).toBe("Um cliente quer pagar, mas o pedido #1023 já tem um pagamento ou está fechado. Veja o chat.");
  });

  test("renders a payment request with pendings left naming up to three products", () => {
    const open = { kind: "open", orderId: order(1) } as const;
    const one: SellerNotice = { kind: "payment_request", order: open, productIds: [product(1)], unnamed: 0, newOrderId: null };
    expect(es(one).body).toBe("Un cliente quiere pagar el pedido #1023, pero falta completar Polo básico.");
    expect(pt(one).body).toBe("Um cliente quer pagar o pedido #1023, mas falta completar Polo básico.");
    const many: SellerNotice = { kind: "payment_request", order: open, productIds: [product(1), product(2), product(3), product(4)], unnamed: 1, newOrderId: null };
    expect(es(many).body).toBe("Un cliente quiere pagar el pedido #1023, pero falta completar Polo básico, Polo premium, Gorra y 2 más.");
    expect(pt(many).body).toBe("Um cliente quer pagar o pedido #1023, mas falta completar Polo básico, Polo premium, Gorra e mais 2.");
    expect(es({ ...one, order: { kind: "none" } }).body).toBe("Un cliente quiere pagar, pero falta completar Polo básico.");
  });

  test("names the order a payment request created", () => {
    const notice: SellerNotice = { kind: "payment_request", order: { kind: "none" }, productIds: [], unnamed: 0, newOrderId: order(2) };
    expect(es(notice).body).toBe("Un cliente quiere pagar. Se creó el pedido nuevo #1024.");
  });

  test("renders «Pedido #N cambió» opening the order", () => {
    const notice: SellerNotice = { kind: "order_changed_after_link", orderId: order(1) };
    expect(es(notice)).toEqual({ title: "Pedido #1023 cambió", body: "Un cliente cambió el pedido #1023 después de recibir el enlace. Revísalo antes de cobrar.",
      data: { v: 1, companyId: id(100), messageId: id(101), target: "order" }, groupKey: id(102) });
    expect(pt(notice)).toMatchObject({ title: "Pedido #1023 mudou", body: "Um cliente mudou o pedido #1023 depois de receber o link. Revise antes de cobrar." });
  });

  test("renders the suggested question at the end of the body in the buyer's language", () => {
    const question = (language: "es" | "pt") => ({ language, kind: "which_variant", product: "Polo básico", attribute: "talla", values: ["S", "M", "L"] }) as const;
    const notice = (language: "es" | "pt"): SellerNotice => ({ kind: "variant_missing", productId: product(1), newOrderId: null, question: question(language) });
    expect(es(notice("es")).body).toBe("Un cliente pidió Polo básico pero no dijo qué talla o color. Revisa el chat. Polo básico: ¿en qué talla, S, M o L?");
    expect(es(notice("es")).body.endsWith("Polo básico: ¿en qué talla, S, M o L?")).toBe(true);
    expect(pt(notice("pt")).body.endsWith("Polo básico: em qual tamanho, S, M ou L?")).toBe(true);
    // The question is in the buyer's language, the rest in the device's.
    expect(es(notice("pt")).body.endsWith("Polo básico: em qual tamanho, S, M ou L?")).toBe(true);
  });

  test("appends the changed-after-link sentence in the device's language", () => {
    const notice: SellerNotice = { kind: "ready_with_pendings", orderId: order(1), productIds: [product(1)], unnamed: 0, changedAfterLink: true };
    expect(es(notice).body).toBe("Un cliente dice que terminó el pedido #1023, pero falta completar Polo básico. El pedido cambió después de enviar el enlace.");
    expect(pt(notice).body).toBe("Um cliente diz que terminou o pedido #1023, mas falta completar Polo básico. O pedido mudou depois de enviar o link.");
  });

  test("puts the changed-after-link sentence before the question", () => {
    const notice: SellerNotice = { kind: "unnamed_add", newOrderId: null, changedAfterLink: true, question: { language: "es", kind: "photo_product_name" } };
    expect(es(notice).body).toBe("Un cliente pidió más de un producto sin decir cuál. El pedido cambió después de enviar el enlace. ¿Me dices el nombre del producto de la foto?");
  });

  test("puts the new-order sentence before the question so the question closes the body", () => {
    const notice: SellerNotice = { kind: "unnamed_add", newOrderId: order(2), question: { language: "es", kind: "photo_product_name" } };
    expect(es(notice).body).toBe("Un cliente pidió más de un producto sin decir cuál. Se creó el pedido nuevo #1024. ¿Me dices el nombre del producto de la foto?");
  });

  test("the hidden reason uses the producto oculto body in Spanish and Portuguese", () => {
    const notice = (productId: ProductId | null): SellerNotice => ({ kind: "product_not_available", productId, reason: "hidden", newOrderId: null });
    expect(es(notice(product(1)))).toMatchObject({ title: "Producto no disponible",
      body: "Un cliente pidió Polo básico, que es un producto oculto. Revisa el chat: puedes agregarlo tú al pedido o mostrarlo de nuevo en Productos." });
    expect(pt(notice(product(1)))).toMatchObject({ title: "Produto indisponível",
      body: "Um cliente pediu Polo básico, que é um produto oculto. Veja o chat: você pode adicioná-lo ao pedido ou mostrá-lo de novo em Produtos." });
  });

  test("the not sold reason keeps the ya no está a la venta body", () => {
    const notice: SellerNotice = { kind: "product_not_available", productId: product(1), reason: "not_sold", newOrderId: null };
    expect(es(notice).body).toContain("que ya no está a la venta");
    expect(pt(notice).body).toContain("que não está mais à venda");
  });


  test("writes the generic not-applied text with and without an order number", () => {
    const notice = (orderId: OrderId | null): SellerNotice => ({ kind: "not_applied", orderId, newOrderId: null });
    expect(es(notice(order(1)))).toMatchObject({ title: "Revisa el chat", body: "Un cliente escribió algo sobre el pedido #1023 que no pudimos aplicar.", data: { target: "message" } });
    expect(pt(notice(order(1)))).toMatchObject({ title: "Veja o chat", body: "Um cliente escreveu algo sobre o pedido #1023 que não conseguimos aplicar." });
    expect(es(notice(null)).body).toBe("Un cliente escribió algo que no pudimos aplicar a un pedido.");
    expect(pt(notice(order(9))).body).toBe("Um cliente escreveu algo que não conseguimos aplicar a um pedido.");
  });
});

test("the notices of a turn open the message and say when something else was written", () => {
  const short: SellerNotice = { kind: "short_stock", orderId: order(1), productIds: [product(1), product(2), product(3)], more: 2, alsoWrote: true };
  expect(es(short)).toMatchObject({ title: "Revisa el chat", data: { target: "message" },
    body: "El pedido #1023 no tiene stock suficiente de Polo básico, Polo premium, Gorra y 2 más. También escribió algo más." });
  expect(pt(short).body).toBe("O pedido #1023 não tem estoque suficiente de Polo básico, Polo premium, Gorra e mais 2. Também escreveu outra coisa.");
  expect(es({ kind: "without_stock", productId: product(1) }).body).toBe("Un cliente pidió Polo básico, que no tiene stock.");
  expect(es({ kind: "reply_not_sent" })).toMatchObject({ title: "No pudimos responderle a un cliente", body: "Revisa el chat y contéstale." });
  expect([es({ kind: "needs_answer" }).body, es({ kind: "payment_reported" }).body, es({ kind: "lower_price" }).body])
    .toEqual(["Un cliente escribió algo que necesita tu respuesta.", "Un cliente dice que ya pagó.", "Un cliente pidió otro precio."]);
  expect(pt({ kind: "needs_answer" }).body).toBe("Um cliente escreveu algo que precisa da sua resposta.");
});

describe("a change of a confirmed or paid order", () => {
  const changed: SellerNotice = { kind: "order_changed_after_link", orderId: order(1), afterCommitment: true };
  const money = (amount: number, currency: "PEN" | "BRL") => ({ amount, currency });
  const rendering = (locale: "es" | "pt-BR", standing: NoticeStanding["standing"], currency: "PEN" | "BRL" = "PEN") =>
    rendered(renderSellerNotice(changed, locale, { ...context, names: { ...names, standings: new Map([[order(1), { standing, total: money(120, currency) }]]) } }));

  test("the notice says the balance, that nothing is left, or the total with a receipt to review, in es and pt", () => {
    const owing = (currency: "PEN" | "BRL") => ({ kind: "confirmed" as const, paid: money(95, currency), balance: money(25, currency) });
    expect(rendering("es", owing("PEN"))).toMatchObject({ title: "Pedido #1023 cambió", body: "Un cliente agregó productos al pedido #1023, que ya tiene un pago. Falta cobrar S/ 25.00." });
    expect(rendering("pt-BR", owing("BRL"), "BRL")).toMatchObject({ title: "Pedido #1023 mudou", body: "Um cliente adicionou produtos ao pedido #1023, que já tem um pagamento. Falta cobrar R$ 25,00." });
    const covered = { ...owing("PEN"), balance: money(0, "PEN") };
    expect(rendering("es", covered).body).toBe("Un cliente agregó productos al pedido #1023, que ya tiene un pago. No falta cobrar nada.");
    expect(rendering("pt-BR", covered).body).toBe("Um cliente adicionou produtos ao pedido #1023, que já tem um pagamento. Não falta cobrar nada.");
    expect(rendering("es", { kind: "to_review" }).body).toBe("Un cliente agregó productos al pedido #1023, que tiene un pago por revisar. El total ahora es S/ 120.00.");
    expect(rendering("pt-BR", { kind: "to_review" }, "BRL").body).toBe("Um cliente adicionou produtos ao pedido #1023, que tem um pagamento para revisar. O total agora é R$ 120,00.");
    // Confirmed without a payment keeps today's text.
    expect(rendering("es", { kind: "none" }).body).toBe(es({ kind: "order_changed_after_link", orderId: order(1) }).body);
  });

  test("a notice carries one ending at most", () => {
    const notice: SellerNotice = { kind: "short_stock", orderId: order(1), productIds: [product(3)], more: 0, alsoWrote: true, alsoChangedOrderId: order(1) };
    expect(es(notice).body).toBe("El pedido #1023 no tiene stock suficiente de Gorra. El pedido #1023 también cambió.");
    expect(pt(notice).body).toContain("O pedido #1023 também mudou.");
    expect(pt(notice).body).not.toContain("Também escreveu");
  });
});
