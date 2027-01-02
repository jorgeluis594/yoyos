import { z } from "zod";
import type { StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import type { IntentReading, ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import type { TakenWords } from "@core/src/features/orders/domain/taken-words";
import type { TakingDatum } from "@core/src/features/orders/domain/team-notice";

export const takingDataVersion = "taking-data-v1";

const words = (what: string) => z.string().nullable().describe(`${what}, copied exactly from the buyer's words. Null when the buyer did not write it.`);

const takenShape = {
  buyerName: words("The buyer's own name"),
  recipientName: words("The name of another person who will receive or pick up the order"),
  recipientPhone: words("The phone of that other person"),
  phone: words("The buyer's own phone"),
  document: words("The identity document number of who receives or picks up"),
  address: words("The street address for a delivery"),
  district: words("The district"),
  province: words("The province or city"),
  agency: words("The agency of a courier where the buyer wants to pick up"),
  method: z.enum(["home", "agency", "store"]).nullable().describe("How the buyer wants to receive: home delivery, a courier agency or the shop itself. Null when not said."),
  methodWords: words("The words that say how the buyer wants to receive"),
};
export const takenWordsSchema = z.strictObject(takenShape);
export const takenKeys = Object.keys(takenShape) as (keyof typeof takenShape)[];

export const takenWordsJson = (() => {
  const schema = z.toJSONSchema(takenWordsSchema, { target: "draft-7" }) as { properties: Record<string, unknown>; required: string[] };
  return { properties: schema.properties, required: schema.required };
})();

export const takingDataInstructions = `Data for the order
The shop is taking this buyer's order in the chat. Besides your answer above, give the data of the order the buyer's message holds. It never changes the outcome or the requests.
- Copy each value exactly as the buyer wrote it. Never complete, correct, translate or guess a value. Never copy a value from a message of the shop.
- Use null for everything the buyer did not write.`;

const datumNames: Readonly<Record<TakingDatum, string>> = {
  name: "name", phone: "phone", method: "how to receive it", district: "district", province: "province", address: "address", agency: "agency",
  delivery_option: "choice of delivery option", document: "identity document", recipient_name: "name of who receives", recipient_phone: "phone of who receives",
};
const askedBlock = (asked: readonly TakingDatum[]) => (asked.length ? `The shop's last message asked for: ${asked.map((datum) => datumNames[datum]).join(", ")}.\n` : "");

/** The block read apart from the order part; anything invalid is `unavailable` and never fails the reading. */
export function parseTakenWords(answer: Readonly<Record<string, unknown>>): TakenWords | "unavailable" {
  const parsed = takenWordsSchema.safeParse(Object.fromEntries(takenKeys.map((key) => [key, answer[key]])));
  return parsed.success ? parsed.data : "unavailable";
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The base version with the data block appended to its instructions, schema and answer; its own parser stays as it is. */
export function withTakingData(base: StageVersion<ReadingInput, IntentReading>): StageVersion<ReadingInput, IntentReading> {
  const schema = base.jsonSchema as { properties: Record<string, unknown>; required: readonly string[] };
  return {
    ...base,
    version: `${base.version}+${takingDataVersion}`,
    instructions: `${base.instructions}\n\n${takingDataInstructions}`,
    jsonSchema: { ...base.jsonSchema, properties: { ...schema.properties, ...takenWordsJson.properties }, required: [...schema.required, ...takenWordsJson.required] },
    renderInput: (input) => `${askedBlock(input.taking?.asked ?? [])}${base.renderInput(input)}`,
    parse: (answer, input) => {
      if (!isRecord(answer)) return base.parse(answer, input);
      const order = Object.fromEntries(Object.entries(answer).filter(([key]) => !(takenKeys as readonly string[]).includes(key)));
      const parsed = base.parse(order, input);
      return parsed.success ? { success: true, data: { ...parsed.data, taking: parseTakenWords(answer) } } : parsed;
    },
    insteadFor: undefined,
  };
}
