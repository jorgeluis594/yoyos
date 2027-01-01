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
The buyer has an order of the shop that is not delivered yet. Besides your answer above, say what the buyer's current message says about having it. It never changes the outcome or the requests.
- received: the buyer says without doubt that they, or someone for them, already have it, such as «ya lo recogí, gracias», «me llegó todo bien» or «já recebi», or answers yes to the shop's question whether they already have it or picked it up.
- received_with_problem: they have it or part of it and something is wrong: another size or color, something broken or missing.
- unsure: it could be saying that they have it, but it is not clear, such as «ya está» or «mi hermana fue ayer».
- none: anything else. Saying that it reached the agency or the courier, that they will pick it up later, asking whether it arrived, or only thanking, does not say that they have it.
- When the same message also asks for products, still answer reception for what it says of the earlier package.`;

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
