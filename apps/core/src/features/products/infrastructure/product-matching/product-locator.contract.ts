import sharp from "sharp";
import { expect, test } from "vitest";
import type { LocateProduct } from "@core/src/features/products/application/identify-products-in-image";
import type { ImageBytes } from "@core/src/features/products/domain/image-identification";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";

/** What the provider's HTTP boundary answers; each adapter test translates it to its provider's wire format. */
export type LocatorReply =
  | Readonly<{ kind: "answer"; answer: Readonly<{ kind: string; box: Readonly<Record<string, number>> | null; tagIds: readonly string[];
    seen?: string; askedValues?: readonly Readonly<{ attribute: string; value: string; inPhoto: "yes" | "no" | "unknown" }>[]; otherMatter?: boolean }> }>
  | Readonly<{ kind: "malformed" }>
  | Readonly<{ kind: "status"; status: number }>
  | Readonly<{ kind: "timeout" }>
  | Readonly<{ kind: "network" }>;

/** The harness answers each request with the next reply of the list, and the last one for every request after. */
export type LocatorHarness = (...replies: readonly [LocatorReply, ...LocatorReply[]]) => Readonly<{ locate: LocateProduct; requests: () => number; lastText: () => string }>;

const png = async (): Promise<ImageBytes> =>
  ({ bytes: new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#f00" } }).png().toBuffer()), contentType: "image/png" });

export const red = { id: "v-red" as TaxonomyId, kind: "value" as const, label: "Rojo", attribute: "Color" };
export const dresses = { id: "c-dresses" as TaxonomyId, kind: "category" as const, label: "Vestidos", attribute: null };
const box = { x: 0.1, y: 0.2, width: 0.5, height: 0.6 };

async function input(caption: string | null = "quiero el rojo") {
  return { image: await png(), caption, vocabulary: [dresses, red], recentMessages: [{ from: "seller" as const, text: "Hola,\nhay stock" }] };
}

/** Every LocateProduct adapter runs this suite against its controlled HTTP boundary. */
export function productLocatorContract(harness: LocatorHarness) {
  test("returns the box and the vocabulary tags of a located product, dropping tags outside the vocabulary", async () => {
    const adapter = harness({ kind: "answer", answer: { kind: "located", box, tagIds: ["v-red", "made-up", "c-dresses"] } });
    expect(await adapter.locate(await input())).toEqual({ success: true, data: { location: { kind: "located", box, tags: ["v-red", "c-dresses"] },
      notes: { seen: "", askedValues: [], otherMatter: false }, call: expect.objectContaining({ step: "locate", attempts: 1 }) } });
  });

  test("sends the caption and the vocabulary beside the image", async () => {
    const adapter = harness({ kind: "answer", answer: { kind: "several", box: null, tagIds: [] } });
    await adapter.locate(await input("quiero el rojo"));
    expect(adapter.lastText()).toContain("Caption: quiero el rojo");
    expect(adapter.lastText()).toContain("v-red | Color: Rojo");
    await adapter.locate(await input(null));
    expect(adapter.lastText()).toContain("No caption.");
  });

  test("sends the recent chat as flat lines and returns what is seen and the asked values", async () => {
    const askedValues = [{ attribute: "color", value: "blanco", inPhoto: "no" as const }];
    const adapter = harness({ kind: "answer", answer: { kind: "located", box, tagIds: [], seen: "Polo negro", askedValues } });
    expect(await adapter.locate(await input("lo quiero en blanco"))).toMatchObject({ success: true, data: { notes: { seen: "Polo negro", askedValues, otherMatter: false } } });
    expect(adapter.lastText()).toContain("seller: Hola, hay stock");
  });

  test("the locator keeps values of any option and says when the photo cannot tell", async () => {
    const askedValues = [{ attribute: "color", value: "blanco", inPhoto: "no" as const }, { attribute: "talla", value: "M", inPhoto: "unknown" as const },
      { attribute: "sabor", value: "vainilla", inPhoto: "yes" as const }, { attribute: "capacidad", value: "1L", inPhoto: "unknown" as const }];
    const adapter = harness({ kind: "answer", answer: { kind: "located", box, tagIds: [], askedValues } });
    expect(await adapter.locate(await input("blanco M, vainilla 1L"))).toMatchObject({ success: true, data: { notes: { askedValues } } });
  });

  test("returns several, nothing standing out and not a product without a box", async () => {
    for (const kind of ["several", "nothing_stands_out", "not_product"] as const) {
      expect(await harness({ kind: "answer", answer: { kind, box: null, tagIds: [] } }).locate(await input())).toMatchObject({ success: true, data: { location: { kind } } });
    }
  });

  test("asks once more when the answer is invalid and reports both attempts", async () => {
    const adapter = harness({ kind: "malformed" }, { kind: "answer", answer: { kind: "located", box, tagIds: [] } });
    expect(await adapter.locate(await input())).toMatchObject({ success: true, data: { location: { kind: "located" }, call: { attempts: 2 } } });
    expect(adapter.requests()).toBe(2);
  });

  test("returns INVALID_LOCATOR_RESPONSE when the answer stays invalid after the retry", async () => {
    const invalid = [{ kind: "malformed" }, { kind: "answer", answer: { kind: "located", box: null, tagIds: [] } },
      { kind: "answer", answer: { kind: "located", box: { x: 0.9, y: 0, width: 0.5, height: 0.5 }, tagIds: [] } }, { kind: "answer", answer: { kind: "maybe", box: null, tagIds: [] } }] as const;
    for (const reply of invalid) expect(await harness(reply).locate(await input())).toMatchObject({ success: false, error: { code: "INVALID_LOCATOR_RESPONSE", call: { attempts: 2 } } });
  });

  test("returns INVALID_LOCATOR_RESPONSE without retrying when the provider rejects the request", async () => {
    const adapter = harness({ kind: "status", status: 400 });
    expect(await adapter.locate(await input())).toMatchObject({ success: false, error: { code: "INVALID_LOCATOR_RESPONSE" } });
    expect(adapter.requests()).toBe(1);
  });

  test("returns PRODUCT_LOCATOR_UNAVAILABLE on timeout, 429, 5xx and network errors", async () => {
    for (const reply of [{ kind: "timeout" }, { kind: "status", status: 429 }, { kind: "status", status: 500 }, { kind: "network" }] as const) {
      expect(await harness(reply).locate(await input())).toMatchObject({ success: false, error: { code: "PRODUCT_LOCATOR_UNAVAILABLE" } });
    }
  });
}
