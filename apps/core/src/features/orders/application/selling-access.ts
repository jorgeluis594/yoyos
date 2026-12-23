import type { Permission } from "@core/src/features/users";
import type { SellingAccess } from "@core/src/features/orders/application/create-order";
import type { CompanyId, UserId } from "@core/src/features/orders/domain/order";

type SellingPerson = Readonly<{ company: Readonly<{ id: string }>; user: Readonly<{ id: string; name: string }>; permissions: readonly Permission[] }>;

/**
 * Who sells, as every order use case takes it, and the one place that decides whether their discounts have a cap. Every entry point
 * that can give or keep a discount builds its access here.
 */
export const sellingAccessOf = ({ company, user, permissions }: SellingPerson): SellingAccess => ({ companyId: company.id as CompanyId,
  userId: user.id as UserId, userName: user.name, discountAuthority: permissions.includes("discounts.unlimited") ? "unlimited" : "capped" });
