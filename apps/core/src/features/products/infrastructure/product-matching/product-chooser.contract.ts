import sharp from "sharp";
import { expect, test } from "vitest";
import type { ChooseProduct } from "@core/src/features/products/application/identify-products-in-image";
import type { ImageBytes } from "@core/src/features/products/domain/image-identification";
import type { ProductId } from "@core/src/features/products/domain/product";

/** What the provider's HTTP boundary answers; each adapter test translates it to its provider's wire format. `couldBe` maps a candidate label to the probability that it could be the product, `shows` the number of an asked value to the labels whose photo shows it. */
export type ProviderReply =
  | Readonly<{ kind: "choice"; choice: string; confidence: number; couldBe?: Readonly<Record<string, number>>;
    sameModel?: Readonly<Record<string, number>>; shows?: Readonly<Record<string, readonly string[]>> }>
  | Readonly<{ kind: "malformed" }>
  | Readonly<{ kind: "status"; status: number }>
  | Readonly<{ kind: "timeout" }>
  | Readonly<{ kind: "network" }>;

/** The harness answers each request with the next reply of the list, and the last one for every request after. */
export type ChooserHarness = (...replies: readonly [ProviderReply, ...ProviderReply[]]) => Readonly<{ choose: ChooseProduct; sentImages: () => readonly number[]; requests: () => number }>;

const png = async (color: string): Promise<ImageBytes> =>
  ({ bytes: new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).png().toBuffer()), contentType: "image/png" });

async function input(options: Readonly<{ brightened?: boolean; caption?: string | null }> = {}) {
  const [whole, crop, first, second] = await Promise.all(["#f00", "#0f0", "#00f", "#ff0"].map(png));
  return { whole: whole!, crop: crop!, brightened: options.brightened ? await png("#fff") : null, caption: options.caption ?? null, askedValues: [{ attribute: "color", value: "blanco", inPhoto: "no" as const }],
    candidates: [{ productId: "product-a" as ProductId, image: first! }, { productId: "product-b" as ProductId, image: second! }] };
}

/** Every ChooseProduct adapter runs this suite against its controlled HTTP boundary. */
export function productChooserContract(harness: ChooserHarness) {
  test("sends the whole image, the crop and every candidate image once", async () => {
    const adapter = harness({ kind: "choice", choice: "A", confidence: 0.9 });
    await adapter.choose(await input());
    expect(adapter.sentImages()).toEqual([4]);
    const withCopy = harness({ kind: "choice", choice: "A", confidence: 0.9 });
    await withCopy.choose(await input({ brightened: true }));
    expect(withCopy.sentImages()).toEqual([5]);
  });

  test("returns the candidate chosen in the provider's structured output, with its call summary", async () => {
    expect(await harness({ kind: "choice", choice: "B", confidence: 0.91 }).choose(await input()))
      .toEqual({ success: true, data: { choice: { kind: "product", productId: "product-b", confidence: 0.91 },
        sameModels: [{ productId: "product-a", probability: 0, shows: [] }, { productId: "product-b", probability: 0, shows: [] }], call: expect.objectContaining({ step: "choose", attempts: 1 }) } });
  });

  test("the chooser answers the photographed product and the same model that shows the asked values", async () => {
    const reply = { kind: "choice", choice: "A", confidence: 0.9, sameModel: { B: 0.85 }, shows: { 0: ["B"], 3: ["B"] } } as const;
    expect(await harness(reply).choose(await input())).toMatchObject({ success: true, data: { choice: { productId: "product-a" },
      sameModels: [{ productId: "product-a", probability: 0, shows: [] }, { productId: "product-b", probability: 0.85, shows: [0] }] } });
  });

  test("a label the chooser was not given makes its answer invalid", async () => {
    for (const extra of [{ sameModel: { Z: 0.9 } }, { shows: { 0: ["Z"] } }]) {
      expect(await harness({ kind: "choice", choice: "A", confidence: 0.9, ...extra }).choose(await input())).toMatchObject({ success: false, error: { code: "INVALID_MATCHER_RESPONSE" } });
    }
  });

  test("returns none when the provider answers none", async () => {
    expect(await harness({ kind: "choice", choice: "none", confidence: 0.7 }).choose(await input())).toMatchObject({ success: true, data: { choice: { kind: "none" } } });
  });

  test("returns a doubt between the candidates the provider says could be the product", async () => {
    expect(await harness({ kind: "choice", choice: "between", confidence: 0.6, couldBe: { A: 0.9, B: 0.7 } }).choose(await input()))
      .toMatchObject({ success: true, data: { choice: { kind: "between", productIds: ["product-a", "product-b"] } } });
  });

  test("asks once more when the answer is invalid and reports both attempts", async () => {
    const adapter = harness({ kind: "malformed" }, { kind: "choice", choice: "A", confidence: 0.9 });
    expect(await adapter.choose(await input())).toMatchObject({ success: true, data: { choice: { kind: "product", productId: "product-a" }, call: { attempts: 2 } } });
    expect(adapter.requests()).toBe(2);
  });

  test("returns INVALID_MATCHER_RESPONSE when the provider output stays invalid after the retry", async () => {
    for (const reply of [{ kind: "malformed" }, { kind: "choice", choice: "Z", confidence: 0.9 }, { kind: "choice", choice: "between", confidence: 0.9, couldBe: { A: 0.9 } }] as const) {
      expect(await harness(reply).choose(await input())).toMatchObject({ success: false, error: { code: "INVALID_MATCHER_RESPONSE", call: { attempts: 2 } } });
    }
  });

  test("returns INVALID_MATCHER_RESPONSE without retrying when the provider rejects the request", async () => {
    const adapter = harness({ kind: "status", status: 400 });
    expect(await adapter.choose(await input())).toMatchObject({ success: false, error: { code: "INVALID_MATCHER_RESPONSE" } });
    expect(adapter.requests()).toBe(1);
  });

  test("returns PRODUCT_MATCHER_UNAVAILABLE on timeout, 429, 5xx and network errors", async () => {
    for (const reply of [{ kind: "timeout" }, { kind: "status", status: 429 }, { kind: "status", status: 500 }, { kind: "status", status: 503 }, { kind: "network" }] as const) {
      expect(await harness(reply).choose(await input())).toMatchObject({ success: false, error: { code: "PRODUCT_MATCHER_UNAVAILABLE" } });
    }
  });
}
