import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { orders } from "@core/src/features/orders";
import { catalogStorefront } from "@core/src/features/catalog";
import type { SalesFigures, SalesSummary } from "@core/src/features/orders/application/summarize-sales";
import type { ProjectableFigures, ProjectableSalesSummary } from "@core/src/features/assistants/domain/sales-projection";
import type { ToolModule } from "@core/src/features/assistants/presentation/tool-module";
import { createSalesSummaryTool, type SalesSummaryRead, type SalesSummaryToolDependencies } from "@core/src/features/assistants/presentation/tools/sales-summary-tool";
import { methodLabel } from "@core/src/composition/sales-summary-labels";
import { salesRead } from "@core/src/composition/assistant-sales-capabilities";
import { namedBranch } from "@core/src/composition/assistant-branch-filter";
import { readStorePlaces, type ReadStorePlaces } from "@core/src/composition/assistant-places";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";

const figuresOf = (figures: SalesFigures): ProjectableFigures => ({
  ...figures, receivedBy: figures.receivedBy.map((received) => ({ label: methodLabel(received), amount: received.amount })),
});
const summaryOf = (summary: SalesSummary): ProjectableSalesSummary => ({ ...summary, current: summary.current.map(figuresOf), previous: summary.previous.map(figuresOf) });

/** What the summary needs; `salesSummaryDependencies` binds the composed operations, tests bind fakes. */
export type SalesSummaryPorts = Readonly<{
  salesRead: typeof salesRead;
  readPlaces: ReadStorePlaces;
  describeStore: (companyId: AssistantAccess["companyId"]) => ReturnType<typeof catalogStorefront.describe>;
  summarizeSales: typeof orders.summarizeSales;
  clock: () => Date;
}>;

/** The store currency and the figures of both windows in one sales snapshot; each read is a step so a timeout is told apart (period or catalog). */
export function createSalesSummaryDependencies(ports: SalesSummaryPorts): SalesSummaryToolDependencies {
  return {
    clock: ports.clock,
    async summarize(request, access) {
      // Resolved before the snapshot opens, so its statements are not the snapshot's and an unknown name reads no sale.
      const branch = await namedBranch(request.branch, access, "resumen_de_ventas", ports.readPlaces);
      if (!branch.success) return branch;
      return ports.salesRead("summary", access, request.periodDays, async (step): Promise<Result<SalesSummaryRead, Readonly<{ code: string; message: string }>>> => {
        const storefront = await step("storefront", "catalog", () => ports.describeStore(access.companyId));
        if (!storefront.success) return storefront;
        const figures = await step("figures", "period", () => ports.summarizeSales(
          { current: request.current, previous: request.previous, ...branch.data === null ? {} : { branchId: branch.data.id } }, { companyId: access.companyId, userId: access.userId }));
        if (!figures.success) return figures;
        return ok({ summary: summaryOf(figures.data), storeCurrency: storefront.data.currency, ...branch.data === null ? {} : { branch: branch.data.name } });
      });
    },
  };
}

export const salesSummaryDependencies: SalesSummaryToolDependencies = createSalesSummaryDependencies({
  salesRead,
  readPlaces: readStorePlaces,
  describeStore: (companyId) => catalogStorefront.describe(companyId),
  summarizeSales: (input, access) => orders.summarizeSales(input, access),
  clock: () => new Date(),
});

/** The sales summary tool; the sales module (`assistant-tools.ts`) offers it with the product tools of the other sales task. */
export const salesSummaryTools: ToolModule["tools"] = [createSalesSummaryTool(salesSummaryDependencies)];
