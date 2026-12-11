import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useFetcher } from "react-router";
import { Printer } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { QrCode } from "@core/app/components/qr-code";
import type { ProductDetailResponse } from "@shared/contracts/products";
import type { EditorRow, EditorTier } from "@shared/product-variants";
import { DeactivateDialog, DeleteDialog } from "@core/src/features/products/presentation/variant-detail-dialogs";
import { deleteBlock, variantLabel, type VariantErrors, type VariantIntent, type VariantOutcome } from "@core/src/features/products/presentation/variant-detail-model";
import { VariantLabel, type LabelHandle } from "@core/src/features/products/presentation/variant-label";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";
import { salePriceOf, tierConflict, tiersAtOrAbove } from "@core/src/features/products/presentation/product-editor-model";
import { salePriceBelowTierText, VolumePricesLink } from "@core/src/features/products/presentation/volume-prices-panel";
import { VolumePricesView } from "@core/src/features/products/presentation/row-dialog";

type Product = ProductDetailResponse["product"];
type Body = Readonly<Record<string, unknown>> & Readonly<{ intent: VariantIntent }>;
type Confirming = "deactivate" | "delete" | "discard" | null;

export type VariantModalProps = Readonly<{
  /** The product as the page loaded it: names, combinations and QR codes. Prices, stock and status come from the form's row. */
  product: Product;
  row: EditorRow;
  /** Where the modal's actions go. */
  action: string;
  /** The form has edits that are not saved: **Eliminar variante** is not offered. */
  pendingEdits: boolean;
  /** The detail Yoyos answered to an update or a status change. */
  onAnswered: (answered: Product, intent: VariantIntent) => void;
  onReload: () => void;
  onClose: () => void;
}>;

/** One modal at a time: the page reads the same fetcher to learn that a variant was deleted, because the reload that follows removes the modal. It also keeps the last answer, so a modal ignores the data it finds when it mounts. */
export const variantFetcherKey = "variant-modal";

const money = (amount: number | null | undefined) => amount === null || amount === undefined ? "" : amount.toFixed(2);
/** What was typed holds the same amount as the stored one: «52» and «52.00» are the same price. */
const sameAmount = (text: string, amount: number | null) => text.trim() === "" ? amount === null : Number(text) === amount;
const sameTiers = (a: readonly EditorTier[], b: readonly EditorTier[]) => JSON.stringify(a) === JSON.stringify(b);

