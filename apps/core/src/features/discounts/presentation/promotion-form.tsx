import { useCallback, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DiscountState } from "@shared/discounts";
import type { Currency } from "@shared/money";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent } from "@core/app/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@core/app/components/ui/field";
import { ReducedPrice } from "@core/app/components/ui/reduced-price";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import type { PricedProduct } from "@core/src/features/products/domain/priced-product";
import { discountLimits, type DiscountField } from "@core/src/features/discounts/domain/discount";
import { checkAmountBelowPrices, type StoredPromotion } from "@core/src/features/discounts/domain/promotion";
import type { PromotionBody } from "@core/src/features/discounts/presentation/discount-actions";
import { formatAmount } from "@core/src/features/discounts/presentation/discount-format";
import { productPrices, promotionBody, promotionIssues, promotionValue, unreachedMark, verifyPromotion, type PromotionDraft } from "@core/src/features/discounts/presentation/discount-model";
import { DiscardDialog, FormActions, FormHeader, SaveFailure, TextField } from "@core/src/features/discounts/presentation/form-parts";
import { ProductPickerDialog } from "@core/src/features/discounts/presentation/product-picker-dialog";
import { useSaveDiscount } from "@core/src/features/discounts/presentation/use-save-discount";

export type PromotionFormData = Readonly<{
  /** Null for a new promotion. */
  promotion: StoredPromotion | null;
  state: DiscountState | null;
  products: readonly PricedProduct[];
  newId: string; today: string; currency: Currency; listPath: string; formPath: string;
}>;

const initialDraft = ({ promotion, products, today }: PromotionFormData): PromotionDraft => promotion ? {
  name: promotion.name, kind: promotion.value.kind,
  value: String(promotion.value.kind === "percent" ? promotion.value.percent : promotion.value.amount.amount),
  products, missingIds: promotion.productIds.filter((id) => !products.some((product) => product.id === id)),
  startsOn: promotion.startsOn, endsOn: promotion.endsOn,
} : { name: "", kind: "percent", value: "", products: [], missingIds: [], startsOn: today, endsOn: "" };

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

  const kinds = (["percent", "amount"] as const).map((kind) => ({ value: kind, label: t(`discounts.form.${kind}`) }));
  return <form noValidate onSubmit={submit} className="flex flex-col gap-6">
    <FormHeader title={promotion ? t("discounts.form.editPromotion") : t("discounts.form.newPromotion")} listPath={data.listPath} />
    {data.state === "active" && <p className="text-sm text-muted-foreground">{t("discounts.form.activePromotionNote")}</p>}
    <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
      <Card><CardContent className="p-4"><FieldGroup>
        <TextField id="discount-name" label={t("discounts.form.name")} hint={t("discounts.form.nameHint")} maxLength={discountLimits.name}
          value={draft.name} onChange={(name) => edit({ name })} error={errors.name} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="discount-kind">{t("discounts.form.reduction")}</FieldLabel>
            <Select items={kinds} value={draft.kind} disabled={readOnly} onValueChange={(kind) => { if (kind) edit({ kind: kind as PromotionDraft["kind"] }); }}>
              <SelectTrigger id="discount-kind"><SelectValue /></SelectTrigger>
              <SelectContent>{kinds.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <TextField id="discount-value" inputMode="decimal" label={draft.kind === "percent" ? t("discounts.form.percentLabel") : t("discounts.form.amountLabel", { currency })}
            value={draft.value} onChange={(next) => edit({ value: next })} error={errors.value} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField id="discount-starts" type="date" label={t("discounts.form.startsOn")} value={draft.startsOn} onChange={(startsOn) => edit({ startsOn })} error={errors.startsOn} />
          <TextField id="discount-ends" type="date" label={t("discounts.form.endsOn")} min={draft.startsOn || undefined} value={draft.endsOn} onChange={(endsOn) => edit({ endsOn })} error={errors.endsOn} />
        </div>
      </FieldGroup></CardContent></Card>
      <Card><CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t("discounts.form.products")}</h2>
          {!readOnly && <Button type="button" variant="outline" onClick={() => setPicking(true)}>{t("discounts.form.chooseProducts")}</Button>}
        </div>
        {errors.products && <FieldError>{errors.products}</FieldError>}
        {chosen > 0 && <ul className="divide-y">{draft.products.map((product) => row(product.id, product))}{draft.missingIds.map((id) => row(id, null))}</ul>}
      </CardContent></Card>
    </fieldset>
    <SaveFailure failure={failure} createdPath={saving.createdPath} verifying={saving.verifying} fieldShown={fieldShown} />
    <FormActions listPath={data.listPath} readOnly={readOnly} busy={saving.busy} submit={promotion ? t("discounts.form.save") : t("discounts.form.createPromotion")} />
    {picking && <ProductPickerDialog formPath={data.formPath} chosen={draft.products} onChange={(products) => edit({ products })} onClose={() => setPicking(false)} />}
    <DiscardDialog guard={saving.guard} />
  </form>;
}
