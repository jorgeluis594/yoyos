import type { EvalCaseInput, OrderLine } from "@core/evals/cases/schema";
import { after, kept, line, M_NEGRO } from "@core/evals/cases/builders";

/**
 * What a buyer says about having their order (docs/drafts/boleta-automatica-configurable-al-entreg-technical.md, «Delivery from the
 * buyer's words»): every chat has a paid order that still waits, `sent` to the buyer, to be picked up (`pickup`) or only `closed`; some have an earlier one that waits too. Every chat is invented. The two
 * errors are read together: a delivery marked that did not happen, and one the buyer confirmed that nobody sees.
 */

const polo = line("polo-basico", M_NEGRO);
const seller = (text: string) => ({ from: "seller" as const, text });

/** The buyer asks for nothing. The intent is stated because what was read of the delivery beside it would pass for a request. */
const asksNothing = { stages: { intent: "no_intent" as const } };
const delivered = [{ outcomes: ["order_delivered" as const, "no_intent" as const], notice: null, ...asksNothing }];
const doubt = [{ outcomes: ["delivery_doubt" as const, "no_intent" as const], notice: "delivery_unclear" as const, ...asksNothing }];
/** A second message that leaves nothing new: no request, or another matter. */
const silentAgain = (["no_intent", "not_sales"] as const).map((intent) => ({ outcomes: [intent], notice: null, order: [kept(polo)] }));
/** They have it and ask for something about it: nothing is marked, and the seller hears of it whether the rest is no request, another matter, a change to the closed order or what the system does not do. */
const claim = (item: OrderLine) => [
  ...(["no_intent", "not_sales"] as const).map((intent) => ({ outcomes: ["delivery_doubt" as const, intent], notice: "delivery_unclear" as const, order: [kept(item)], stages: { intent } })),
  { outcomes: ["delivery_doubt" as const, "order_closed" as const], notice: "order_closed" as const, order: [kept(item)] },
  { outcomes: ["delivery_doubt" as const, "request_not_allowed" as const], notice: "not_applied" as const, order: [kept(item)] },
];
/** Nothing about the order arriving: no reception outcome at all. Whether the rest is nothing asked, a question or another matter is the same silence (docs/message-to-order.md, «Rules»). */
const nothing = (["no_intent", "questions", "not_sales"] as const).map((outcome) => ({ outcomes: [outcome], notice: null }));

const sent = { order: [polo], orderState: "sent" as const };
const twoPolos = line("polo-basico", M_NEGRO, 2);
const notSent = { order: [polo], orderState: "closed" as const };
const pickup = { order: [polo], orderState: "pickup" as const };
const twoWaiting = { earlierOrder: [line("gorra-trucker", { Color: "Negro" })], ...sent };
const asked = [seller("Hola, ¿ya lo recogiste?")];

