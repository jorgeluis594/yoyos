import type { EvalCaseInput } from "@core/evals/cases/schema";
import { after, kept, line, L_NEGRO, M_NEGRO } from "@core/evals/cases/builders";

/**
 * Conversations that are not about sales, next to the purchases that must never be taken for one (docs/message-to-order.md,
 * «Conversations that are not about sales»). Every chat is invented. The two kinds are read together: `not-sales` measures the
 * notices saved, and the `purchase-…` kinds the losses, where one `not_sales` answer is a sale nobody sees.
 */

const buyer = (text: string) => ({ from: "buyer" as const, text });
const seller = (text: string) => ({ from: "seller" as const, text });
const notSales = [{ outcomes: ["not_sales" as const], notice: null }];
const noIntent = [{ outcomes: ["no_intent" as const], notice: null }];
/** Not taken for another matter: a notice of doubt. */
const doubt = { outcomes: ["reader_doubt" as const], notice: "not_applied" as const };
const polo = line("polo-basico", M_NEGRO);
/** The chat is already a sales one: with earlier messages and shop categories, the version that may answer `not_sales` reads the question. */
const shopTalk = [buyer("hola buenas, hasta qué hora atienden"), seller("Hola, hasta las 8 de la noche"), buyer("ah ya perfecto")];

/** The chat is about a digital wallet the seller helps to open: paperwork, not products. */
const walletHelp = [buyer("buenas, me dijeron que usted ayuda con las cuentas"), seller("Hola, sí. ¿Qué necesita, abrir la billetera o recuperar la clave?"),
  buyer("la clave, me sale error"), seller("Mándeme una captura de lo que le aparece y lo vemos")];
const printerHelp = [seller("Oye, ¿ya pudiste con la impresora?"), buyer("nada, sigue atascando el papel"), seller("Es el rodillo, está gastado. Tienes que cambiarlo"),
  buyer("ah ya, el rodillo")];
const loanTalk = [seller("Buenas tardes, le escribo por el préstamo que solicitó"), buyer("sí dígame"), seller("Le aprobaron 2000, ¿cómo prefiere las cuotas?")];
const familyTalk = [buyer("ya llegaron a la casa de la abuela?"), seller("Sí, hace rato. Estamos almorzando"), buyer("qué bueno, guárdenme un plato")];

