import { z } from "zod";
import { intentAnswerSchema, intentInstructions } from "@core/src/features/orders/infrastructure/reader/stages/intent/intent.v1";

/** Words that tell of a purchase on their own, whatever the chat was about. */
export const purchaseWordKinds = ["product", "size_or_look", "order", "payment"] as const;
/** Words that tell of a purchase only while a sale is in progress: an order line or a pending product they may be about. */
export const saleInProgressWordKinds = ["quantity", "unstated_size"] as const;
/** The same two groups as version 3 names them, for any option of a product. */
export const purchaseWordKindsV3 = ["product", "option_value", "order", "payment"] as const;
export const saleInProgressWordKindsV3 = ["quantity", "unstated_option"] as const;
/** Every kind the answer may give; `other_matter` never tells of a purchase. */
const saleWordKinds = [...purchaseWordKinds, ...saleInProgressWordKinds, "other_matter"] as const;

/**
 * The v1 answer with one more outcome: the message is not about buying from the shop. `saleWords` comes first so the model reads the message on
 * its own before deciding, and it is checked against the outcome: a message with one of `purchaseWordKinds`, or of `saleInProgressWordKinds` during a sale, is never `not_sales` (intent-parser.ts).
 */
export const intentAnswerSchemaV2 = z.strictObject({
  saleWords: z.array(z.strictObject({
    text: z.string().describe("The words, copied from the buyer's message."),
    kind: z.enum(saleWordKinds).describe("product: a product it names, any physical thing a shop could sell, or one it only points at that the recent messages had not mentioned, such as something seen in a post, a photo or a live. size_or_look: an exact size (a letter or a number) or a colour, material or design it states. order: an order or a delivery of one. payment: paying, or the way or the link to pay. quantity: only a number or an amount. unstated_size: the word size or measure, or the like, without saying which one. other_matter: the thing, account, app, service, procedure or advice the recent messages are already dealing with as a matter other than buying here, a detail of it, or where or how to get something for it."),
  })).describe("The words of the buyer's message that could be about a sale, each with what it is. Empty when it has none."),
  ...intentAnswerSchema.shape,
  outcome: z.enum(["requests", "no_intent", "not_sales", "unsure"]).describe("requests: the message asks for something about the order. no_intent: it asks for nothing. not_sales: it clearly belongs to a matter other than buying from this shop. unsure: it may ask for something but you cannot tell what."),
});

export type IntentAnswerV2 = z.infer<typeof intentAnswerSchemaV2>;

/** The JSON schema sent as the strict output format. */
export const intentJsonSchemaV2: Record<string, unknown> = (() => {
  const schema: Record<string, unknown> = z.toJSONSchema(intentAnswerSchemaV2, { target: "draft-7" });
  delete schema.$schema;
  return schema;
})();

/** The v1 rules plus the outcome `not_sales`, decided with what the shop sells and the recent messages of both sides. */
export const intentInstructionsV2 = `${intentInstructions}

Conversations that are not about sales
- The seller uses the same chat for other matters: relatives and friends, another business or service they run, suppliers, paperwork, help with a device. The input may start with «What the shop sells», the main kinds of product of its catalog. When it does, there is one more outcome, not_sales: the buyer's message clearly belongs to a matter other than buying from this shop. When it does not, never answer not_sales.
- Read the recent messages of both sides to know what the chat is about; what the seller wrote counts as much as what the buyer wrote. When they show another matter and the buyer's message continues it, answer not_sales, even if its words alone sound like wanting something, giving a detail or asking for help: what is wanted there is not a product of a shop. A service, a procedure, an appointment, a job, money, or advice about something the buyer already has or will get somewhere else is not a purchase here; asking where to get a thing that matter needs, or which one it needs, is asking for advice, not asking this shop for it.
- Decide only for this message, starting from its own words: give in saleWords those that could be about a sale, and what each one is. A product, a size or look, an order or a payment that the recent messages were not dealing with is never other_matter; neither is something it points at, asks the price of or wants when they never mentioned it. Whatever the chat was about before, and even if the seller just asked something about that other matter, a message with a product, a size or look, an order or a payment may have changed the subject to the shop: it is read by the rules above and is never not_sales.
- Wanting to buy a product the shop does not seem to sell is still a purchase: give the add. The list is only an idea of the shop, never a reason to answer not_sales to somebody who wants to buy something.
- A request about a sale stays a request, with or without an open order: cancelling it, a discount, returning money, paying. Order lines and pendings are a sale in progress: a message that could be about them is not not_sales.
- not_sales needs evidence in the recent messages: with none listed, or none about another matter, it is not an answer, and the rules above decide exactly as if it did not exist. Picking up, sending or asking about an order, a product or the shop belongs to the shop, so it is not not_sales.
- saleWords only serve to rule out not_sales. They never make a message a request, nor unsure: what it asks for, also in the caption of a photo or in a short answer, is told by the rules above.
- A question stays a question. A message that only asks the price of a product, whether there is any left, or which sizes, colours or models it comes in, or whether it comes in one of them, is no_intent with the reason question, with or without an open order: naming the product, the size or the colour is not saying that they want it. It is a request when the message also says that they want it, even when that depends on the answer (to send it, keep it or add it if there is one), or when it is the caption of a photo as told above.
- When you doubt between not_sales and a possible purchase, it is not not_sales: give the request when the message says what they want, or unsure when it may want something and you cannot tell what.
- A message that continues another matter is not_sales also when it asks for nothing. Greetings, thanks and the other cases of no_intent stay no_intent when no other matter is being dealt with.`;
