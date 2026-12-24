import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Check, ChevronRight } from "lucide-react";
import { Badge } from "@core/app/components/ui/badge";
import type { FirstStepsLinks } from "./dashboard-data";
import { linkCardClass } from "./link-card";

/** What to do first in a business without orders. A sale is never done here: the first order replaces the block. */
export function FirstSteps({ hasProducts, catalogPublished, links }: Readonly<{ hasProducts: boolean; catalogPublished: boolean; links: FirstStepsLinks }>) {
  const { t } = useTranslation();
  const steps = [
    { key: "product", text: t("dashboard.firstSteps.product"), to: links.newProduct, done: hasProducts },
    { key: "catalog", text: t("dashboard.firstSteps.catalog"), to: links.publishCatalog, done: catalogPublished },
    { key: "sale", text: t("dashboard.firstSteps.sale"), to: links.newSale, done: false },
  ];
  return (
    <section aria-labelledby="dashboard-first-steps" className="flex flex-col gap-3">
      <h2 id="dashboard-first-steps" className="text-lg font-semibold">{t("dashboard.firstSteps.title")}</h2>
      <ul className="flex flex-col gap-3">
        {steps.map((step) => (
          <li key={step.key}>
            <Link to={step.to} className={linkCardClass}>
              <span className="min-w-0 flex-1 font-medium">{step.text}</span>{" "}
              {step.done && <Badge variant="success"><Check aria-hidden="true" />{t("dashboard.firstSteps.done")}</Badge>}
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
