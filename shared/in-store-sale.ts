/**
 * The plain types of the in-store sale that core, the web and the app share. They import nothing from `shared/contracts`:
 * each contract checks itself against them, so one that stops fitting fails to compile in the contract.
 */
import type { Money } from "@shared/money";

export type SaleVariant = Readonly<{
  variantId: string; productId: string; productName: string; variantAttributes: Readonly<Record<string, string>>; sku: string | null;
  unitPrice: Money;
  /** Capped at 99: 99 means «99 or more». */
  available: number;
  volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: Money }>[];
  /** The variant's own photo, or the product's first one. */
  imageUrl: string | null;
}>;
/** A product of the catalog with its options in saved order and every variant that can be sold. */
export type SaleProduct = Readonly<{ productId: string; name: string; imageUrl: string | null; options: readonly Readonly<{ name: string; values: readonly string[] }>[]; variants: readonly SaleVariant[] }>;
export type CodeMatch = Readonly<{ status: "sellable"; variant: SaleVariant }> | Readonly<{ status: "deactivated"; name: string }> | null;
export type ChargedSale = Readonly<{ orderId: string; number: number; total: Money }>;
export type VoucherOptions = "unavailable" | "sales_note_only" | "all";
/** What the seller chose to issue, with what was typed for the buyer. */
export type SaleVoucher =
  | Readonly<{ kind: "none" }> | Readonly<{ kind: "sales_note" }>
  | Readonly<{ kind: "consumer"; buyer: Readonly<{ documentType: string; documentNumber: string; name: string }> }>
  | Readonly<{ kind: "business"; buyer: Readonly<{ taxId: string; legalName: string; address: string }> }>;
export type VoucherIssue = Readonly<{ field: "documentType" | "documentNumber" | "name" | "taxId" | "legalName" | "address"; rule: "required" | "format" | "incomplete" | "buyer_required" }>;
export type ChargeRefusal =
  | Readonly<{ code: "TOTAL_CHANGED"; total: Money; lines: readonly Readonly<{ variantId: string; quantity: number; unitPrice: Money; subtotal: Money }>[] }>
  | Readonly<{ code: "INSUFFICIENT_STOCK"; lines: readonly Readonly<{ variantId: string; available: number }>[] }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; variantId: string }> | Readonly<{ code: "PAYMENT_METHOD_NOT_FOUND"; paymentMethodId: string }>
  | Readonly<{ code: "INVALID_BUYER"; issues: readonly VoucherIssue[] }>
  | Readonly<{ code: "PROFILE_INCOMPLETE" | "TOKEN_REFUSED" | "INVOICING_UNAVAILABLE" | "INVALID_SALE" | "PAYMENTS_DO_NOT_MATCH" | "REGISTER_CLOSED" | "SELLER_NOT_ACTIVE"
      | "BRANCH_NOT_ALLOWED" | "SELLER_NOT_IN_BRANCH" | "ORDER_ALREADY_EXISTS" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" }>;
