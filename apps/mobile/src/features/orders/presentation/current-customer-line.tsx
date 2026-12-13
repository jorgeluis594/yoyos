import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { ThemedText } from "@mobile/components/themed-text";
import { orders } from "@mobile/features/orders/composition";
import { formatPhone } from "@mobile/features/customers/domain/customer";

type Props = Readonly<{ orderId: string; buyer: OrderAggregateResponse["buyer"] }>;

/** «Datos actuales del cliente»: shown, as information, when the customer's name or phone differ from this order's copy. An order without buyer never asks. */
export function CurrentCustomerLine({ orderId, buyer }: Props) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<{ name: string | null; phone: string | null } | null>(null);
  const hasBuyer = buyer !== null;
  useEffect(() => {
    if (!hasBuyer) return;
    let live = true;
    void orders.loadOrderCustomer(orderId).then(result => { if (live) setCurrent(result.success ? result.data.customer : null); });
    return () => { live = false; };
  }, [orderId, hasBuyer, buyer?.name, buyer?.phone]);
  if (!buyer || !current?.name) return null;
  if (current.name === buyer.name && current.phone === buyer.phone) return null;
  return <ThemedText type="small" themeColor="textSecondary" selectable>
    {t("customerSheet.currentData", { name: current.name, phone: current.phone ? formatPhone(current.phone) : t("customerSheet.noPhone") })}</ThemedText>;
}
