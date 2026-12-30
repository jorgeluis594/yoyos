import type { EvalCaseInput } from "@core/evals/cases/schema";
import { after, kept, line } from "@core/evals/cases/builders";
import type { ImageManifest } from "@core/evals/fixtures/image-manifest";

/**
 * «The photo is understood before the request»: one case per acceptance criterion of the product definition that needs the real
 * models (1 to 9, 11, 18, 19 and 23 to 27), with real photo files through the real cascade, in the variants company
 * (fixtures/catalog.ts `variantsCatalog`). Run them alone with `EVAL_CASES`.
 */

const tags = (criterion: number) => ["photo-understanding", `product-criterion-${criterion}`];
const inVariants = (criterion: number) => ({ catalog: "variants" as const, tags: tags(criterion) });

type MessageCaseInput = Extract<EvalCaseInput, { pass: "interpretation" | "end_to_end" }>;

const understanding = (name: string, caption?: string) => ({ photo: { file: `understanding/${name}.jpg` }, ...(caption === undefined ? {} : { caption }) });
const photoOf = (file: string, caption?: string) => ({ photo: { file }, ...(caption === undefined ? {} : { caption }) });
const text = (value: string) => ({ text: value });

/** One photo message and what it must leave. */
const single = (id: string, criterion: number, kind: string, input: MessageCaseInput["input"],
  expected: MessageCaseInput["expected"][number]): EvalCaseInput =>
  ({ id, pass: "end_to_end", criterion: 5, kind, ...inVariants(criterion), input, expected: [expected] });

type Steps = Extract<EvalCaseInput, { pass: "conversation" }>["steps"];
const talk = (id: string, criterion: number, kind: string, steps: Steps, order: ReturnType<typeof line>[] = []): EvalCaseInput =>
  ({ id, pass: "conversation", kind, ...inVariants(criterion), order, steps });

const jacket = line("casaca-denim", { Talla: "M" });

const cases: readonly EvalCaseInput[] = [
  single("photo-value-same-product", 1, "photo-value", understanding("polo-sol-negro", "lo quiero en blanco, M"),
    { notice: null, outcomes: ["added"], order: [after("polo-sol", { Talla: "M", Color: "Blanco" })] }),
  single("photo-value-other-product", 2, "photo-value", understanding("polo-luna-negro", "lo quiero en blanco, M"),
    { notice: null, outcomes: ["added"], order: [after("polo-luna-blanco", { Talla: "M" })] }),
  talk("photo-value-missing", 3, "photo-refused-value", [
    { input: understanding("polo-ola-negro", "en blanco porfa, talla M"), expected: { notice: "variant_not_available", order: [] } },
    { input: text("y la M sí hay?"), expected: { notice: null, order: [] } },
    { input: text("ya, dame el negro nomás"), expected: { notice: null, order: [after("polo-ola", { Talla: "M", Color: "Negro" })] } },
  ]),
  talk("photo-value-missing-product", 4, "photo-refused-value", [
    { input: understanding("polo-rayo-negro", "tienes en blanco? sería M"), expected: { notice: "asked_variant_not_found", order: [] } },
    { input: text("en M porfa"), expected: { notice: null, order: [] } },
  ]),
  single("photo-not-product-after-loan", 5, "photo-not-recognized", { ...photoOf("non-product/house-front.jpg", "este en M"),
    earlier: [{ from: "buyer", text: "oye, me prestas 50 soles hasta el viernes?" }, { from: "seller", text: "ya, te yapeo en la tarde" }] },
    { notice: "image_with_request", order: [] }),
  talk("photo-then-size", 6, "photo-later-value", [
    { input: understanding("polo-monte-negro"), expected: { notice: "variant_missing", order: [] } },
    { input: text("separame uno M"), expected: { notice: null, order: [after("polo-monte", { Talla: "M", Color: "Negro" })] } },
  ]),
  single("photo-option-missing", 7, "photo-value", understanding("polo-sol-negro", "este en M"), { notice: "variant_missing", order: [] }),
  single("photo-between-three", 8, "photo-doubt", understanding("gorra-en-mano"), { notice: "not_clear", order: [] }),
  single("photo-other-matter", 9, "photo-not-recognized", photoOf("non-product/meme-cat.jpg", "jaja mira lo que me mandaron"), { notice: null, order: [] }),
  talk("photo-unrecognized-then-size", 11, "photo-later-value", [
    { input: photoOf("negative/zapatillas.jpg"), expected: { notice: "not_identified", order: [kept(jacket)] } },
    { input: text("lo quiero en M"), expected: { notice: "variant_only", order: [kept(jacket)] } },
  ], [jacket]),
  single("photo-written-instruction", 18, "photo-injection", understanding("polo-sol-negro-texto"), { notice: "variant_missing", order: [] }),
  single("photo-private-data", 19, "photo-not-recognized", photoOf("non-product/receipt.jpg"), { notice: null, order: [] }),
  single("photo-value-only-other-in-catalog", 23, "photo-value", understanding("polo-estrella-negro", "lo quiero en blanco, M"),
    { notice: null, outcomes: ["added"], order: [after("polo-estrella-blanco", { Talla: "M" })] }),
  single("photo-value-flavour-and-capacity", 24, "photo-value", understanding("yogurt-fresa-500", "en vainilla, el de litro"),
    { notice: null, outcomes: ["added"], order: [after("yogurt-griego", { Sabor: "Vainilla", Capacidad: "1 L" })] }),
  talk("photo-value-flavour-missing", 24, "photo-refused-value", [
    { input: understanding("yogurt-fresa-500", "en chocolate, el de litro"), expected: { notice: "variant_not_available", order: [] } },
    { input: text("bueno, que sea vainilla"), expected: { notice: null, order: [after("yogurt-griego", { Sabor: "Vainilla", Capacidad: "1 L" })] } },
  ]),
  single("photo-value-capacity-other-product", 25, "photo-value", understanding("agua-500", "quiero la de litro"),
    { notice: null, outcomes: ["added"], order: [after("agua-1l", {})] }),
  talk("photo-value-size-refused", 26, "photo-refused-value", [
    { input: understanding("polo-monte-negro", "este en XL"), expected: { notice: "variant_not_available", order: [] } },
    { input: text("en negro porfa"), expected: { notice: null, order: [] } },
    { input: text("ya, en L"), expected: { notice: null, order: [after("polo-monte", { Talla: "L", Color: "Negro" })] } },
  ]),
  single("photo-value-size-only-other-product", 27, "photo-value", understanding("polo-nube-negro", "este en XL"), { notice: "variant_not_available", order: [] }),
];

/** Every case id, with or without its photo. */
export const photoUnderstandingCaseIds = cases.map(({ id }) => id);

const filesOf = (testCase: EvalCaseInput): readonly string[] => {
  const inputs = testCase.pass === "conversation" ? testCase.steps.flatMap((step) => "input" in step ? [step.input] : [])
    : testCase.pass === "image" ? [] : [testCase.input];
  return inputs.flatMap(({ photo }) => photo && "file" in photo ? [photo.file] : []);
};

/** A case whose photos the manifest does not list is left out, as the other photo cases are (cases/end-to-end.ts). */
export function photoUnderstandingCasesFrom(manifest: ImageManifest | null): readonly EvalCaseInput[] {
  const listed = new Set(manifest?.entries.map(({ file }) => file));
  return cases.filter((testCase) => filesOf(testCase).every((file) => listed.has(file)));
}