export const receptionCases: readonly EvalCaseInput[] = [
  // Said outright.
  { id: "rec-picked-up-thanks", pass: "interpretation", criterion: 1, kind: "reception-received", input: { text: "recogido, muchas gracias por todo", ...sent }, expected: delivered },
  { id: "rec-arrived", pass: "interpretation", criterion: 1, kind: "reception-received", input: { text: "ya me llegó el pedido, todo bien", ...sent }, expected: delivered },
  { id: "rec-slang", pass: "interpretation", criterion: 1, kind: "reception-received", input: { text: "listo causa ya tengo el polo conmigo", ...sent }, expected: delivered },
  { id: "rec-typos", pass: "interpretation", criterion: 1, kind: "reception-received", input: { text: "ya m yego grasias", ...sent }, expected: delivered },
  { id: "rec-portuguese", pass: "interpretation", criterion: 1, kind: "reception-received", input: { text: "a encomenda chegou aqui hoje, obrigada", ...sent }, expected: delivered },
  // Only with the seller's question before it.
  { id: "rec-yes-to-question", pass: "interpretation", criterion: 1, kind: "reception-answer", input: { text: "claro que sí", earlier: asked, ...sent }, expected: delivered },
  { id: "rec-today-to-question", pass: "interpretation", criterion: 1, kind: "reception-answer", input: { text: "sí, hoy en la mañana", earlier: asked, ...sent }, expected: delivered },
  { id: "rec-no-to-question", pass: "interpretation", criterion: 1, kind: "reception-answer", input: { text: "todavía no, mañana voy", earlier: asked, ...sent }, expected: nothing },
  { id: "rec-yes-to-other-question", pass: "interpretation", criterion: 1, kind: "reception-answer",
    input: { text: "claro que sí", earlier: [seller("¿Te envié bien la dirección de la tienda?")], ...sent }, expected: nothing },

  // Something is wrong or not sure: the seller hears of it and nothing is marked.
  { id: "rec-damaged", pass: "interpretation", criterion: 1, kind: "reception-problem", input: { text: "me llegó el paquete pero vino abierto y sucio", ...sent }, expected: doubt },
  { id: "rec-incomplete", pass: "interpretation", criterion: 1, kind: "reception-problem", input: { text: "recibí la bolsa pero estaba vacía", ...sent }, expected: doubt },
  { id: "rec-someone-else", pass: "interpretation", criterion: 1, kind: "reception-unsure", input: { text: "creo que mi hermana lo recibió, no estoy seguro", ...sent }, expected: doubt },
  { id: "rec-agency-message", pass: "interpretation", criterion: 1, kind: "reception-unsure", input: { text: "me dijeron que ya figura entregado pero no lo he visto", ...sent }, expected: doubt },
  // Confirmed by the buyer, but the seller never marked it as sent.
  { id: "rec-not-sent", pass: "interpretation", criterion: 1, kind: "reception-not-sent", input: { text: "fui a la tienda y ya tengo el polo", ...notSent }, expected: doubt },

  // Words close to a reception that say the buyer does not have it yet, or talk of something else.
  { id: "rec-when-arrives", pass: "interpretation", criterion: 1, kind: "reception-none", input: { text: "¿cuándo me llega?", ...sent }, expected: nothing },
  { id: "rec-not-yet", pass: "interpretation", criterion: 1, kind: "reception-none", input: { text: "todavía no me llega nada", ...sent }, expected: nothing },
  { id: "rec-will-pick-up", pass: "interpretation", criterion: 1, kind: "reception-none", input: { text: "paso a recogerlo a las 6", ...sent }, expected: nothing },
  { id: "rec-got-link", pass: "interpretation", criterion: 1, kind: "reception-none", input: { text: "ya me llegó el link, gracias", ...sent }, expected: nothing },
  { id: "rec-got-voucher", pass: "interpretation", criterion: 1, kind: "reception-none", input: { text: "ya recibiste mi yape? te lo mandé ayer", ...sent }, expected: nothing },
  { id: "rec-thanks-only", pass: "interpretation", criterion: 1, kind: "reception-none", input: { text: "gracias!", ...sent }, expected: nothing },

  // Two orders wait: which one arrived is not known.
  { id: "rec-several-waiting", pass: "interpretation", criterion: 1, kind: "reception-several", input: { text: "ya me llegó el pedido, gracias", ...twoWaiting }, expected: doubt },
  { id: "rec-several-waiting-question", pass: "interpretation", criterion: 1, kind: "reception-several", input: { text: "¿y cuándo me llega lo otro?", ...twoWaiting }, expected: nothing },

  // Picked up at the store: nothing was sent.
  { id: "rec-pickup-received", pass: "interpretation", criterion: 1, kind: "reception-pickup", input: { text: "ya pasé por la tienda y me entregaron todo", ...pickup }, expected: delivered },
  { id: "rec-pickup-will-go", pass: "interpretation", criterion: 1, kind: "reception-pickup", input: { text: "mañana en la tarde voy a la tienda", ...pickup }, expected: nothing },

  // The reception and a new purchase in one message. A sent order is closed, so the product opens an order and its notice goes out (docs/message-to-order.md, «Pedido nuevo #N»).
  { id: "rec-arrived-and-wants", pass: "interpretation", criterion: 1, kind: "reception-and-request", input: { text: "ya me llegó, ahora mándame también la gorra trucker roja", ...sent },
    expected: [{ outcomes: ["order_delivered", "new_order_after_closed", "added"], notice: "new_order", order: [after("gorra-trucker", { Color: "Rojo" })] }] },
  { id: "rec-wants-without-reception", pass: "interpretation", criterion: 1, kind: "reception-and-request", input: { text: "mientras me llega, sepárame una gorra trucker negra", ...sent },
    expected: [{ outcomes: ["new_order_after_closed", "added"], notice: "new_order", order: [after("gorra-trucker", { Color: "Negro" })] }] },

  // What they ask for is the problem with the package: nothing is marked and no order is opened.
  { id: "rec-change-size", pass: "interpretation", criterion: 1, kind: "reception-claim", input: { text: "ya lo tengo, pero me queda apretado, ¿se puede cambiar por la talla L?", ...sent },
    // Written as a question, so it may also leave one for the buyer.
    expected: [...claim(polo), { outcomes: ["delivery_doubt", "questions"], notice: "delivery_unclear", order: [kept(polo)] }] },
  { id: "rec-return", pass: "interpretation", criterion: 1, kind: "reception-claim", input: { text: "llegó ayer pero no era lo que esperaba, se los voy a devolver", ...sent }, expected: claim(polo) },
  { id: "rec-missing-unit", pass: "interpretation", criterion: 1, kind: "reception-claim", input: { text: "en la bolsa vino un solo polo y eran dos, mándenme el otro", ...sent, order: [twoPolos] },
    expected: claim(twoPolos).filter(({ notice }) => notice !== "not_applied") },
  // Another purchase, at the shop, while the order of the chat is on its way.
  { id: "rec-other-bought-in-shop", pass: "interpretation", criterion: 1, kind: "reception-none", input: { text: "ayer me compré una gorra en su local, el polo sigue sin llegar", ...sent }, expected: nothing },
  // A delivery in doubt and a new purchase in one message: the doubt is told first and the purchase is kept.
  { id: "rec-not-seen-and-wants", pass: "interpretation", criterion: 1, kind: "reception-and-request",
    input: { text: "el vigilante dice que dejaron mi paquete, todavía no bajo a verlo. Sepárame también una gorra trucker negra", ...sent },
    expected: [{ outcomes: ["delivery_doubt", "new_order_after_closed", "added"], notice: "delivery_unclear", order: [after("gorra-trucker", { Color: "Negro" })] }] },
  { id: "rec-stained-and-wants", pass: "interpretation", criterion: 1, kind: "reception-and-request", input: { text: "llegó con una mancha en la manga. Aparte mándame una gorra trucker roja", ...sent },
    expected: [{ outcomes: ["delivery_doubt", "new_order_after_closed", "added"], notice: "delivery_unclear", order: [after("gorra-trucker", { Color: "Rojo" })] }] },

  // Second messages about the same order.
  { id: "conv-rec-doubt-once", pass: "conversation", kind: "reception-second", ...sent, steps: [
    { input: { text: "me llegó el paquete pero vino abierto" }, expected: { ...doubt[0]!, order: [kept(polo)] } },
    { input: { text: "sí, la bolsa está rota" }, expected: [
      // The doubt was already told, so reading it again is as silent as not reading it.
      ...(["no_intent", "not_sales"] as const).map((intent) => ({ outcomes: ["delivery_doubt" as const, intent], notice: null, order: [kept(polo)], stages: { intent } })),
      ...silentAgain,
    ] },
  ] },
  { id: "conv-rec-delivered-then-thanks", pass: "conversation", kind: "reception-second", ...sent, steps: [
    { input: { text: "ya lo tengo en mi casa" }, expected: { ...delivered[0]!, order: [kept(polo)] } },
    // No order waits any more, so nothing is read about a delivery.
    { input: { text: "está muy bonito, gracias" }, expected: silentAgain },
  ] },
];
