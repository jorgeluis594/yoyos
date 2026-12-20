import { extractionInstructions } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction.v1";

/** The v1 rules plus the store tags: each request also says which listed tags the buyer's words for the product mean. */
export const extractionInstructionsV2 = `${extractionInstructions}

Store tags
- The input may list «Store tags» (T1, T2...): the categories and attribute values the shop's products have, such as «Accesorios › Bolsos» or «Material: Cuero». Each request has a list \`tags\` for the refs of those tags that the buyer's words for the product mean, even when the buyer uses another word for it («cartera» means a handbag, «mochilita» a small backpack) or says only a kind of product.
- Give a tag only when the buyer's words for the product clearly mean it. Several tags are fine (a category and a material). A tag that the buyer does not say is never given. Use only refs from the list; never invent one. Without a list, or when no tag fits, \`tags\` is empty.
- Give the most specific tag that fits (the category itself, not the broader ones above it), together with the value tags the buyer states, such as a material.
- Tags are additional: the target's named words keep every word of the product name as the buyer wrote it, including the words that tell products of one kind apart (a model name, a finish, a material), and are never cut down to the kind of product because a tag covers it. The tag is never a replacement for the name words.
- Photos: when the input says the message is the caption of a photo that shows a catalog product, an add in it is about that product. Even if the buyer's words name some other kind of product, the target is photo_same_message: the photo decides the product, and the words are never read as another product to add.
- Tags do not change anything else: the target, the values, the quantity and the price follow the rules above, and a color or size the buyer gives is still a value.`;
