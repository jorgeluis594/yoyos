import { useTranslation } from "react-i18next";
import { useRevalidator } from "react-router";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import type { DashboardData } from "./dashboard-data";
import { FirstSteps } from "./first-steps";
import { PendingBlock } from "./pending-block";
import { TodayBlock } from "./today-block";

/** A failed read replaces the blocks with one message: never zeros or first steps. */
function Unavailable() {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  return (
    <Alert variant="destructive" className="flex flex-col items-start gap-3 p-4">
      <AlertDescription>{t("dashboard.unavailable")}</AlertDescription>
      <Button type="button" variant="outline" className="max-md:min-h-touch" disabled={revalidator.state === "loading"} onClick={() => void revalidator.revalidate()}>{t("dashboard.retry")}</Button>
    </Alert>
  );
}

export function DashboardView({ dashboard }: Readonly<{ dashboard: DashboardData }>) {
  if (dashboard.kind === "unavailable") return <Unavailable />;
  if (dashboard.kind === "first_steps") return <FirstSteps hasProducts={dashboard.hasProducts} catalogPublished={dashboard.catalogPublished} links={dashboard.links} />;
  return (
    <div className="flex flex-col gap-8">
      <PendingBlock pending={dashboard.pending} links={dashboard.links} />
      <TodayBlock today={dashboard.today} receivableLink={dashboard.links.receivable} />
    </div>
  );
}
