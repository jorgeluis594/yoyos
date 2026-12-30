import { useCallback, useEffect, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { AccessibilityInfo } from "react-native";
import * as Haptics from "expo-haptics";
import { useTranslation } from "react-i18next";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import { createScanQueue } from "@shared/scan-queue";
import { err } from "@shared/functional";
import type { SaleVariant } from "@shared/in-store-sale";
import type { ScannedCode } from "@mobile/features/in-store-sales/application/look-up-scanned-code";
import { useInStoreSale, type InStoreSale, type ReadOutcome } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { lookUpCode } from "@mobile/features/in-store-sales/scan-composition";

/** What the last read left to show: the line of the product it added, or why it added nothing. */
export type LastRead = Readonly<{ kind: "product"; variantId: string }> | Readonly<{ kind: "nothing"; reason: string }> | null;

type Context = () => Readonly<{ sale: InStoreSale; t: TFunction }>;

const nameOf = (variant: SaleVariant) => [variant.productName, ...Object.values(variant.variantAttributes)].join(" · ");

/** Outlives the camera: what is still being looked up when it closes is applied to the sale all the same. */
function createReader(context: Context, cameraOpen: () => boolean, show: (read: LastRead) => void, ask: (variant: SaleVariant) => void) {
  const waiting: Readonly<{ scanned: ScannedCode; held: boolean; branchId: string | null; sameSale: () => boolean }>[] = [];
  const queue = createScanQueue(async () => {
    const { scanned, held, branchId, sameSale } = waiting.shift()!;
    // A code that stayed in view is not looked up again: the sale knows what its read added.
    if (held) return { found: null, sameSale };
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
    const refused = (outcome: Exclude<ReadOutcome, "added">, variant: SaleVariant) => {
      if (outcome === "sold_out") return nothing(translate("inStoreScan.soldOut", { name: nameOf(variant) }));
      if (outcome === "max_lines") return nothing(translate("inStoreSale.limits.lines", { name: variant.productName, max: maxOrderLines }));
      if (outcome === "max_quantity") return nothing(translate("inStoreSale.limits.quantity", { name: variant.productName, max: maxOrderLineQuantity }));
      current.endRead();
    };
    /** A product the camera already added to this sale: the person says how many there are. */
    const again = (variant: SaleVariant) => {
      // One whose line was removed comes back only if it can still enter the sale.
      const outcome = current.lineOf(variant.variantId) ? null : current.keptOut(variant);
      if (outcome) return refused(outcome, variant);
      if (!cameraOpen()) return nothing(translate("inStoreScan.review", { name: nameOf(variant) }));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      ask(variant);
      AccessibilityInfo.announceForAccessibility(`${translate("inStoreScan.howMany")} ${nameOf(variant)}`);
      current.endRead();
    };
    if (!found) {
      // A read that added nothing asks nothing when its code stays.
      const variant = current.scans.of(code);
      return variant ? again(variant) : current.endRead();
    }
    if (!found.success) {
      if (found.error.code === "BRANCH_NOT_ALLOWED") current.saleBranch.refuse();
      return nothing(translate("inStoreScan.failed", { code }));
    }
    const match = found.data;
    if (!match) return nothing(translate("inStoreScan.unknown", { code }));
    if (match.status === "deactivated") return nothing(translate("inStoreScan.deactivated", { name: match.name }));
    const { variant } = match;
    // The same product by its SKU or by its label's QR.
    if (current.scans.has(variant.variantId)) {
      current.scans.keep(code, variant);
      return again(variant);
    }
    const outcome = current.addRead(variant);
    if (outcome !== "added") return refused(outcome, variant);
    current.scans.keep(code, variant);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    show({ kind: "product", variantId: variant.variantId });
    if (cameraOpen()) AccessibilityInfo.announceForAccessibility(nameOf(variant));
    current.endRead();
  }, () => {});
  return (scanned: ScannedCode, held: boolean) => {
    const { sale } = context();
    waiting.push({ scanned, held, branchId: sale.branchId, sameSale: sale.beginRead() });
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
  /** The products whose quantity is being asked, one at a time. */
  const [questions, setQuestions] = useState<readonly SaleVariant[]>([]);
  const latest = useRef({ sale, t });
  useEffect(() => { latest.current = { sale, t }; });
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const reader = useRef<((scanned: ScannedCode, held: boolean) => void) | null>(null);
  const read = useCallback((scanned: ScannedCode, held: boolean) => {
    reader.current ??= createReader(() => latest.current, () => open.current, setLast, (variant) =>
      setQuestions((before) => before.some((item) => item.variantId === variant.variantId) ? before : [...before, variant]));
    reader.current(scanned, held);
  }, []);

  const question = questions[0] ?? null;
  /** By product, so a second tap before the screen draws again does not drop the next question unseen. */
  const dismiss = (variantId: string) => setQuestions((before) => before.filter((item) => item.variantId !== variantId));
  const answer = (quantity: number) => {
    if (!question) return;
    sale.setQuantity(question, quantity);
    setLast({ kind: "product", variantId: question.variantId });
    dismiss(question.variantId);
  };

  return { read, last, question, answer, dismiss };
}