/** The saved variant of a product form, edited without leaving it. It saves at once, only what differs from what Yoyos last answered. */
export function VariantModal({ product, row, action, pendingEdits, onAnswered, onReload, onClose }: VariantModalProps) {
  const { t, i18n } = useTranslation();
  const fetcher = useFetcher<VariantOutcome>({ key: variantFetcherKey });
  const variant = product.variants.find((candidate) => candidate.id === row.id);
  const original = row.original ?? { sku: row.sku, salePrice: row.salePrice, purchasePrice: row.purchasePrice, stock: row.stock, volumePrices: row.volumePrices };
  const [values, setValues] = useState({ salePrice: money(row.salePrice), purchasePrice: money(row.purchasePrice), sku: row.sku ?? "" });
  const [tiers, setTiers] = useState<readonly EditorTier[]>(row.volumePrices);
  const [view, setView] = useState<"variant" | "tiers">("variant");
  const [dismissals, setDismissals] = useState(0);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [sent, setSent] = useState<Body>();
  // The keyed fetcher outlives each modal: what it already holds when this one opens is an old answer, neither shown nor adopted.
  const [dismissed, setDismissed] = useState<VariantOutcome | undefined>(() => fetcher.data);
  const [stopped, setStopped] = useState(false);
  const [noFit, setNoFit] = useState(false);
  const salePriceInput = useRef<HTMLInputElement>(null);
  const tiersLink = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const label = useRef<LabelHandle>(null);
  const handled = useRef<VariantOutcome | undefined>(fetcher.data);

  const outcome = fetcher.data && typeof fetcher.data === "object" && "intent" in fetcher.data ? fetcher.data : undefined;
  const busy = fetcher.state !== "idle";
  const pending = busy ? sent?.intent ?? null : null;
  const shown = outcome && outcome !== dismissed ? outcome : undefined;
  const errors: VariantErrors = shown && "failed" in shown ? shown.errors : {};
  const saved = shown && "saved" in shown ? shown.saved : undefined;

  // An answer is adopted by the form once (a delete reloads the product, which remounts the form: the page itself reports it, see `variantFetcherKey`): the row then shows what Yoyos answered and becomes the baseline of this modal.
  useEffect(() => {
    if (!outcome || handled.current === outcome) return;
    handled.current = outcome;
    if ("saved" in outcome && outcome.product) onAnswered(outcome.product, outcome.intent);
  }, [outcome]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back from the volume prices view the focus returns to its link.
  useEffect(() => {
    if (view !== "variant" || !returning.current) return;
    returning.current = false;
    const timer = window.setTimeout(() => tiersLink.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [view]);

  const title = variant ? variantLabel(product, variant) : "";
  const salePrice = salePriceOf(values.salePrice);
  const purchasePrice = values.purchasePrice.trim() === "" ? null : Number(values.purchasePrice);
  const invalid = salePrice === null || (purchasePrice !== null && (!Number.isFinite(purchasePrice) || purchasePrice < 0));
  const changes = {
    sku: (values.sku.trim() === "" ? null : values.sku.trim()) !== original.sku,
    salePrice: salePrice !== null && salePrice !== original.salePrice,
    purchasePrice: purchasePrice !== original.purchasePrice,
    volumePrices: !sameTiers(tiers, original.volumePrices),
  };
  const differs = Object.values(changes).some(Boolean);
  // What the seller typed here that the form's row does not hold yet: after an answer the row holds it.
  const typed = !sameAmount(values.salePrice, row.salePrice) || !sameAmount(values.purchasePrice, row.purchasePrice) || values.sku.trim() !== (row.sku ?? "") || !sameTiers(tiers, row.volumePrices);
  const liveConflict = salePrice !== null ? tierConflict(salePrice, tiers) : null;
  const localMark = stopped && liveConflict && salePrice !== null ? tiersAtOrAbove(salePrice, tiers) : 0;
  const inactive = row.status !== "active";
  const block = variant ? deleteBlock(product, { ...variant, stock: original.stock, hasOrders: row.hasOrders }) : null;

  function edit(key: keyof typeof values, text: string) {
    setValues({ ...values, [key]: text });
    setDismissed(outcome);
  }
  function submit(body: Body) {
    setSent(body);
    setDismissed(undefined);
    void fetcher.submit(body as never, { method: "post", encType: "application/json", action });
  }
  function save(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (busy || invalid || !differs) return;
    // The price about to be sent is checked against the tiers about to be sent.
    if (salePrice !== null && tierConflict(salePrice, tiers)) {
      setStopped(true);
      salePriceInput.current?.focus();
      return;
    }
    setStopped(false);
    submit({
      intent: "update",
      ...changes.sku ? { sku: values.sku.trim() === "" ? null : values.sku.trim() } : {},
      ...changes.salePrice ? { salePrice } : {},
      ...changes.purchasePrice ? { purchasePrice } : {},
      ...changes.volumePrices ? { volumePrices: tiers.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice })) } : {},
    });
  }
  // Typed values that are not saved are asked about; the form behind is never discarded from here.
  const close = () => { if (busy) return; if (typed) setConfirming("discard"); else onClose(); };
  function print() {
    if (label.current && !label.current.fits()) return setNoFit(true);
    setNoFit(false);
    window.print();
  }
  const buttonText = (intent: VariantIntent, idle: string, busyText: string) => pending === intent ? busyText : idle;
  const deactivating = pending === "status" && sent?.status === "inactive";
  const activating = pending === "status" && sent?.status !== "inactive";
  const salePriceMessage = localMark > 0 && liveConflict ? salePriceBelowTierText(t, i18n.language, product.currency, liveConflict) : errors.salePrice;

  const field = (key: keyof typeof values, text: string, input: Partial<React.ComponentProps<typeof Input>>, extra?: ReactNode) => {
    const message = key === "salePrice" ? salePriceMessage : errors[key];
    return <Field data-invalid={Boolean(message)}>
      <FieldLabel htmlFor={`variant-${key}`}>{text}</FieldLabel>
      <Input ref={key === "salePrice" ? salePriceInput : undefined} id={`variant-${key}`} value={values[key]} onChange={(event) => edit(key, event.target.value)} aria-invalid={Boolean(message) || undefined} aria-describedby={message ? `variant-${key}-error` : undefined} {...input} />
      {message && <FieldError id={`variant-${key}-error`}>{message}</FieldError>}
      {extra}
    </Field>;
  };

  if (!variant) return null;
  const shownVariant = { ...variant, stock: original.stock, status: row.status };
  const notice = errors.inDoubt ?? errors.form;
  return <>
    <Dialog open onOpenChange={(open) => { if (open) return; if (view === "variant") close(); else setDismissals((current) => current + 1); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {view === "tiers"
          ? <VolumePricesView label={title} tiers={tiers} salePrice={salePrice} currency={product.currency} dismissals={dismissals}
            onConfirm={(next) => { setTiers(next); setDismissed(outcome); returning.current = true; setView("variant"); }} onBack={() => { returning.current = true; setView("variant"); }} />
          : <form onSubmit={save} noValidate className="grid gap-5">
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">{title}{inactive && <Badge variant="secondary">{t("productEditor.tagInactive")}</Badge>}</DialogTitle>
              <DialogDescription>{t("variantDetail.subtitle", { name: product.name })}</DialogDescription>
            </DialogHeader>
            {saved && <Alert variant="success"><AlertDescription>{saved}</AlertDescription></Alert>}
            {notice && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{notice}
              {(errors.gone || (errors.inDoubt && shown?.intent !== "update")) && <Button type="button" variant="outline" size="sm" onClick={onReload}>{t("variantDetail.reload")}</Button>}</AlertDescription></Alert>}
            <section aria-labelledby="variant-price-heading" className="grid gap-4 sm:grid-cols-2">
              <h3 id="variant-price-heading" className="text-base font-semibold sm:col-span-2">{t("variantDetail.price")}</h3>
              {field("salePrice", `${t("variantDetail.salePrice", { currency: product.currency })} *`, { type: "number", inputMode: "decimal", step: "0.01", min: "0.01" },
                <VolumePricesLink ref={tiersLink} count={tiers.length} review={localMark || errors.tiers} onOpen={() => setView("tiers")} />)}
              {field("purchasePrice", t("variantDetail.purchasePrice", { currency: product.currency }), { type: "number", inputMode: "decimal", step: "0.01", min: "0" })}
            </section>
            <section aria-labelledby="variant-inventory-heading" className="grid gap-4 sm:grid-cols-2">
              <h3 id="variant-inventory-heading" className="text-base font-semibold sm:col-span-2">{t("variantDetail.inventory")}</h3>
              <Field>
                <FieldLabel htmlFor="variant-stock">{t("variantDetail.stock")}</FieldLabel>
                <Input id="variant-stock" value={original.stock} readOnly aria-readonly="true" aria-describedby="variant-stock-help" className="bg-muted text-muted-foreground" />
                <p id="variant-stock-help" className="text-sm text-muted-foreground">{t("variantDetail.stockHelp")}</p>
              </Field>
              {field("sku", t("variantDetail.sku"), { maxLength: 100 })}
            </section>
            <section aria-label={t("variantDetail.qrAlt", { label: title })} className="flex gap-3 rounded-lg border border-border p-4">
              <QrCode value={variant.qrCode} label={t("variantDetail.qrAlt", { label: title })} className="size-24 shrink-0" />
              <div className="grid content-start gap-2 text-sm text-muted-foreground">
                <p>{t("variantDetail.qrHelp")}</p>
                <div><Button type="button" variant="outline" size="sm" onClick={print}><Printer aria-hidden="true" data-icon="inline-start" />{t("variantDetail.print")}</Button></div>
                {noFit && <FieldError role="alert">{t("variantDetail.labelNoFit")}</FieldError>}
              </div>
            </section>
            <DialogFooter className="items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                {block ? <p className="text-sm text-muted-foreground">{block.reason === "orders" ? t("variantDetail.blockedOrders") : block.reason === "stock" ? t("variantDetail.blockedStock", { count: block.stock }) : t("variantDetail.blockedLast")}</p>
                  : pendingEdits ? <p className="text-sm text-muted-foreground">{t("variantDetail.deleteBlockedByEdits")}</p>
                  : <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming("delete")}>{buttonText("delete", t("variantDetail.delete"), t("variantDetail.deleting"))}</Button>}
                {inactive
                  ? <Button type="button" variant="outline" disabled={busy} onClick={() => submit({ intent: "status", status: "active" })}>{activating ? t("variantDetail.activating") : t("variantDetail.activate")}</Button>
                  : <Button type="button" variant="destructive" disabled={busy} onClick={() => setConfirming("deactivate")}>{deactivating ? t("variantDetail.deactivating") : t("variantDetail.deactivate")}</Button>}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" disabled={busy} onClick={close}>{t("variantDetail.close")}</Button>
                <Button type="submit" disabled={busy || invalid || !differs}>{buttonText("update", t("variantDetail.save"), t("variantDetail.saving"))}</Button>
              </div>
            </DialogFooter>
          </form>}
      </DialogContent>
    </Dialog>
    <VariantLabel ref={label} productName={product.name} combination={title} sku={original.sku} qrCode={variant.qrCode} />
    {confirming === "discard" && <ConfirmDialog title={t("productEditor.discardTitle")} description={t("productEditor.discardDescription")} confirm={t("productEditor.discard")} cancel={t("productEditor.keepEditing")}
      onConfirm={() => { setConfirming(null); onClose(); }} onCancel={() => setConfirming(null)} />}
    {confirming === "deactivate" && <DeactivateDialog product={product} variant={shownVariant} pending={busy} onClose={() => setConfirming(null)} onConfirm={() => { setConfirming(null); submit({ intent: "status", status: "inactive" }); }} />}
    {confirming === "delete" && <DeleteDialog product={product} variant={shownVariant} pending={busy} onClose={() => setConfirming(null)} onConfirm={() => { setConfirming(null); submit({ intent: "delete" }); }} />}
  </>;
}
