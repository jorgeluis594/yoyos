import { resolutionJsonSchema } from "@core/src/features/orders/infrastructure/reader/stages/resolution/resolution.v1";
import { resolutionInstructionsV2 } from "@core/src/features/orders/infrastructure/reader/stages/resolution/resolution.v2";
import { reword } from "@core/src/features/orders/infrastructure/reader/stages/reword";

/** The v2 rules in words for any option, plus the option each unmatched value is of. */
export const resolutionInstructionsV3 = `${reword(resolutionInstructionsV2, [
  ["such as a size or a color.", "such as a size, a color, a flavor or a capacity."],
  ["(a color or size the catalog does not offer): copy each exactly as in \"values\".", "(a value of an option that the catalog does not offer): give each as {quote, attribute}, the quote copied exactly as in \"values\"."],
  ["a color or size in the tags", "an option value in the tags"],
  ["and unmatched «celeste».", "and unmatched {«celeste», Color}."],
])}

The option of an unmatched value. "attribute" is the name, written as the catalog writes it, of the attribute of the chosen product that the words are a value of, judged by their meaning: a color the product does not come in is still a value of the attribute that holds its colors, whatever it is called, and «1 L» is a value of the one that holds «500 ml». It is null when the product has no attribute of that kind. A measure that tells variants apart is a value.`;

export const resolutionJsonSchemaV3 = {
  ...resolutionJsonSchema, properties: { results: { ...resolutionJsonSchema.properties.results, items: {
    ...resolutionJsonSchema.properties.results.items, properties: { ...resolutionJsonSchema.properties.results.items.properties,
      unmatched: { type: "array", description: "Only for chosen: the buyer's value words that fit no value of the chosen product, each with the option it is a value of.",
        items: { type: "object", additionalProperties: false, required: ["quote", "attribute"], properties: { quote: { type: "string" }, attribute: { type: ["string", "null"] } } } },
    },
  } } },
} as const;
