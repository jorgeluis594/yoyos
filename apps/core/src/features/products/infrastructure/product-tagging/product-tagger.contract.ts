import sharp from "sharp";
import { expect, test } from "vitest";
import type { ChooseAttributeValues, ChooseTaxonomyNode } from "@core/src/features/products/application/tag-product";
import type { ImageBytes } from "@core/src/features/products/domain/image-identification";
import { smallTaxonomy, taxonomyIds as ids } from "@core/src/features/products/infrastructure/product-tagging/taxonomy-fixtures";

/** What the provider's HTTP boundary answers; each adapter test translates it to its provider's wire format. `answers` maps question names to the chosen value. */
export type ProviderReply =
  | Readonly<{ kind: "answers"; answers: Readonly<Record<string, string>> }>
  | Readonly<{ kind: "malformed" }>
  | Readonly<{ kind: "status"; status: number }>
  | Readonly<{ kind: "timeout" }>
  | Readonly<{ kind: "network" }>;

/** `replies` are consumed one per request; the last one repeats. */
export type TaggerHarness = (replies: readonly ProviderReply[]) => Readonly<{ chooseTaxonomyNode: ChooseTaxonomyNode; chooseAttributeValues: ChooseAttributeValues; requests: () => number; sentImages: () => readonly number[] }>;

const png = async (color: string): Promise<ImageBytes> =>
  ({ bytes: new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).png().toBuffer()), contentType: "image/png" });
const subject = async () => ({ name: "Modelo 015", photos: [await png("#f00"), await png("#00f")] });
const options = [{ id: ids.dresses, label: "Vestidos" }, { id: ids.sweaters, label: "Suéteres" }];
const category = { id: ids.dresses, label: "Prendas de vestir › Vestidos" };
const attributes = [smallTaxonomy.attributes.get(ids.color)!, smallTaxonomy.attributes.get(ids.length)!];
const signal = new AbortController().signal;
const answers = (record: Record<string, string>): ProviderReply => ({ kind: "answers", answers: record });

/** Every tagger adapter runs this suite against its controlled HTTP boundary. */
export function productTaggerContract(harness: TaggerHarness) {
  test("sends the name and every photo once per level", async () => {
    const adapter = harness([answers({ category: ids.dresses })]);
    await adapter.chooseTaxonomyNode(await subject(), options, signal);
    expect(adapter.sentImages()).toEqual([2]);
  });

  test("returns the offered category the provider chose, with the call's summary", async () => {
    const result = await harness([answers({ category: ids.sweaters })]).chooseTaxonomyNode(await subject(), options, signal);
    expect(result).toMatchObject({ success: true, data: { choice: ids.sweaters, call: { step: "tag_level", attempts: 1 } } });
  });

  test("returns other when the provider answers other", async () => {
    expect(await harness([answers({ category: "other" })]).chooseTaxonomyNode(await subject(), options, signal)).toMatchObject({ success: true, data: { choice: "other" } });
  });

  test("asks once more when the answer is not an offered category and accepts the second one", async () => {
    const adapter = harness([answers({ category: "aa-9" }), answers({ category: ids.dresses })]);
    expect(await adapter.chooseTaxonomyNode(await subject(), options, signal)).toMatchObject({ success: true, data: { choice: ids.dresses, call: { attempts: 2 } } });
    expect(adapter.requests()).toBe(2);
  });

  test("returns INVALID_TAGGER_RESPONSE after two invalid answers", async () => {
    for (const reply of [{ kind: "malformed" }, answers({ category: "aa-9" }), answers({})] as const) {
      const adapter = harness([reply]);
      expect(await adapter.chooseTaxonomyNode(await subject(), options, signal)).toMatchObject({ success: false, error: { code: "INVALID_TAGGER_RESPONSE", call: { attempts: 2 } } });
      expect(adapter.requests()).toBe(2);
    }
  });

  test("returns INVALID_TAGGER_RESPONSE without asking again on a 400", async () => {
    const adapter = harness([{ kind: "status", status: 400 }]);
    expect(await adapter.chooseTaxonomyNode(await subject(), options, signal)).toMatchObject({ success: false, error: { code: "INVALID_TAGGER_RESPONSE" } });
    expect(adapter.requests()).toBe(1);
  });

  test("returns TAGGER_UNAVAILABLE when the job's signal is aborted, so the queue retries it", async () => {
    const aborted = new AbortController();
    aborted.abort();
    for (const reply of [{ kind: "timeout" }, answers({ category: ids.dresses })] as const) {
      expect(await harness([reply]).chooseTaxonomyNode(await subject(), options, aborted.signal)).toMatchObject({ success: false, error: { code: "TAGGER_UNAVAILABLE" } });
    }
    const midway = new AbortController();
    const pending = harness([{ kind: "timeout" }]).chooseTaxonomyNode(await subject(), options, midway.signal);
    midway.abort();
    expect(await pending).toMatchObject({ success: false, error: { code: "TAGGER_UNAVAILABLE" } });
  });

  test("returns TAGGER_UNAVAILABLE on timeout, 429, 5xx and network errors", async () => {
    for (const reply of [{ kind: "timeout" }, { kind: "status", status: 429 }, { kind: "status", status: 500 }, { kind: "status", status: 503 }, { kind: "network" }] as const) {
      expect(await harness([reply]).chooseTaxonomyNode(await subject(), options, signal)).toMatchObject({ success: false, error: { code: "TAGGER_UNAVAILABLE" } });
    }
  });

  test("returns one offered value per attribute and leaves out the attributes answered none", async () => {
    const result = await harness([answers({ [ids.color]: ids.red, [ids.length]: "none" })]).chooseAttributeValues(await subject(), category, attributes, signal);
    expect(result).toMatchObject({ success: true, data: { values: [{ attributeId: ids.color, valueIds: [ids.red] }], call: { step: "tag_values" } } });
  });

  test("rejects a value that does not belong to its attribute or a missing attribute answer", async () => {
    for (const reply of [answers({ [ids.color]: "v3", [ids.length]: "none" }), answers({ [ids.color]: ids.red })]) {
      expect(await harness([reply]).chooseAttributeValues(await subject(), category, attributes, signal)).toMatchObject({ success: false, error: { code: "INVALID_TAGGER_RESPONSE" } });
    }
  });
}
