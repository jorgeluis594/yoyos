import { useCallback, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DiscountState } from "@shared/discounts";
import type { Currency } from "@shared/money";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { FieldError, FieldGroup, FieldLegend, FieldSet } from "@core/app/components/ui/field";
import { ReducedPrice } from "@core/app/components/ui/reduced-price";
import { ToggleGroup, ToggleGroupItem } from "@core/app/components/ui/toggle-group";
import type { PricedProduct } from "@core/src/features/products/domain/priced-product";
import { discountLimits, type DiscountField } from "@core/src/features/discounts/domain/discount";
import { checkAmountBelowPrices, type StoredPromotion } from "@core/src/features/discounts/domain/promotion";
import type { PromotionBody } from "@core/src/features/discounts/presentation/discount-actions";
import { formatAmount } from "@core/src/features/discounts/presentation/discount-format";
import { productPrices, promotionBody, promotionIssues, promotionValue, unreachedMark, verifyPromotion, type PromotionDraft } from "@core/src/features/discounts/presentation/discount-model";
import { DiscardDialog, FormActions, FormCard, FormHeader, FormLayout, SaveFailure, TextField } from "@core/src/features/discounts/presentation/form-parts";
import { promotionSummary } from "@core/src/features/discounts/presentation/discount-summary";
import { DiscountSummaryCard } from "@core/src/features/discounts/presentation/discount-summary-card";
import { ProductPickerDialog } from "@core/src/features/discounts/presentation/product-picker-dialog";
import { useSaveDiscount } from "@core/src/features/discounts/presentation/use-save-discount";

export type PromotionFormData = Readonly<{
  /** Null for a new promotion. */
  promotion: StoredPromotion | null;
  state: DiscountState | null;
  /** The discount a new one starts from; `products` are then its products. */
  copyOf: StoredPromotion | null;
  products: readonly PricedProduct[];
  newId: string; today: string; currency: Currency; listPath: string; formPath: string;
}>;

/** A copy keeps everything but the dates: it starts today, and its end is chosen again. */
export function initialDraft({ promotion, copyOf, products, today }: PromotionFormData): PromotionDraft {
  const source = promotion ?? copyOf;
  if (!source) return { name: "", kind: "percent", value: "", products: [], missingIds: [], startsOn: today, endsOn: "" };
  return {
    name: source.name, kind: source.value.kind,
    value: String(source.value.kind === "percent" ? source.value.percent : source.value.amount.amount),
    products, missingIds: source.productIds.filter((id) => !products.some((product) => product.id === id)),
    startsOn: copyOf ? today : source.startsOn, endsOn: copyOf ? "" : source.endsOn,
  };
}

