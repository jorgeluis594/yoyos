import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { BadgePercent, Truck, type LucideIcon } from "lucide-react";
import type { Currency } from "@shared/money";
import { Button } from "@core/app/components/ui/button";
import { Card } from "@core/app/components/ui/card";
import { ReducedPrice } from "@core/app/components/ui/reduced-price";
import { formatAmount } from "@core/src/features/discounts/presentation/discount-format";
import { discountPath } from "@core/src/features/discounts/presentation/discount-paths";

/** The two kinds of discount with an example each, for a business that has none yet. */
export function DiscountEmptyState({ listPath, currency }: Readonly<{ listPath: string; currency: Currency }>) {
  const { t, i18n } = useTranslation();
  const amount = (value: number) => formatAmount({ amount: value, currency }, i18n.language);
  const [before, after] = [amount(50), amount(40)];

  return <div className="grid gap-4 md:grid-cols-2">
    <KindCard icon={BadgePercent} title={t("discounts.newPromotion")} description={t("discounts.emptyState.promotion")}
      to={discountPath("promotion", listPath, "new")} action={t("discounts.form.createPromotion")}>
      <span>{t("discounts.emptyState.exampleProduct")}</span>
      <ReducedPrice className="font-semibold" regular={before} price={after} spokenText={t("discounts.form.spokenPrice", { before, after })} />
    </KindCard>
    <KindCard icon={Truck} title={t("discounts.newFreeDelivery")} description={t("discounts.emptyState.freeDelivery")}
      to={discountPath("free_delivery", listPath, "new")} action={t("discounts.form.createFreeDelivery")}>
      <span>{t("discounts.emptyState.examplePurchase", { amount: amount(150) })}</span>
      <span className="font-semibold">{t("discounts.newFreeDelivery")}</span>
    </KindCard>
  </div>;
}

function KindCard({ icon: Icon, title, description, to, action, children }: Readonly<{
  icon: LucideIcon; title: string; description: string; to: string; action: string; children: ReactNode;
}>) {
  const { t } = useTranslation();
  const location = useLocation();
  return <Card className="flex flex-col items-start gap-4 p-4 sm:p-5">
    <div className="flex flex-1 flex-col gap-1">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />{title}</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
    <div className="w-full rounded-[var(--radius-control)] bg-background p-3 text-sm">
      <p className="text-xs text-muted-foreground">{t("discounts.emptyState.example")}</p>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">{children}</div>
    </div>
    <Button asChild><Link to={to} state={{ from: location.pathname + location.search }}>{action}</Link></Button>
  </Card>;
}
