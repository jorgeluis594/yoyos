import { useCallback, useEffect, useState } from "react";
import type { DiscountLimitResponse } from "@shared/contracts/order-discounts";
import { orders } from "@mobile/features/orders/composition";
import { useCan } from "@mobile/features/users/ui-composition";

/**
 * The cap of who is selling: undefined for a person without one, and while it has not been read (offline included), where the screens
 * offer the discount and core decides on save. `refresh` reads it again, because an administrator can change it meanwhile.
 */
export function useDiscountLimit() {
  const unlimited = useCan("discounts.unlimited");
  const [limit, setLimit] = useState<DiscountLimitResponse>();
  const refresh = useCallback(() => {
    if (unlimited) return;
    void orders.discountLimit().then((result) => { if (result.success) setLimit(result.data); });
  }, [unlimited]);
  useEffect(refresh, [refresh]);
  return { limit: unlimited ? undefined : limit, refresh };
}
