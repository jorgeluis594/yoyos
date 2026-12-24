import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFetcher } from "react-router";
import { Printer } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { FieldError } from "@core/app/components/ui/field";
import type { ProductDetailResponse } from "@shared/contracts/products";
import type { EditorRow } from "@shared/product-variants";
import { DeactivateDialog, DeleteDialog } from "@core/src/features/products/presentation/variant-detail-dialogs";
import { deleteBlock, variantLabel, type VariantIntent, type VariantOutcome } from "@core/src/features/products/presentation/variant-detail-model";
import { VariantLabel, type LabelHandle } from "@core/src/features/products/presentation/variant-label";
import { heldUnits, useWarehouseStock } from "@core/src/features/products/presentation/warehouse-stock";
import { heldText } from "@core/src/features/products/presentation/warehouse-held";

type Product = ProductDetailResponse["product"];
type Body = Readonly<{ intent: "status"; status: "active" | "inactive" } | { intent: "delete" }>;

/** The page reads the same fetcher to learn that a variant was deleted, because the reload that follows remounts the form. */
export const variantFetcherKey = "variant-actions";

export type VariantActionsConfig = Readonly<{
  /** The product as the page loaded it: names, combinations and QR codes. */
  product: Product;
  /** Where a variant's status change and deletion go. */
  action: (variantId: string) => string;
  /** The form has edits that are not saved: **Eliminar variante** is not offered. */
  pendingEdits: boolean;
  onAnswered: (answered: Product, variantId: string, intent: VariantIntent) => void;
  onReload: () => void;
}>;

const sameTiers = (a: EditorRow["volumePrices"], b: EditorRow["volumePrices"]) => JSON.stringify(a) === JSON.stringify(b);
/** The row holds values that differ from the saved ones, so a printed label would not show them. */
const hasPendingValues = (row: EditorRow) => row.original !== null && (row.sku !== row.original.sku || row.salePrice !== row.original.salePrice
  || row.purchasePrice !== row.original.purchasePrice || row.stock !== row.original.stock || !sameTiers(row.volumePrices, row.original.volumePrices));

/** The actions of one saved variant in the panel: print its label, deactivate or activate it, delete it. Status and deletion are saved at once, with today's confirmations. */
export function VariantActions({ config, row, disabled }: Readonly<{ config: VariantActionsConfig; row: EditorRow; disabled: boolean }>) {
  const { t, i18n } = useTranslation();
  const stockByWarehouse = useWarehouseStock();
  const { product } = config;
  const fetcher = useFetcher<VariantOutcome>({ key: variantFetcherKey });
  const [confirming, setConfirming] = useState<"deactivate" | "delete" | null>(null);
  const [sent, setSent] = useState<Body>();
  // The keyed fetcher outlives each panel: what it already holds when this one opens is an old answer, neither shown nor adopted.
  const [dismissed] = useState<VariantOutcome | undefined>(() => fetcher.data);
  const handled = useRef<VariantOutcome | undefined>(fetcher.data);
  const label = useRef<LabelHandle>(null);
  const [noFit, setNoFit] = useState(false);
  const variant = product.variants.find((candidate) => candidate.id === row.id);
  const outcome = fetcher.data && typeof fetcher.data === "object" && "intent" in fetcher.data ? fetcher.data : undefined;
  const busy = fetcher.state !== "idle";
  const shown = outcome && outcome !== dismissed ? outcome : undefined;
  const errors = shown && "failed" in shown ? shown.errors : {};
  const saved = shown && "saved" in shown ? shown.saved : undefined;

  useEffect(() => {
    if (!outcome || handled.current === outcome || !row.id) return;
    handled.current = outcome;
    if ("saved" in outcome && outcome.product) config.onAnswered(outcome.product, row.id, outcome.intent);
  }, [outcome]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!variant || !row.id) return null;
  const original = row.original ?? row;
  // Units in any warehouse keep it from being deleted, also those the fields are not showing.
  const held = heldUnits(stockByWarehouse?.data, row.id);
  const units = Math.max(original.stock, held.reduce((total, warehouse) => total + warehouse.quantity, 0));
  const shownVariant = { ...variant, stock: units, status: row.status };
  const block = deleteBlock(product, { ...variant, stock: units, hasOrders: row.hasOrders });
  const inactive = row.status !== "active";
  const pendingIntent = busy ? sent?.intent : undefined;
  const lock = busy || disabled;
  const notice = errors.inDoubt ?? errors.form;
  function submit(body: Body) {
    setSent(body);
    void fetcher.submit(body as never, { method: "post", encType: "application/json", action: config.action(row.id as string) });
  }
  function print() {
    if (label.current && !label.current.fits()) return setNoFit(true);
    setNoFit(false);
    window.print();
  }
  const blockText = block && (block.reason === "orders" ? t(inactive ? "variantDetail.blockedOrders" : "variantDetail.blockedOrdersDeactivate")
    : block.reason === "stock" ? held.length > 0 ? heldText(t, i18n.language, { kind: "named", warehouses: [...held] }, !inactive) : t(inactive ? "variantDetail.blockedStock" : "variantDetail.blockedStockDeactivate", { count: block.stock })
    : t("variantDetail.blockedLast"));

  return <div className="grid gap-3 border-t border-border pt-4">
    {saved && <Alert variant="success"><AlertDescription>{saved}</AlertDescription></Alert>}
    {notice && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{notice}
      {(errors.gone || errors.inDoubt) && <Button type="button" variant="outline" size="sm" onClick={config.onReload}>{t("variantDetail.reload")}</Button>}</AlertDescription></Alert>}
    <div className="grid gap-1">
      <div><Button type="button" variant="outline" size="sm" onClick={print}><Printer aria-hidden="true" data-icon="inline-start" />{t("productEditor.panel.print")}</Button></div>
      {hasPendingValues(row) && <p className="text-sm text-muted-foreground">{t("productEditor.panel.printSaved")}</p>}
      {noFit && <FieldError role="alert">{t("variantDetail.labelNoFit")}</FieldError>}
    </div>
    <div className="flex flex-wrap items-center gap-3">
      {inactive
        ? <Button type="button" variant="outline" size="sm" disabled={lock} onClick={() => submit({ intent: "status", status: "active" })}>{pendingIntent === "status" ? t("variantDetail.activating") : t("variantDetail.activate")}</Button>
        : <Button type="button" variant="outline" size="sm" disabled={lock} onClick={() => setConfirming("deactivate")}>{pendingIntent === "status" ? t("variantDetail.deactivating") : t("variantDetail.deactivate")}</Button>}
      {block ? <p className="text-sm text-muted-foreground">{blockText}</p>
        : config.pendingEdits ? <p className="text-sm text-muted-foreground">{t("variantDetail.deleteBlockedByEdits")}</p>
        : <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={lock} onClick={() => setConfirming("delete")}>{pendingIntent === "delete" ? t("variantDetail.deleting") : t("variantDetail.delete")}</Button>}
    </div>
    <VariantLabel ref={label} productName={product.name} combination={variantLabel(product, variant)} sku={original.sku} qrCode={variant.qrCode} />
    {confirming === "deactivate" && <DeactivateDialog product={product} variant={shownVariant} pending={busy} onClose={() => setConfirming(null)} onConfirm={() => { setConfirming(null); submit({ intent: "status", status: "inactive" }); }} />}
    {confirming === "delete" && <DeleteDialog product={product} variant={shownVariant} pending={busy} onClose={() => setConfirming(null)} onConfirm={() => { setConfirming(null); submit({ intent: "delete" }); }} />}
  </div>;
}

