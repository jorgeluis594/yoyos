import { resolutionInstructions } from "@core/src/features/orders/infrastructure/reader/stages/resolution/resolution.v1";

/** The v1 rules plus the tags a candidate carries. */
export const resolutionInstructionsV2 = `${resolutionInstructions}

Tags. A product may show «[tags: ...]» after its name: the categories and attribute values the shop gave it, such as «Accesorios › Bolsos; Material: Cuero». They say what kind of product it is, in the shop's words, and the buyer may name a product by its kind or by another word for it («cartera» for a handbag). When the buyer's words match a product's tags and its name, or a tag and no other candidate, that product is a fit. A tag alone never overrides a name that fits another candidate better, and a color or size in the tags is not a value the buyer gave.

Named. In a «may be» line, a label followed by «(named)» is a product whose name matched words of the mention; a label without it came only by its tags. When exactly one candidate is «(named)» and its name covers the buyer's words, choose it ("chosen") instead of "between": the others are products of the same kind that the tags brought in, and the buyer named this one. When two or more candidates are «(named)», or none is, or the buyer gave no name, decide as before.`;
