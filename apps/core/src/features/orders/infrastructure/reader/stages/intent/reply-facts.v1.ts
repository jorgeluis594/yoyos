import { z } from "zod";
import type { StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import type { IntentReading, IntentReplyAnswer, ReadingInput } from "@core/src/features/orders/domain/reader/readings";

export const replyFactsVersion = "reply-facts-v1";

const sureness = z.enum(["yes", "no", "unsure"]);
const replyAnswerSchema = z.strictObject({
  alsoForSeller: sureness.describe("Whether the message also says or asks something the order does not answer and a person of the shop should read."),
  complaint: sureness.describe("Whether the buyer complains about the shop, a product, a delivery or how they are being treated."),
  waitsForSeller: sureness.describe("Whether the buyer is waiting for a person of the shop to answer or to do something."),
  otherLanguage: z.boolean().describe("True when the buyer writes in neither Spanish nor Portuguese."),
  listChoice: z.strictObject({ request: z.number().int().describe("The position, starting at 1, of the entry of requests that chooses from the list."),
    position: z.number().int().describe("The number of the chosen line of the list."),
    words: z.string().describe("The shortest words copied from the message that pick the line, never the words that say how many units.") })
    .nullable().describe("Only when the buyer picks a line of the numbered list the shop sent, by its number or its place. Null otherwise."),
});
type ReplyAnswerShape = z.infer<typeof replyAnswerSchema>;

const replyKeys = Object.keys(replyAnswerSchema.shape) as (keyof ReplyAnswerShape)[];

const replyJson = (() => {
  const schema = z.toJSONSchema(replyAnswerSchema, { target: "draft-7" }) as { properties: Record<string, unknown>; required: string[] };
  return { properties: schema.properties, required: schema.required };
})();

export const replyFactsInstructions = `Facts for the shop's reply
The shop answers some messages by itself. Besides your answer above, say these facts about the buyer's message. They never change the outcome or the requests.
- alsoForSeller: yes when the message also says or asks something that is not about which products the buyer wants, such as shipping, delivery time, store hours or a discount. A question about the price or the sizes of what the buyer is ordering is not.
- complaint: yes when the buyer complains, is upset or reports something wrong.
- waitsForSeller: yes when the buyer expects a person to answer or act.
- Use unsure for a fact you cannot tell.
- otherLanguage: true when the buyer writes in neither Spanish nor Portuguese. Keep answering language as asked above.
- listChoice: the input may start with the numbered list the shop sent last. When the buyer picks one of its lines, such as «el 2» or «el segundo», give the entry of requests that picks it, the number of the line and, in words, the shortest words copied from the message that pick it, such as «el 2» or «del segundo», without the number of units. A number that is a quantity of units, such as «quiero 2», picks nothing. Null when there is no list or no pick.`;

/** The list the shop sent last, before the input of the base version, which stays as it is. */
const listBlock = (list: readonly string[] | null): string => list && list.length
  ? `Numbered list the shop sent last:\n${list.map((name, index) => `${index + 1}. ${name.replace(/\s+/gu, " ")}`).join("\n")}\n` : "";

const sure = (value: ReplyAnswerShape["complaint"]): boolean => value !== "no";

/** The block read apart from the order part; anything invalid is `unavailable` and never fails the reading. */
function parseReply(answer: Readonly<Record<string, unknown>>): IntentReplyAnswer {
  const parsed = replyAnswerSchema.safeParse(Object.fromEntries(replyKeys.map((key) => [key, answer[key]])));
  if (!parsed.success) return { facts: "unavailable", listChoice: null };
  const { alsoForSeller, complaint, waitsForSeller, otherLanguage, listChoice } = parsed.data;
  return { facts: { alsoForSeller: sure(alsoForSeller), complaint: sure(complaint), waitsForSeller: sure(waitsForSeller), otherLanguage }, listChoice };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The base version with the facts appended to its instructions, schema and answer; its order wording and its parser stay as they are. */
export function withReplyFacts(base: StageVersion<ReadingInput, IntentReading>): StageVersion<ReadingInput, IntentReading> {
  const schema = base.jsonSchema as { properties: Record<string, unknown>; required: readonly string[] };
  return {
    ...base,
    version: `${base.version}+${replyFactsVersion}`,
    instructions: `${base.instructions}\n\n${replyFactsInstructions}`,
    jsonSchema: { ...base.jsonSchema, properties: { ...schema.properties, ...replyJson.properties }, required: [...schema.required, ...replyJson.required] },
    renderInput: (input) => `${listBlock(input.reply?.list ?? null)}${base.renderInput(input)}`,
    parse: (answer, input) => {
      if (!isRecord(answer)) return base.parse(answer, input);
      const order = Object.fromEntries(Object.entries(answer).filter(([key]) => !(replyKeys as readonly string[]).includes(key)));
      const parsed = base.parse(order, input);
      return parsed.success ? { success: true, data: { ...parsed.data, reply: parseReply(answer) } } : parsed;
    },
    insteadFor: undefined,
  };
}
