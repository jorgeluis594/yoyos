import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { brightenedInstructions, buildChooserPrompt, chooserInstructions, parseChooserAnswer, type ChooserInput } from "@core/src/features/products/infrastructure/product-matching/product-chooser";
import { answerInstructions, answerJsonSchema } from "@core/src/features/products/infrastructure/product-matching/openai-product-chooser";
import type { ProductId } from "@core/src/features/products/domain/product";

const png = async (width: number, height: number) => ({ bytes: new Uint8Array(await sharp({ create: { width, height, channels: 3, background: "#888" } }).png().toBuffer()), contentType: "image/png" });

async function input(count = 3, extra: Partial<ChooserInput> = {}): Promise<ChooserInput> {
  const image = await png(8, 8);
  return { whole: image, crop: image, brightened: null, caption: null, askedValues: [], candidates: Array.from({ length: count }, (_, n) => ({ productId: `product-${n}` as ProductId, image })), ...extra };
}

const textsOf = (prompt: Awaited<ReturnType<typeof buildChooserPrompt>>) => prompt.success ? prompt.data.parts.flatMap((part) => part.kind === "text" ? [part.text] : ["<image>"]) : [];

describe("product chooser", () => {
  test("labels candidates A, B, … in order and builds the prompt without product names", async () => {
    const prompt = await buildChooserPrompt(await input());
    expect(prompt.success && prompt.data.labels).toEqual(["A", "B", "C"]);
    expect(textsOf(prompt)).toEqual(["Customer image:", "<image>", "Located product:", "<image>", "Candidate A:", "<image>", "Candidate B:", "<image>", "Candidate C:", "<image>"]);
    expect(JSON.stringify(prompt)).not.toContain("product-");
  });

  test("adds the caption after the whole image, and the brightened copy after the located product, and says so", async () => {
    const prompt = await buildChooserPrompt(await input(1, { caption: "quiero el rojo", brightened: await png(4, 4) }));
    expect(textsOf(prompt)).toEqual(["Customer image:", "<image>", "Customer caption: quiero el rojo", "Located product:", "<image>", "Brightened copy of the located product:", "<image>", "Candidate A:", "<image>"]);
    expect(prompt.success && prompt.data.instructions).toBe(`${chooserInstructions} ${brightenedInstructions}`);
  });

  test("lists each asked value with its option and what the customer image says of it", async () => {
    const prompt = await buildChooserPrompt(await input(1, { caption: "la quiero de fresa, tamaño familiar", askedValues: [
      { attribute: "sabor", value: "fresa", inPhoto: "no" }, { attribute: "tamaño", value: "familiar", inPhoto: "unknown" }, { attribute: "", value: "light", inPhoto: "yes" }] }));
    expect(textsOf(prompt)).toContain("Values the customer asks (number: words, option, customer image):\n0: fresa, sabor, the customer image shows a different one\n"
      + "1: familiar, tamaño, the customer image cannot tell\n2: light, the customer image shows it");
  });

  test("the chooser prompt pins its model text for version v3", async () => {
    const prompt = await buildChooserPrompt(await input(2, { askedValues: (["yes", "no", "unknown"] as const).map((inPhoto) => ({ attribute: "option", value: inPhoto, inPhoto })) }));
    const askedValues = textsOf(prompt).find((text) => text.startsWith("Values"));
    await expect(`${JSON.stringify({ version: "v3", instructions: chooserInstructions, brightened: brightenedInstructions, answer: answerInstructions, askedValues,
      schema: answerJsonSchema(["A", "B"], 3) }, null, 2)}\n`).toMatchFileSnapshot("product-chooser.v3.model-text.json");
  });

  test("maps the chosen label back to its product id", async () => {
    expect(parseChooserAnswer({ choice: "B", confidence: 0.85, couldBe: {}, sameModel: {}, shows: {} }, await input(), ["A", "B", "C"])).toMatchObject({ success: true, data: { choice: { kind: "product", productId: "product-1", confidence: 0.85 } } });
  });

  test("maps none to a none choice", async () => {
    expect(parseChooserAnswer({ choice: "none", confidence: 0.4, couldBe: {}, sameModel: {}, shows: {} }, await input(), ["A", "B", "C"])).toMatchObject({ success: true, data: { choice: { kind: "none" } } });
  });

  test("a doubt names the candidates that could be the product, and only two to four of them", async () => {
    const labels = ["A", "B", "C", "D", "E"];
    const five = await input(5);
    const between = (couldBe: Record<string, number>) => parseChooserAnswer({ choice: "between", confidence: 0.5, couldBe, sameModel: {}, shows: {} }, five, labels);
    expect(between({ A: 0.9, C: 0.5, D: 0.2 })).toMatchObject({ success: true, data: { choice: { kind: "between", productIds: ["product-0", "product-2"] } } });
    expect(between({ A: 0.9 })).toMatchObject({ success: false });
    expect(between({ A: 1, B: 1, C: 1, D: 1, E: 1 })).toMatchObject({ success: false });
  });

  test("rejects an unknown label, a confidence outside 0 to 1, a missing field or extra fields as an invalid answer", async () => {
    const outputs = [{ choice: "D", confidence: 0.9, couldBe: {} }, { choice: "A", confidence: 1.2, couldBe: {} }, { choice: "A", couldBe: {} }, { choice: "A", confidence: 0.9 },
      { choice: "A", confidence: 0.9, couldBe: {}, reason: "x" }, { choice: "A", confidence: 0.9, couldBe: { A: 2 } }, "A", null];
    for (const output of outputs) expect(parseChooserAnswer(output, await input(), ["A", "B", "C"])).toMatchObject({ success: false });
  });

  test("an answer that leaves out which candidates show the asked values is invalid", async () => {
    const asked = await input(1, { askedValues: [{ attribute: "color", value: "rojo", inPhoto: "no" }] });
    expect(parseChooserAnswer({ choice: "A", confidence: 0.9, couldBe: {}, sameModel: {} }, asked, ["A"])).toMatchObject({ success: false });
    expect(parseChooserAnswer({ choice: "A", confidence: 0.9, couldBe: {}, sameModel: {}, shows: {} }, asked, ["A"])).toMatchObject({ success: false });
  });

  test("resizes images larger than 1024 px before sending", async () => {
    const prompt = await buildChooserPrompt({ whole: await png(3000, 1500), crop: await png(600, 400), brightened: null, caption: null, askedValues: [], candidates: [{ productId: "p" as ProductId, image: await png(600, 400) }] });
    const images = prompt.success ? prompt.data.parts.flatMap((part) => part.kind === "image" ? [part.image] : []) : [];
    const sizes = await Promise.all(images.map(async ({ bytes, contentType }) => ({ contentType, ...await sharp(bytes).metadata() })));
    expect(sizes.map(({ width, height, contentType }) => [width, height, contentType])).toEqual([[1024, 512, "image/jpeg"], [600, 400, "image/jpeg"], [600, 400, "image/jpeg"]]);
  });
});
