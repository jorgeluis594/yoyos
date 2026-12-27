import { useTranslation } from "react-i18next";
import { useLeaveGuard, type LeaveGuard } from "@mobile/components/leave-guard";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";

/**
 * What leaving the sale would lose: an unconfirmed charge, on any screen of it, or else what `discard` asks about.
 * `fromCharge`: the screen is over the sale, so once it leaves the sale has to leave too.
 */
export function useSaleGuard({ discard, fromCharge = false }: Readonly<{ discard?: LeaveGuard | null; fromCharge?: boolean }>): void {
  const { t } = useTranslation();
  const { checkout } = useInStoreSale();
  const doubt: LeaveGuard = {
    title: t("inStoreSale.leave.doubtTitle"), description: t("inStoreSale.leave.doubtDescription"),
    confirmLabel: t("inStoreSale.leave.doubtLeave"), cancelLabel: t("inStoreSale.leave.doubtStay"),
    onLeave: async () => { checkout.abandon(fromCharge); return "leave"; },
  };
  useLeaveGuard(checkout.exited ? null : checkout.doubt ? doubt : discard ?? null);
}
