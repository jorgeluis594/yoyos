import { extractionConfirmInstructions } from "@core/src/features/orders/infrastructure/reader/stages/extraction/extraction_confirm.v1";

/** The v1 confirming rules plus the store tags, in other words than `extraction.v2.ts`. */
export const extractionConfirmInstructionsV2 = `${extractionConfirmInstructions}

Shop tags
- The input may include «Store tags» (T1, T2...): the kinds of product and the attribute values this shop sells, such as «Accesorios › Bolsos» or «Material: Cuero». For each request, fill the list \`tags\` with the refs of the tags that the words naming the product point at, including when the buyer says it with a different word than the shop («cartera» for a handbag, «mochilita» for a small backpack) or names only a kind of product.
- Add a tag only when those words clearly mean it; a color or kind the buyer did not say gets no tag. Take refs only from the list, and give an empty \`tags\` when none fits or the input has no tag list.
- Choose the most specific tag that fits (the category itself and not the broader ones that contain it), plus the value tags the buyer states, such as a material.
- Tags are extra information: the words that name the product stay complete in the target, with the words that tell products of one kind apart (a model name, a finish, a material), and are never shortened to the kind of product because a tag already covers it. A tag does not replace the name words.
- Photos: when the input says the message is a photo caption and the photo shows a catalog product, an add in it is about that product. If the words name another kind of product, the target is still photo_same_message: the photo decides the product, and those words are not another product to add.
- Everything else in the entry follows the rules above and does not change because of the tags.`;
