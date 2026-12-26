import { useCallback, useEffect, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { useTranslation } from "react-i18next";
import { stockAdjustmentLimits } from "@shared/contracts/stock";
import { adjustmentRowIssue, parseAdjustmentQuantity, resultingStock, type AdjustmentQuantityIssue } from "@shared/stock-adjustment";
import { useToast } from "@mobile/components/ui/toast";
import { stock } from "@mobile/features/products/composition";
import type { AdjustmentOutcome, RejectedLine, StockAdjustmentRequest } from "../application/stock-operations";
import { variantLabel, type VariantChoice } from "../domain/stock-movement";
import type { useStockPlaces } from "./use-stock-places";
import { unitsIn } from "./use-warehouse-stock";

export type RowMark = "short" | "gone" | "total";
export type AdjustmentRow = Readonly<{
  variantId: string; productId: string; productName: string; optionValues: readonly string[]; stock: number; status: string; hidden: boolean;
  /** What the seller typed, with an ASCII minus; empty until they type. */
  quantity: string;
  /** Why core refused this row on the last attempt. Typing in the row clears it. */
  mark: RowMark | null;
}>;
export type AdjustmentPhase = "editing" | "saving" | "in_doubt";
/** Reading the rows' stock again after the warehouse changed. */
export type StockReading = "idle" | "busy" | "failed";

const quantityOf = (row: AdjustmentRow): number => { const parsed = parseAdjustmentQuantity(row.quantity); return parsed.success ? parsed.data : 0; };

/** The form's state and its client half of idempotency: one id per form, the same body on every retry of a locked form, the latest attempt wins. */
export function useStockAdjustment({ onFinished, places, initialWarehouseId }: {
  onFinished: () => void; places: ReturnType<typeof useStockPlaces>; initialWarehouseId?: string | undefined;
}) {
  const { t } = useTranslation();
  const showToast = useToast();
  const [adjustmentId] = useState(() => Crypto.randomUUID());
  const [rows, setRows] = useState<readonly AdjustmentRow[]>([]);
  /** Variants waiting for a warehouse: their stock is of none yet. */
  const [pending, setPending] = useState<readonly VariantChoice[]>([]);
  /** `undefined` until a choice is made: then the filtered warehouse or the only one comes chosen. */
  const [selection, setSelection] = useState<string | null | undefined>(undefined);
  const [lost, setLost] = useState<readonly string[]>([]);
  const [reading, setReading] = useState<StockReading>("idle");
  const readCount = useRef(0);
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
  const warehouses = places.warehouses.filter((warehouse) => !lost.includes(warehouse.id));
  const preferred = selection !== undefined ? selection
    : warehouses.find((warehouse) => warehouse.id === initialWarehouseId)?.id ?? (warehouses.length === 1 ? warehouses[0]!.id : null);
  const warehouseId = warehouses.find((warehouse) => warehouse.id === preferred)?.id ?? null;
  const warehouseName = warehouses.find((warehouse) => warehouse.id === warehouseId)?.name ?? null;
  const unchosen = places.enabled && warehouseId === null;
  /** Whether variants can be added: the places are known and there is a warehouse to read their stock from. */
  const canAdd = places.status === "ready" && !places.noWarehouse && !unchosen && reading === "idle";
  const edit = (variantId: string, change: (row: AdjustmentRow) => AdjustmentRow) =>
    setRows((current) => current.map((row) => row.variantId === variantId ? change(row) : row));

  const append = (current: readonly AdjustmentRow[], choice: VariantChoice): readonly AdjustmentRow[] =>
    current.length >= stockAdjustmentLimits.lines || current.some((row) => row.variantId === choice.variantId) ? current
      : [...current, { variantId: choice.variantId, productId: choice.productId, productName: choice.productName, optionValues: choice.optionValues, stock: choice.stock, status: choice.status, hidden: choice.hidden, quantity: "", mark: null }];
  const add = useCallback((choice: VariantChoice) => {
    if (unchosen) { setPending((current) => [...current, choice]); return; }
    // The rows now hold this warehouse's stock: it stays chosen whatever changes in the places.
    if (warehouseId !== null) setSelection(warehouseId);
    setRows((current) => append(current, choice));
  }, [unchosen, warehouseId]);
  /** The rows stay; their current stock is read again from the warehouse chosen. */
  const chooseWarehouse = async (next: string) => {
    if (locked) return;
    const sequence = ++readCount.current;
    const kept = [...rowsRef.current.map((row) => row.productId), ...pending.map((choice) => choice.productId)];
    setSelection(next);
    setRows((current) => current.map((row) => ({ ...row, mark: null })));
    if (kept.length === 0) { setReading("idle"); return; }
    setReading("busy");
    const answers = await Promise.all([...new Set(kept)].map((productId) => stock.readProductStock(productId)));
    if (sequence !== readCount.current || unmounted.current) return;
    if (answers.some((answer) => !answer.success)) { setReading("failed"); return; }
    const data = answers.flatMap((answer) => answer.success ? [answer.data] : []);
    const stockOf = (productId: string, variantId: string) => {
      const found = data.find((entry) => entry.variants.some((variant) => variant.variantId === variantId));
      return found ? unitsIn(found, variantId, next) ?? 0 : 0;
    };
    setRows((current) => pending.reduce(append, current).map((row) => ({ ...row, stock: stockOf(row.productId, row.variantId) })));
    setPending([]);
    setReading("idle");
  };
  const loseWarehouse = () => {
    if (warehouseId !== null) setLost((current) => [...current, warehouseId]);
    setSelection(null);
    void places.refresh();
  };
  const remove = (variantId: string) => { if (!locked) setRows((current) => current.filter((row) => row.variantId !== variantId)); };
  const setQuantity = (variantId: string, quantity: string) => { if (!locked) edit(variantId, (row) => ({ ...row, quantity, mark: null })); };
  const setNote = (text: string) => { if (!locked) setNoteText(text); };

  const issueOf = (row: AdjustmentRow): AdjustmentQuantityIssue | null => adjustmentRowIssue(row.quantity, row.stock);
  const blocked = () => rowsRef.current.some((row) => issueOf(row) !== null);

  const reject = (outcome: Extract<AdjustmentOutcome, { status: "rejected" }>) => {
    if (outcome.reason === "warehouse_lost") { loseWarehouse(); showToast({ tone: "error", message: t("stockWarehouseLost") }); return; }
    if (outcome.reason === "warehouse_required") { void places.refresh(); showToast({ tone: "error", message: t("stockWarehouseChoose") }); return; }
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
      ? t(warehouseName ? "stockWarehouseShortOne" : "stockRejectedShortOne", { warehouse: warehouseName, name: variantLabel(first), available: outcome.lines[0]?.available ?? first.stock, quantity })
      : outcome.reason === "insufficient_stock" && count > 1 ? t("stockRejectedShortMany", { count })
      : outcome.reason === "variant_not_found" && count > 0 ? t(count === 1 ? "stockRejectedGoneOne" : "stockRejectedGoneMany", { count })
      : outcome.reason === "invalid_total" ? t("stockRejectedTotal")
      : t("stockRejectedInvalid") });
  };

  const submit = async () => {
    if (phase === "saving" || (phase === "editing" && reading !== "idle")) return;
    const retrying = phase === "in_doubt" && sent.current !== null;
    let request = sent.current;
    if (!retrying) {
      setChecked(true);
      if (unchosen) { showToast({ tone: "error", message: t("stockWarehouseChoose") }); return; }
      if (rowsRef.current.length === 0 || blocked()) { showToast({ tone: "error", message: t("stockRejectedInvalid") }); return; }
      request = { id: adjustmentId, lines: rowsRef.current.map((row) => ({ variantId: row.variantId, quantity: quantityOf(row) })), note: note.trim() === "" ? null : note, ...(warehouseId === null ? {} : { warehouseId }) };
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
    // Core checks the warehouse before it looks for the id: this answer says nothing about the first attempt either.
    if (outcome.status === "rejected" && retrying && (outcome.reason === "warehouse_lost" || outcome.reason === "warehouse_required")) {
      setPhase("in_doubt");
      showToast({ tone: "error", message: t(outcome.reason === "warehouse_lost" ? "stockWarehouseLost" : "stockWarehouseChoose") });
      return;
    }
    // A retry that never left the phone settles nothing: the first attempt may still have been saved, so the form stays locked on the same body.
    if (outcome.status === "not_sent" && retrying) { setPhase("in_doubt"); showToast({ tone: "error", message: t("stockNotSent") }); return; }
    sent.current = null;
    setPhase("editing");
    if (outcome.status === "not_sent") { setNotSent(true); showToast({ tone: "error", message: t("stockNotSent") }); return; }
    setNotSent(false);
    if (outcome.status === "rejected") reject(outcome);
  };

  return {
    rows, note, phase, locked, atLimit, notSent, checked, adjustmentId, dirty: rows.length > 0 || pending.length > 0,
    add, remove, setQuantity, setNote, submit, issueOf,
    warehouses, warehouseId, warehouseName, unchosen, canAdd, reading, chooseWarehouse,
    resultOf: (row: AdjustmentRow): number | null => { const parsed = parseAdjustmentQuantity(row.quantity); return parsed.success ? resultingStock(row.stock, parsed.data) : null; },
  };
}
