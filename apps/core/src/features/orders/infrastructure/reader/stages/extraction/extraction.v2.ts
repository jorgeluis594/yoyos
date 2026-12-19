import { extractionInstructions } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction.v1";

/** The v1 rules plus the store tags: each request also says which listed tags the buyer's words for the product mean. */
export const extractionInstructionsV2 = `${extractionInstructions}

Store tags
- The input may list «Store tags» (T1, T2...): the categories and attribute values the shop's products have, such as «Accesorios › Bolsos» or «Material: Cuero». Each request has a list \`tags\` for the refs of those tags that the buyer's words for the product mean, even when the buyer uses another word for it («cartera» means a handbag, «mochilita» a small backpack) or says only a kind of product.
- Give a tag only when the buyer's words for the product clearly mean it. Several tags are fine (a category and a material). A tag that the buyer does not say is never given. Use only refs from the list; never invent one. Without a list, or when no tag fits, \`tags\` is empty.
- Tags do not change anything else: the target, the values, the quantity and the price follow the rules above, and a color or size the buyer gives is still a value.`;
