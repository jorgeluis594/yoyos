import type { Dashboard } from "@core/src/features/dashboard/domain/dashboard";

export type PendingLinks = Readonly<{ paymentsToReview: string; toDispatch: string; soldOut: string; lowStock: string; receivable: string }>;
export type FirstStepsLinks = Readonly<{ newProduct: string; publishCatalog: string; newSale: string }>;
/** What Inicio receives of the business: the figures with the addresses of their lists, or that they could not be read. */
export type DashboardData =
  | Readonly<{ kind: "unavailable" }>
  | (Extract<Dashboard, { kind: "first_steps" }> & Readonly<{ links: FirstStepsLinks }>)
  | (Extract<Dashboard, { kind: "summary" }> & Readonly<{ links: PendingLinks }>);
