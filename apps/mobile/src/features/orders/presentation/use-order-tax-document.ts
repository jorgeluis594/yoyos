import { useCallback, useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { useFocusEffect } from "expo-router";
import type { OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import { orderTaxDocuments } from "@mobile/features/orders/tax-document-composition";

/** While the document is being issued it is read again every 5 s, for at most 1 minute (initial values, adjustable). */
const preparingPauseMs = 5000;
const preparingReads = 12;

type Read = Readonly<{ orderId: string; found: OrderTaxDocumentJson }>;

/**
 * What Yoyos did by itself about the order's document. Asked only when `enabled`, again when `revision` changes and on focus.
 * A read that fails shows nothing new and never hides the order.
 */
export function useOrderTaxDocument(orderId: string, enabled: boolean, revision: string) {
  const [read, setRead] = useState<Read | null>(null);
  const [handedOver, setHandedOver] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const generation = useRef(0);

  const reload = useCallback(async () => {
    if (!enabled) return;
    const current = ++generation.current;
    const result = await orderTaxDocuments.read(orderId);
    if (current === generation.current && result.success) setRead({ orderId, found: result.data });
  }, [orderId, enabled]);
  useEffect(() => { void reload(); }, [reload, revision]);
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  const found = enabled && read?.orderId === orderId ? read.found : null;
  const preparing = found?.preparing === true;
  useEffect(() => {
    if (!preparing) return;
    let reads = 0;
    const timer = setInterval(() => { void reload(); if (++reads >= preparingReads) clearInterval(timer); }, preparingPauseMs);
    return () => clearInterval(timer);
  }, [preparing, reload]);

  /** Opens the buyer's chat with the message written; a phone that cannot open it records nothing. */
  const send = useCallback(async (sendUrl: string) => {
    setSendFailed(false);
    try { await Linking.openURL(sendUrl); } catch { setSendFailed(true); return; }
    setHandedOver(true);
    // If it cannot be recorded the line comes back, which is the truth.
    const marked = await orderTaxDocuments.markHandedOver(orderId);
    if (!marked.success) setHandedOver(false);
    else await reload();
  }, [orderId, reload]);

  return { found, handedOver, sendFailed, send };
}
export type OrderTaxDocumentState = ReturnType<typeof useOrderTaxDocument>;
