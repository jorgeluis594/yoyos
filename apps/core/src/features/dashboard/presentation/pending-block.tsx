import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { Badge } from "@core/app/components/ui/badge";
import type { Pending } from "@core/src/features/dashboard/domain/dashboard";
import type { PendingLinks } from "./dashboard-data";
import { linkCardClass } from "./link-card";

export function PendingBlock({ pending, links }: Readonly<{ pending: Pending; links: PendingLinks }>) {
  const { t } = useTranslation();
  const counters = [
    { key: "payments", count: pending.paymentsToReview, text: t("dashboard.pending.payments", { count: pending.paymentsToReview }), to: links.paymentsToReview },
    { key: "dispatch", count: pending.toDispatch, text: t("dashboard.pending.dispatch", { count: pending.toDispatch }), to: links.toDispatch,
      late: pending.overdue > 0 ? t("dashboard.pending.late", { count: pending.overdue }) : null },
    { key: "soldOut", count: pending.soldOut, text: t("dashboard.pending.soldOut", { count: pending.soldOut }), to: links.soldOut },
    { key: "low", count: pending.lowStock, text: t("dashboard.pending.low", { count: pending.lowStock }), to: links.lowStock },
  ].filter((counter) => counter.count > 0);
  return (
    <section aria-labelledby="dashboard-pending" className="flex flex-col gap-3">
      <h2 id="dashboard-pending" className="text-lg font-semibold">{t("dashboard.pending.title")}</h2>
      {counters.length === 0 ? <p className="text-sm text-muted-foreground">{t("dashboard.pending.nothing")}</p> : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {counters.map((counter) => (
            <li key={counter.key}>
              <Link to={counter.to} className={`${linkCardClass} h-full`}>
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <span className="font-medium">{counter.text}</span>{" "}
                  {counter.late && <Badge variant="destructive">{counter.late}</Badge>}
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
