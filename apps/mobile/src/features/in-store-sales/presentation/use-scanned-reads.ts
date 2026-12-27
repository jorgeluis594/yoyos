import { useCallback, useEffect, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { AccessibilityInfo } from "react-native";
import * as Haptics from "expo-haptics";
import { useTranslation } from "react-i18next";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import { createScanQueue } from "@shared/scan-queue";
import { err } from "@shared/functional";
import type { ScannedCode } from "@mobile/features/in-store-sales/application/look-up-scanned-code";
import { useInStoreSale, type InStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { lookUpCode } from "@mobile/features/in-store-sales/scan-composition";

/** What the last read left to show: the line of the product it added, or why it added nothing. */
export type LastRead = Readonly<{ kind: "product"; variantId: string }> | Readonly<{ kind: "nothing"; reason: string }> | null;

type Context = () => Readonly<{ sale: InStoreSale; t: TFunction }>;

/** Outlives the camera: what is still being looked up when it closes is applied to the sale all the same. */
function createReader(context: Context, cameraOpen: () => boolean, show: (read: LastRead) => void) {
  const waiting: Readonly<{ scanned: ScannedCode; branchId: string | null; sameSale: () => boolean }>[] = [];
  const queue = createScanQueue(async () => {
    const { scanned, branchId, sameSale } = waiting.shift()!;
    // A lookup that throws is one that failed: the read still ends.
    const found = await lookUpCode(scanned, branchId).catch(() => err({ code: "UNAVAILABLE" as const, message: "The code could not be looked up" }));
    return { found, sameSale };
  }, (code, { found, sameSale }) => {
    // The sale it was read for is gone.
    if (!sameSale()) return;
    const { sale: current, t: translate } = context();
    const nothing = (reason: string) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      if (!cameraOpen()) { current.endRead(reason); return; }
      show({ kind: "nothing", reason });
      AccessibilityInfo.announceForAccessibility(reason);
      current.endRead();
    };
    if (!found.success) {
      if (found.error.code === "BRANCH_NOT_ALLOWED") current.saleBranch.refuse();
      return nothing(translate("inStoreScan.failed", { code }));
    }
    const match = found.data;
    if (!match) return nothing(translate("inStoreScan.unknown", { code }));
    if (match.status === "deactivated") return nothing(translate("inStoreScan.deactivated", { name: match.name }));
    const { variant } = match;
    const name = [variant.productName, ...Object.values(variant.variantAttributes)].join(" · ");
    const outcome = current.addRead(variant);
    if (outcome === "sold_out") return nothing(translate("inStoreScan.soldOut", { name }));
    if (outcome === "max_lines") return nothing(translate("inStoreSale.limits.lines", { name: variant.productName, max: maxOrderLines }));
    if (outcome === "max_quantity") return nothing(translate("inStoreSale.limits.quantity", { name: variant.productName, max: maxOrderLineQuantity }));
    if (outcome === "added") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      show({ kind: "product", variantId: variant.variantId });
      if (cameraOpen()) AccessibilityInfo.announceForAccessibility(name);
    }
    current.endRead();
  }, () => {});
  return (scanned: ScannedCode) => {
    const { sale } = context();
    waiting.push({ scanned, branchId: sale.branchId, sameSale: sale.beginRead() });
    queue(scanned.code);
  };
}

/**
 * Takes each code the camera confirms to the sale. Codes are looked up one at a time and applied in order,
 * also after the camera is closed: then a read that added nothing is said by the sale.
 */
export function useScannedReads() {
  const { t } = useTranslation();
  const sale = useInStoreSale();
  const [last, setLast] = useState<LastRead>(null);
  const latest = useRef({ sale, t });
  useEffect(() => { latest.current = { sale, t }; });
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const reader = useRef<((scanned: ScannedCode) => void) | null>(null);
  const read = useCallback((scanned: ScannedCode) => {
    reader.current ??= createReader(() => latest.current, () => open.current, setLast);
    reader.current(scanned);
  }, []);

  return { read, last };
}