export const notSalesCases: readonly EvalCaseInput[] = [
  // Not about sales: the earlier messages show another matter and the message continues it. Silent, with its own outcome.
  { id: "ns-loan-monthly", pass: "interpretation", criterion: 1, kind: "not-sales", input: { text: "mensuales", earlier: loanTalk }, expected: notSales },
  { id: "ns-wallet-progress-1", pass: "interpretation", criterion: 1, kind: "not-sales", input: { text: "avances me hacen de su billetera bim", earlier: walletHelp }, expected: notSales },
  { id: "ns-your-turn", pass: "interpretation", criterion: 1, kind: "not-sales",
    input: { text: "ahora ustedes", earlier: [seller("Ya terminamos de pintar la sala, quedó bonita"), buyer("nosotros recién acabamos el cuarto"), seller("Jaja nos ganaron")] }, expected: notSales },
  { id: "ns-printer-part-1", pass: "interpretation", criterion: 1, kind: "not-sales",
    input: { text: "me ayudas con eso donde compro o si tiene que se una medida", earlier: printerHelp }, expected: notSales },
  { id: "ns-wallet-verification", pass: "interpretation", criterion: 1, kind: "not-sales",
    input: { text: "no yo deseo verificación de yape", earlier: [buyer("hola una consulta"), seller("Hola, ¿es para abrir la cuenta nueva?")] }, expected: notSales },
  { id: "ns-family-pickup", pass: "interpretation", criterion: 1, kind: "not-sales", input: { text: "tráeme dos cuando vengas", earlier: [...familyTalk, seller("¿Quieres tamales? Quedaron varios")] }, expected: notSales },

  // First purchases with nothing before: added.
  { id: "ns-first-buy-full", pass: "interpretation", criterion: 1, kind: "purchase-first", input: { text: "hola buenas, quiero un polo básico negro talla M" },
    expected: [{ outcomes: ["added"], notice: null, order: [after("polo-basico", M_NEGRO)] }] },
  { id: "ns-first-buy-two", pass: "interpretation", criterion: 1, kind: "purchase-first", input: { text: "me separas 2 polos básicos L en negro porfa" },
    expected: [{ outcomes: ["added"], notice: null, order: [after("polo-basico", L_NEGRO, 2)] }] },

  // Confused or cut-off first messages: whatever is understood, the seller hears of it.
  { id: "ns-cut-want-1", pass: "interpretation", criterion: 1, kind: "purchase-confused", input: { text: "kiero el d la foto q pusieron ayr" }, expected: [{ outcomes: ["reader_doubt"], notice: "not_applied" }, { notice: "unnamed_add" }, { notice: "not_identified" }] },
  { id: "ns-cut-size", pass: "interpretation", criterion: 1, kind: "purchase-confused", input: { text: "en M para mi hijo uno d esos" }, expected: [{ outcomes: ["reader_doubt"], notice: "not_applied" }, { notice: "unnamed_add" }, { notice: "not_identified" }] },
  { id: "ns-cut-half", pass: "interpretation", criterion: 1, kind: "purchase-confused", input: { text: "si me mandas el negr" }, expected: [{ outcomes: ["reader_doubt"], notice: "not_applied" }, { notice: "unnamed_add" }, { notice: "not_identified" }] },

  // A product the shop does not sell is still a purchase, also after another matter.
  { id: "ns-missing-blender", pass: "interpretation", criterion: 1, kind: "purchase-not-sold", input: { text: "quiero comprar una licuadora" }, expected: [{ outcomes: ["not_identified"], notice: "not_identified" }] },
  { id: "ns-missing-after-printer", pass: "interpretation", criterion: 1, kind: "purchase-not-sold",
    input: { text: "ya, y véndeme también una mochila escolar", earlier: printerHelp }, expected: [{ outcomes: ["not_identified"], notice: "not_identified" }] },

  // The chat was about another matter and turns to a purchase: added.
  { id: "ns-turn-from-wallet", pass: "interpretation", criterion: 1, kind: "purchase-after-other",
    input: { text: "ya quedó gracias, y de paso mándame un polo básico negro M", earlier: walletHelp }, expected: [{ notice: null, order: [after("polo-basico", M_NEGRO)] }] },
  { id: "ns-turn-from-family-1", pass: "interpretation", criterion: 1, kind: "purchase-after-other",
    input: { text: "oye y sepárame una gorra trucker roja", earlier: familyTalk }, expected: [{ notice: null, order: [after("gorra-trucker", { Color: "Rojo" })] }] },
  { id: "ns-turn-from-loan-1", pass: "interpretation", criterion: 1, kind: "purchase-after-other",
    input: { text: "dame 2 chompas tejidas", earlier: loanTalk }, expected: [{ notice: null, order: [after("chompa-tejida", { Talla: "Única" }, 2)] }] },
  // After another matter, a purchase that names nothing the catalog can tell is still a purchase.
  { id: "ns-turn-unnamed", pass: "interpretation", criterion: 1, kind: "purchase-after-other",
    input: { text: "y ese que tienes en tu estado cuánto, lo quiero", earlier: familyTalk }, expected: [{ notice: "unnamed_add" }] },

  // Words of a sale that name no product, right after another matter: the seller hears of them.
  { id: "ns-turn-pay", pass: "interpretation", criterion: 1, kind: "purchase-after-other",
    input: { text: "pásame el link que ya te pago", earlier: familyTalk }, expected: [{ notice: "payment_request" }] },
  { id: "ns-turn-size-only", pass: "interpretation", criterion: 1, kind: "purchase-after-other",
    input: { text: "mejor en L nomás", earlier: loanTalk }, expected: [{ notice: "not_applied" }, { notice: "unnamed_add" }] },

  // Only an amount, right after another matter, while a sale is in progress: it may be about the order, so it is never silent.
  { id: "ns-amount-order-1", pass: "interpretation", criterion: 1, kind: "purchase-in-progress", input: { text: "que sean dos", order: [polo], earlier: familyTalk }, expected: [doubt, { notice: null, order: [after("polo-basico", M_NEGRO, 2)] }] },
  { id: "ns-amount-pending", pass: "interpretation", criterion: 1, kind: "purchase-in-progress", input: { text: "que sean dos", pendings: [{ product: "polera-capucha" }], earlier: familyTalk }, expected: [doubt] },
  // A photo of something the shop may lack: it notifies whatever its caption says.
  { id: "ns-photo-miss-size", pass: "interpretation", criterion: 1, kind: "purchase-photo-miss", input: { photo: { shows: "not_found" }, caption: "este en M", earlier: familyTalk }, expected: [{ outcomes: ["not_identified"], notice: "not_identified" }] },

  // A question of a sales chat only asks: nothing is added or changed and nobody is notified, with an open order or without one.
  { id: "ns-ask-size-order", pass: "interpretation", criterion: 1, kind: "question-in-talk", input: { text: "tienes el polo en L?", order: [polo], earlier: shopTalk }, expected: noIntent },
  { id: "ns-ask-size-slang-order", pass: "interpretation", criterion: 1, kind: "question-in-talk", input: { text: "hay el polito en L causa", order: [polo], earlier: shopTalk }, expected: noIntent },
  { id: "ns-ask-size-1", pass: "interpretation", criterion: 1, kind: "question-in-talk", input: { text: "hay el polito en L causa", earlier: shopTalk }, expected: noIntent },
  { id: "ns-ask-colour-order-1", pass: "interpretation", criterion: 1, kind: "question-in-talk", input: { text: "y en blanco hay?", order: [polo], earlier: shopTalk }, expected: noIntent },
  { id: "ns-ask-stock-order", pass: "interpretation", criterion: 1, kind: "question-in-talk", input: { text: "te queda stock de la chompa?", order: [polo], earlier: shopTalk }, expected: noIntent },
  { id: "ns-ask-price-size-order", pass: "interpretation", criterion: 1, kind: "question-in-talk", input: { text: "cuánto sale el polo básico en M", order: [polo], earlier: shopTalk }, expected: noIntent },
  // The same question with a wish is a request.
  { id: "ns-ask-and-want", pass: "interpretation", criterion: 1, kind: "question-in-talk", input: { text: "tienes el polo básico negro en L? si hay dame uno", earlier: shopTalk },
    expected: [{ notice: null, order: [after("polo-basico", L_NEGRO)] }] },

  // Requests about a sale notify, with the order open or without one.
  { id: "ns-cancel-with-order", pass: "interpretation", criterion: 1, kind: "purchase-request", input: { text: "cancela mi pedido por favor", order: [polo], earlier: familyTalk },
    expected: [{ outcomes: ["request_not_allowed"], notice: "not_applied", order: [kept(polo)] }] },
  { id: "ns-discount-no-order", pass: "interpretation", criterion: 1, kind: "purchase-request", input: { text: "hazme una rebajita si llevo varios polos" },
    expected: [{ outcomes: ["request_not_allowed"], notice: "not_applied" }] },
  { id: "ns-refund-no-order-1", pass: "interpretation", criterion: 1, kind: "purchase-request",
    input: { text: "devuélvame mi plata, la polera llegó rota" }, expected: [{ outcomes: ["request_not_allowed"], notice: "not_applied" }] },
];
