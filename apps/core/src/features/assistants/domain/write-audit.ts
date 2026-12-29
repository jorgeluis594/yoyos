import type { UserId } from "@shared/identity";
import type { AgentName, AssistantConnectionId, OAuthClientId, ReturnTarget } from "@core/src/features/assistants/domain/assistant-connection";

export type WriteOperation = "create_product" | "edit_product" | "edit_variant";
export const writeOperations: readonly [WriteOperation, ...WriteOperation[]] = ["create_product", "edit_product", "edit_variant"];

export type AuditValue = string | number | boolean | null | readonly string[];
export type AuditField = "name" | "description" | "sale_price" | "purchase_price" | "sku" | "stock" | "active" | "categories" | "hidden"
  | "general_photos" | "variant_count";
export const auditFields: readonly [AuditField, ...AuditField[]] = [
  "name", "description", "sale_price", "purchase_price", "sku", "stock", "active", "categories", "hidden", "general_photos", "variant_count",
];
/** The warehouse a stock count is of, with the name it had then; only on a stock change of a store that uses warehouses. */
export type AuditWarehouse = Readonly<{ id: string; name: string }>;
export type AuditChange = Readonly<{ field: AuditField; before: AuditValue; after: AuditValue; warehouse?: AuditWarehouse }>;

export type WriteAuditEntry = Readonly<{
  id: string;
  operation: WriteOperation;
  connection: Readonly<{ id: AssistantConnectionId; oauthClientId: OAuthClientId; agentName: AgentName | null; returnTarget: ReturnTarget; authorizedByUserId: UserId }>;
  productId: string;
  variant: Readonly<{ id: string; label: string; sku: string | null }> | null;
  changes: readonly AuditChange[];
  photoSources: readonly Readonly<{ imageId: string; link: string }>[];
  at: Date;
}>;

/** A price as the audit records it: the currency code and the decimal amount, `"<currency> 59.90"`. Integer arithmetic, no floating point. */
export function formatAuditPrice(currency: string, cents: number): string {
  const whole = Math.trunc(cents / 100);
  const fraction = String(Math.abs(cents % 100)).padStart(2, "0");
  return `${currency} ${whole}.${fraction}`;
}
