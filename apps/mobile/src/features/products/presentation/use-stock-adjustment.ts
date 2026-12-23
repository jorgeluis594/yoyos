import { useCallback, useEffect, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { useTranslation } from "react-i18next";
import { stockAdjustmentLimits } from "@shared/contracts/stock";
import { adjustmentRowIssue, parseAdjustmentQuantity, resultingStock, type AdjustmentQuantityIssue } from "@shared/stock-adjustment";
import { useToast } from "@mobile/components/ui/toast";
import { stock } from "@mobile/features/products/composition";
import type { AdjustmentOutcome, RejectedLine, StockAdjustmentRequest } from "../application/stock-operations";
import { variantLabel, type VariantChoice } from "../domain/stock-movement";

export type RowMark = "short" | "gone" | "total";
export type AdjustmentRow = Readonly<{
  variantId: string; productId: string; productName: string; optionValues: readonly string[]; stock: number; status: string; hidden: boolean;
  /** What the seller typed, with an ASCII minus; empty until they type. */
  quantity: string;
  /** Why core refused this row on the last attempt. Typing in the row clears it. */
  mark: RowMark | null;
}>;
export type AdjustmentPhase = "editing" | "saving" | "in_doubt";

const quantityOf = (row: AdjustmentRow): number => { const parsed = parseAdjustmentQuantity(row.quantity); return parsed.success ? parsed.data : 0; };

/** The form's state and its client half of idempotency: one id per form, the same body on every retry of a locked form, the latest attempt wins. */
export function useStockAdjustment({ onFinished }: { onFinished: () => void }) {
  const { t } = useTranslation();
  const showToast = useToast();
  const [adjustmentId] = useState(() => Crypto.randomUUID());
  const [rows, setRows] = useState<readonly AdjustmentRow[]>([]);
  const [note, setNoteText] = useState("");
  const [phase, setPhase] = useState<AdjustmentPhase>("editing");
  const [notSent, setNotSent] = useState(false);
  const [checked, setChecked] = useState(false);
  const attempt = useRef(0);
  const sent = useRef<StockAdjustmentRequest | null>(null);
  const unmounted = useRef(false);
  const rowsRef = useRef(rows);
  useEffect(() => { rowsRef.current = rows; }, [rows]);
  useEffect(() => { unmounted.current = false; return () => { unmounted.current = true; }; }, []);

  const locked = phase !== "editing";
  const atLimit = rows.length >= stockAdjustmentLimits.lines;
  const edit = (variantId: string, change: (row: AdjustmentRow) => AdjustmentRow) =>
    setRows((current) => current.map((row) => row.variantId === variantId ? change(row) : row));

  const add = useCallback((choice: VariantChoice) => setRows((current) => current.length >= stockAdjustmentLimits.lines || current.some((row) => row.variantId === choice.variantId) ? current
    : [...current, { variantId: choice.variantId, productId: choice.productId, productName: choice.productName, optionValues: choice.optionValues, stock: choice.stock, status: choice.status, hidden: choice.hidden, quantity: "", mark: null }]), []);
  const remove = (variantId: string) => { if (!locked) setRows((current) => current.filter((row) => row.variantId !== variantId)); };
  const setQuantity = (variantId: string, quantity: string) => { if (!locked) edit(variantId, (row) => ({ ...row, quantity, mark: null })); };
  const setNote = (text: string) => { if (!locked) setNoteText(text); };

  const issueOf = (row: AdjustmentRow): AdjustmentQuantityIssue | null => adjustmentRowIssue(row.quantity, row.stock);
  const blocked = () => rowsRef.current.some((row) => issueOf(row) !== null);

  const reject = (outcome: Extract<AdjustmentOutcome, { status: "rejected" }>) => {
    const marked = new Map<string, RejectedLine>(outcome.lines.map((line) => [line.variantId, line]));
    const mark: RowMark = outcome.reason === "variant_not_found" ? "gone" : outcome.reason === "invalid_total" ? "total" : "short";
    setRows((current) => current.map((row) => {
      const line = marked.get(row.variantId);
      return line ? { ...row, mark, stock: line.available ?? row.stock } : row;
    }));
    const first = rowsRef.current.find((row) => marked.has(row.variantId));
    const quantity = first ? Math.abs(Number(first.quantity)) : 0;
    const count = outcome.lines.length;
    showToast({ tone: "error", message: outcome.reason === "insufficient_stock" && count === 1 && first
      ? t("stockRejectedShortOne", { name: variantLabel(first), available: outcome.lines[0]?.available ?? first.stock, quantity })
      : outcome.reason === "insufficient_stock" && count > 1 ? t("stockRejectedShortMany", { count })
      : outcome.reason === "variant_not_found" && count > 0 ? t(count === 1 ? "stockRejectedGoneOne" : "stockRejectedGoneMany", { count })
      : outcome.reason === "invalid_total" ? t("stockRejectedTotal")
      : t("stockRejectedInvalid") });
  };

  const submit = async () => {
    if (phase === "saving") return;
    const retrying = phase === "in_doubt" && sent.current !== null;
    let request = sent.current;
    if (!retrying) {
      setChecked(true);
      if (rowsRef.current.length === 0 || blocked()) { showToast({ tone: "error", message: t("stockRejectedInvalid") }); return; }
      request = { id: adjustmentId, lines: rowsRef.current.map((row) => ({ variantId: row.variantId, quantity: quantityOf(row) })), note: note.trim() === "" ? null : note };
      sent.current = request;
    }
    if (request === null) return;
    const mine = ++attempt.current;
    setPhase("saving");
    const outcome = await stock.recordStockAdjustment(request);
    // A late answer of an earlier attempt, or one that arrives after the seller left, changes nothing.
    if (mine !== attempt.current || unmounted.current) return;
    if (outcome.status === "saved") { showToast({ tone: "success", message: t("stockSaved", { count: outcome.variants }) }); onFinished(); return; }
    if (outcome.status === "already_saved") { showToast({ tone: "info", message: t("stockAlreadySaved") }); onFinished(); return; }
    if (outcome.status === "in_doubt") { setPhase("in_doubt"); showToast({ tone: "error", message: t("stockInDoubtToast") }); return; }
    // No toast for a refusal: it would replace the role notice. A refused retry says nothing about the first attempt.
    if (outcome.status === "refused" && retrying) { setPhase("in_doubt"); return; }
    // A retry that never left the phone settles nothing: the first attempt may still have been saved, so the form stays locked on the same body.
    if (outcome.status === "not_sent" && retrying) { setPhase("in_doubt"); showToast({ tone: "error", message: t("stockNotSent") }); return; }
    sent.current = null;
    setPhase("editing");
    if (outcome.status === "not_sent") { setNotSent(true); showToast({ tone: "error", message: t("stockNotSent") }); return; }
    setNotSent(false);
    if (outcome.status === "rejected") reject(outcome);
  };

  return {
    rows, note, phase, locked, atLimit, notSent, checked, adjustmentId, dirty: rows.length > 0,
    add, remove, setQuantity, setNote, submit, issueOf,
    resultOf: (row: AdjustmentRow): number | null => { const parsed = parseAdjustmentQuantity(row.quantity); return parsed.success ? resultingStock(row.stock, parsed.data) : null; },
  };
}