export function PromotionForm({ data }: Readonly<{ data: PromotionFormData }>) {
  const { t, i18n } = useTranslation();
  const { promotion, currency } = data;
  const [initial] = useState(() => initialDraft(data));
  const [draft, setDraft] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [picking, setPicking] = useState(false);
  const readOnly = data.state === "ended";
  const verify = useCallback((stored: StoredPromotion | null, sent: PromotionBody) => verifyPromotion(stored, sent, currency), [currency]);
  const saving = useSaveDiscount<PromotionBody, StoredPromotion>({ kind: "promotion", formPath: data.formPath, listPath: data.listPath,
    dirty: !readOnly && JSON.stringify(draft) !== JSON.stringify(initial), verify });
  const { failure } = saving;

  const edit = (change: Partial<PromotionDraft>) => { setDraft((current) => ({ ...current, ...change })); saving.clearFailure(); };
  const value = promotionValue(draft, currency);
  const issues = submitted ? promotionIssues(draft, currency) : {};
  const chosen = draft.products.length + draft.missingIds.length;
  const reaches = value ? checkAmountBelowPrices(value, draft.products) : null;
  const tooHigh = failure?.code === "AMOUNT_REACHES_PRICE" && failure.price && failure.productName ? { productName: failure.productName, price: failure.price }
    : submitted && reaches && !reaches.success && reaches.error.code === "AMOUNT_REACHES_PRICE" ? reaches.error : null;
  const rejected: DiscountField | undefined = failure?.code === "INVALID_DISCOUNT" ? failure.field : undefined;
  const invalid = (field: DiscountField) => Boolean(issues[field]) || rejected === field;

  const errors = {
    name: invalid("name") ? t("discounts.form.errors.name") : undefined,
    value: invalid("value") ? t(`discounts.form.errors.${draft.kind}`)
      : tooHigh ? t("discounts.form.errors.reachesPrice", { name: tooHigh.productName, price: formatAmount(tooHigh.price, i18n.language) }) : undefined,
    products: !invalid("products") ? undefined : chosen > discountLimits.products ? t("discounts.form.errors.tooManyProducts", { max: discountLimits.products }) : t("discounts.form.errors.products"),
    startsOn: invalid("startsOn") ? t("discounts.form.errors.startsOn") : undefined,
    endsOn: !invalid("endsOn") ? undefined : draft.endsOn === "" ? t("discounts.form.errors.endsOnRequired") : t("discounts.form.errors.endsOn"),
  };
  const unavailable = new Set([...draft.missingIds, ...draft.products.filter((product) => !product.sellable).map((product) => product.id),
    ...(failure?.code === "PRODUCTS_UNAVAILABLE" ? failure.productIds ?? [] : [])]);
  const fieldShown = failure?.code === "AMOUNT_REACHES_PRICE" || failure?.code === "PRODUCTS_UNAVAILABLE" || (failure?.code === "INVALID_DISCOUNT" && failure.field !== undefined);

  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (readOnly || Object.keys(promotionIssues(draft, currency)).length > 0) return;
    if (!reaches?.success) return;
    saving.save(promotionBody(draft, promotion?.id ?? data.newId, promotion?.version ?? null));
  }

  const row = (id: string, product: PricedProduct | null) => {
    const prices = product ? productPrices(product, value) : null;
    const mark = product ? unreachedMark(product, value) : null;
    const name = product?.name ?? t("discounts.form.unknownProduct");
    const money = (amount: { amount: number; currency: string }) => formatAmount(amount, i18n.language);
    const shown = (amount: { amount: number; currency: string }) => prices?.from ? t("discounts.form.fromPrice", { price: money(amount) }) : money(amount);
    return <li key={id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 break-words font-medium">{name}{product?.hidden && <Badge variant="secondary">{t("discounts.form.hidden")}</Badge>}</p>
        {unavailable.has(id) ? <p className="text-sm text-destructive">{t("discounts.form.unavailable")}</p> : prices && <p className="text-sm">
          {prices.after.amount < prices.before.amount
            ? <ReducedPrice regular={money(prices.before)} price={shown(prices.after)} spokenText={t("discounts.form.spokenPrice", { before: money(prices.before), after: money(prices.after) })} />
            : <span className="tabular-nums text-muted-foreground">{shown(prices.before)}</span>}
        </p>}
        {mark && !unavailable.has(id) && <p className="text-sm text-[var(--warning)]">{mark.minQuantity !== null
          ? t("discounts.form.notAppliedQuantity", { count: mark.minQuantity, price: money(mark.price) })
          : mark.variant ? t("discounts.form.notAppliedVariant", { variant: mark.variant, price: money(mark.price) })
          : t("discounts.form.notApplied", { price: money(mark.price) })}</p>}
      </div>
      {!readOnly && <Button type="button" variant="outline" size="sm" aria-label={t("discounts.form.removeLabel", { name })}
        onClick={() => edit({ products: draft.products.filter((other) => other.id !== id), missingIds: draft.missingIds.filter((other) => other !== id) })}>{t("discounts.form.remove")}</Button>}
    </li>;
  };

  return <form noValidate onSubmit={submit} className="flex flex-col gap-6">
    <FormHeader title={promotion ? t("discounts.form.editPromotion") : t("discounts.form.newPromotion")} />
    {data.state === "active" && <p className="text-sm text-muted-foreground">{t("discounts.form.activePromotionNote")}</p>}
    <FormLayout
      cards={<fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
        <FormCard title={t("discounts.form.reduction")}><FieldGroup>
          <TextField id="discount-name" label={t("discounts.form.name")} hint={t("discounts.form.nameHint")} maxLength={discountLimits.name}
            value={draft.name} onChange={(name) => edit({ name })} error={errors.name} />
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldSet>
              <FieldLegend variant="label">{t("discounts.form.reductionKind")}</FieldLegend>
              <ToggleGroup type="single" variant="outline" spacing={0} value={draft.kind} disabled={readOnly} aria-label={t("discounts.form.reductionKind")}
                onValueChange={(kind) => { if (kind) edit({ kind: kind as PromotionDraft["kind"] }); }}>
                {(["percent", "amount"] as const).map((kind) => <ToggleGroupItem key={kind} value={kind} className="min-h-touch md:min-h-control">{t(`discounts.form.${kind}`)}</ToggleGroupItem>)}
              </ToggleGroup>
            </FieldSet>
            <TextField id="discount-value" inputMode="decimal" label={draft.kind === "percent" ? t("discounts.form.percentLabel") : t("discounts.form.amountLabel", { currency })}
              value={draft.value} onChange={(next) => edit({ value: next })} error={errors.value} />
          </div>
        </FieldGroup></FormCard>
        <FormCard title={t("discounts.form.products")} action={!readOnly && <Button type="button" variant="outline" onClick={() => setPicking(true)}>{t("discounts.form.chooseProducts")}</Button>}>
          {errors.products && <FieldError>{errors.products}</FieldError>}
          {chosen > 0 && <ul className="divide-y">{draft.products.map((product) => row(product.id, product))}{draft.missingIds.map((id) => row(id, null))}</ul>}
        </FormCard>
        <FormCard title={t("discounts.form.dates")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField id="discount-starts" type="date" label={t("discounts.form.startsOn")} hint={t("discounts.form.datesHint")} value={draft.startsOn} onChange={(startsOn) => edit({ startsOn })} error={errors.startsOn} />
            <TextField id="discount-ends" type="date" label={t("discounts.form.endsOn")} min={draft.startsOn || undefined} value={draft.endsOn} onChange={(endsOn) => edit({ endsOn })} error={errors.endsOn} />
          </div>
        </FormCard>
      </fieldset>}
      summary={(className) => <DiscountSummaryCard className={className} summary={promotionSummary(draft, currency)} note={t("discounts.summary.promotionNote")} />}
      end={<>
        <SaveFailure failure={failure} createdPath={saving.createdPath} verifying={saving.verifying} fieldShown={fieldShown} />
        <FormActions listPath={saving.returnPath} readOnly={readOnly} busy={saving.busy} submit={promotion ? t("discounts.form.save") : t("discounts.form.createPromotion")} />
      </>} />
    {picking && <ProductPickerDialog formPath={data.formPath} chosen={draft.products} onChange={(products) => edit({ products })} onClose={() => setPicking(false)} />}
    <DiscardDialog guard={saving.guard} />
  </form>;
}
