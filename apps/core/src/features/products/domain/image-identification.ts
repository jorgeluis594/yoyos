import { z } from "zod";
import type { Money } from "@shared/money";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

export type ImageBytes = Readonly<{ bytes: Uint8Array; contentType: string }>;
export type EmbeddingModel = string & { readonly __brand: "EmbeddingModel" };
export type EmbeddingVector = readonly number[] & { readonly __brand: "EmbeddingVector" };
export type ImageEmbedding = Readonly<{ imageId: ImageId; model: EmbeddingModel; vector: EmbeddingVector }>;

export function parseEmbeddingModel(value: string): EmbeddingModel | null {
  return value.length > 0 && value.length <= 100 ? value as EmbeddingModel : null;
}

export function parseEmbeddingVector(values: readonly number[], dimensions: number): EmbeddingVector | null {
  return values.length === dimensions && values.every(Number.isFinite) ? values as EmbeddingVector : null;
}

export type VariantQrCode = string & { readonly __brand: "VariantQrCode" };

export type ScanSelection =
  | Readonly<{ kind: "codes"; codes: readonly [VariantQrCode, ...VariantQrCode[]] }>
  | Readonly<{ kind: "skip"; reason: "no_qr_code" | "unrecognized_qr_code" }>;

const productCodeSchema = z.uuid(); // QR de pago de billeteras o URLs no son productos

export function selectProductCode(decoded: readonly string[]): ScanSelection {
  if (!decoded.length) return { kind: "skip", reason: "no_qr_code" };
  const codes = [...new Set(decoded.filter((value) => productCodeSchema.safeParse(value).success))];
  const [first, ...rest] = codes as VariantQrCode[];
  return first ? { kind: "codes", codes: [first, ...rest] } : { kind: "skip", reason: "unrecognized_qr_code" };
}

export type CatalogItem = Readonly<{ variantId: VariantId; productName: string; variantAttributes: Readonly<Record<string, string>>; sku: string | null; unitPrice: Money }>;
export type MatchConfidence = number & { readonly __brand: "MatchConfidence" };
/** The product's closest photo to the customer image and its position among the product's photos. */
export type VisualCandidate = Readonly<{ productId: ProductId; imageId: ImageId; position: number; distance: number }>;
/** What the chooser's model call used, for the trace and the cost; absent when the provider reports none. */
export type ChooserUsage = Readonly<{ inputTokens: number; outputTokens: number }>;
export function parseMatchConfidence(value: number): MatchConfidence | null {
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value as MatchConfidence : null;
}
