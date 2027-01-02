import { z } from "zod";
import type { StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import type { IntentReading, ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import { receptionReadings, type Reception } from "@core/src/features/orders/domain/reception";

export const receptionBlockVersion = "reception-v1";

const receptionSchema = z.strictObject({
  reception: z.enum(receptionReadings).describe("Whether the buyer says that they, or someone for them, already have the package of an earlier purchase."),
});

const receptionJson = (() => {
  const schema = z.toJSONSchema(receptionSchema, { target: "draft-7" }) as { properties: Record<string, unknown>; required: string[] };
  return { properties: schema.properties, required: schema.required };
})();

export const receptionInstructions = `Whether the buyer has their order
The buyer has an order of the shop that is not delivered yet. Besides your answer above, say what the buyer's current message says about having it.
- received: the buyer says without doubt that they, or someone for them, already have it, such as «ya lo recogí, gracias», «me llegó todo bien» or «já recebi», or answers yes to the shop's question whether they already have it or picked it up. It does not matter how it reached them, at the shop included, whether they name the package or what they bought, how few words they use, or that they also give thanks.
- received_with_problem: they have it or part of it and something is wrong: another size or color, something broken or missing.
- unsure: it could be saying that they have it, but it is not clear, such as «mi hermana fue ayer», or somebody else or the courier's record says that it was delivered and the buyer has not seen it or is not sure.
- none: anything else. Saying that it waits at the agency or is with the courier, that they will pick it up later, asking whether or when it arrives, or only thanking, does not say that they have it.
- When the same message also asks for products, still answer reception for what it says of the earlier package.
- Speaking of that package is not a request by itself. When the message only tells whether they have it, answers the shop's question about it, or asks when or whether it arrives, the outcome is no_intent, even if reception is unsure. What the buyer also asks for, such as another product, a change or a return, is read by the rules above.`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The block read apart from the order part; anything invalid is doubtful and never fails the reading. */
function parseReception(answer: Readonly<Record<string, unknown>>): Reception {
  const parsed = receptionSchema.safeParse({ reception: answer.reception });
  return parsed.success ? parsed.data.reception : "unsure";
}

/** The base version with the block appended to its instructions, schema and answer; its order wording and its parser stay as they are. */
export function withReception(base: StageVersion<ReadingInput, IntentReading>): StageVersion<ReadingInput, IntentReading> {
  const schema = base.jsonSchema as { properties: Record<string, unknown>; required: readonly string[] };
  return {
    ...base,
    version: `${base.version}+${receptionBlockVersion}`,
    instructions: `${base.instructions}\n\n${receptionInstructions}`,
    jsonSchema: { ...base.jsonSchema, properties: { ...schema.properties, ...receptionJson.properties }, required: [...schema.required, ...receptionJson.required] },
    parse: (answer, input) => {
      if (!isRecord(answer)) return base.parse(answer, input);
      const order = Object.fromEntries(Object.entries(answer).filter(([field]) => field !== "reception"));
      const parsed = base.parse(order, input);
      return parsed.success ? { success: true, data: { ...parsed.data, reception: parseReception(answer) } } : parsed;
    },
    insteadFor: undefined,
  };
}
