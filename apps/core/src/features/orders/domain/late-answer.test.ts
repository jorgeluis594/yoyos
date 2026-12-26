import { describe, expect, test } from "vitest";
import { lateAnswerOf, type LateAnswerOrderItem } from "@core/src/features/orders/domain/late-answer";
import { isLiveResolution, type LiveResolution, type PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import { pendingOf, productId } from "@core/src/features/orders/domain/chat-reading-fixtures";
import type { ResolvedChatAction } from "@core/src/features/orders/domain/chat-order";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const orderId = id(1) as OrderId;
const premium = id(20) as ProductId;
const variant = (n: number, color: string, size: string) => ({ variantId: id(100 + n) as VariantId, productName: "Polo premium", variantAttributes: { Color: color, Talla: size }, sku: null,
  unitPrice: { amount: 49, currency: "PEN" as const } });
const negroM = variant(1, "Negro", "M");
const azulL = variant(2, "Azul", "L");
const negroL = variant(3, "Negro", "L");
const product: ProductForReading = { productId: premium, name: "Polo premium", hidden: false, sellable: true, tags: [],
  attributes: [{ name: "Color", values: ["Negro", "Azul"] }, { name: "Talla", values: ["M", "L"] }], variants: [negroM, azulL, negroL] };
const products = new Map([[premium, product]]);

const added = (over: Readonly<{ n?: number; createdAt?: Date; repeatedAt?: Date | null }> = {}): LiveResolution => ({ id: id(500 + (over.n ?? 0)) as PendingResolutionId, orderId,
  createdAt: over.createdAt ?? new Date("2026-12-20T10:00:00Z"), undoneAt: null, kind: "added", repeatedAt: over.repeatedAt ?? null,
  item: { productId: premium, variantId: negroM.variantId, productName: "Polo premium", variantAttributes: negroM.variantAttributes, quantity: 1 as PositiveInteger } });
const declined: LiveResolution = { id: id(600) as PendingResolutionId, orderId, createdAt: new Date("2026-12-20T10:00:00Z"), undoneAt: null, kind: "declined", productIds: [premium] };
const inOrder: readonly LateAnswerOrderItem[] = [{ productId: premium, variantId: negroM.variantId, variantAttributes: negroM.variantAttributes }];
const addOf = (productIdOf: ProductId): ResolvedChatAction => ({ kind: "add", item: negroM, quantity: 1 as PositiveInteger, mentionedPrice: null,
  identification: { method: "text", productId: productIdOf, confidence: null } });
const nothing: readonly ResolvedChatAction[] = [{ kind: "report", outcome: { kind: "no_intent" } }];
const answer = (text: string, resolutions: readonly LiveResolution[] = [added()], over: Readonly<{ alive?: ReturnType<typeof pendingOf>[]; items?: readonly LateAnswerOrderItem[]; decided?: readonly ResolvedChatAction[] }> = {}) =>
  lateAnswerOf(text, resolutions, products, over.alive ?? [], over.items ?? inOrder, over.decided ?? nothing);

describe("lateAnswerOf", () => {
  test("a size of a product the seller added or declined changes nothing and notifies", () => {
    expect(answer("L")).toEqual({ kind: "value_only", resolutionId: added().id, satisfied: false });
    expect(answer("talla l", [declined], { items: [] })).toEqual({ kind: "value_only", resolutionId: declined.id, satisfied: false });
    expect(answer("azul L")).toMatchObject({ kind: "value_only", satisfied: false });
  });

  test("a size the order already has of that product gives no notice", () => {
    expect(answer("negro")).toMatchObject({ kind: "value_only", satisfied: true });
    expect(answer("M")).toMatchObject({ kind: "value_only", satisfied: true });
    expect(answer("Negro, m.")).toMatchObject({ kind: "value_only", satisfied: true });
  });

  test("a size goes to another pending that is still alive", () => {
    expect(answer("L", [added()], { alive: [pendingOf("polera")] })).toEqual({ kind: "none" });
  });

  test("the first text that repeats the added product adds nothing and the second follows today's rules", () => {
    expect(answer("polo premium negro M")).toEqual({ kind: "repeat", resolutionId: added().id });
    expect(answer("polo premium negro M", [added({ repeatedAt: new Date() })])).toEqual({ kind: "none" });
    // Part of the name is enough when today's rules would only touch that product.
    expect(answer("polo negro M", [added()], { decided: [addOf(premium)] })).toMatchObject({ kind: "repeat" });
    expect(answer("polo negro M", [added()], { decided: [addOf(premium), addOf(productId("polo"))] })).toEqual({ kind: "none" });
    expect(answer("polo negro M", [added()], { decided: nothing })).toEqual({ kind: "none" });
    const waiting = { ...pendingOf("polera"), subject: { kind: "variant" as const, productId: premium } };
    expect(answer("polo premium negro M", [added()], { alive: [waiting] })).toEqual({ kind: "none" });
  });

  test("asking again for the added product follows today's rules once the order no longer has that variant", () => {
    expect(answer("polo premium negro M", [added()], { items: [] })).toEqual({ kind: "none" });
    const otherSize = { productId: premium, variantId: negroL.variantId, variantAttributes: negroL.variantAttributes };
    expect(answer("polo premium negro M", [added()], { items: [otherSize] })).toEqual({ kind: "none" });
  });

  test("otro, quiero, a quantity or a different value follow today's rules", () => {
    for (const text of ["otro", "quiero M", "2 negro", "polo premium azul L", "la M porfa", ""]) expect(answer(text, [added()], { decided: [addOf(premium)] })).toEqual({ kind: "none" });
  });

  test("a late answer stops counting when the order closes or the choice is undone", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const week = 7 * 86_400_000;
    expect(isLiveResolution(added(), orderId, now, week)).toBe(true);
    expect(isLiveResolution(added(), id(2) as OrderId, now, week)).toBe(false);
    expect(isLiveResolution(added(), null, now, week)).toBe(false);
    expect(isLiveResolution({ ...added(), undoneAt: now }, orderId, now, week)).toBe(false);
    expect(isLiveResolution({ ...declined, orderId: null }, null, now, week)).toBe(true);
    expect(isLiveResolution({ ...declined, orderId: null }, null, new Date("2026-12-27T10:00:00Z"), week)).toBe(false);
  });

  test("the newest choice wins and a satisfied one wins first", () => {
    const newer: LiveResolution = { ...declined, createdAt: new Date("2026-12-21T10:00:00Z") };
    expect(answer("L", [added(), newer], { items: [] })).toMatchObject({ resolutionId: newer.id });
    expect(answer("M", [added(), newer], { items: inOrder })).toMatchObject({ satisfied: true });
  });

  test("a new product after a choice follows today's rules", () => {
    expect(answer("una gorra", [added()], { decided: [addOf(id(21) as ProductId)] })).toEqual({ kind: "none" });
  });
});
