import { useCallback, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useFetcher, useRevalidator } from "react-router";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { SuccessToast } from "@core/app/components/ui/toast";
import { parseSellerCapPercent, type SellerCap } from "@core/src/features/discounts/domain/seller-cap";
import type { DiscountActionResult, ListActionBody } from "@core/src/features/discounts/presentation/discount-actions";
import { typedNumber } from "@core/src/features/discounts/presentation/discount-model";
import { useCheck } from "@core/src/features/discounts/presentation/use-check";

const textOf = (cap: SellerCap) => cap.percent === null ? "" : String(cap.percent);

/** «Descuento de los vendedores». It loads and fails apart from the list; `cap` null could not be read. */
export function SellerCapCard({ cap, listPath }: Readonly<{ cap: SellerCap | null; listPath: string }>) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  return <Card>
    <CardHeader><CardTitle>{t("discounts.cap.title")}</CardTitle></CardHeader>
    <CardContent>
      {cap ? <CapForm cap={cap} listPath={listPath} />
        : <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">{t("discounts.cap.loadError")}
          <Button type="button" variant="outline" size="sm" disabled={revalidator.state !== "idle"} onClick={() => void revalidator.revalidate()}>{t("discounts.retry")}</Button></div>}
    </CardContent>
  </Card>;
}

function CapForm({ cap, listPath }: Readonly<{ cap: SellerCap; listPath: string }>) {
  const { t } = useTranslation();
  const fetcher = useFetcher<DiscountActionResult>();
  const revalidator = useRevalidator();
  const [text, setText] = useState(textOf(cap));
  const [error, setError] = useState<"invalid" | "notSaved" | "changed" | null>(null);
  const [saved, setSaved] = useState(false);
  const [verifying, setVerifying] = useState(false);
  // A reload that brings another version (saved here or by someone else) replaces what the field holds.
  const [version, setVersion] = useState(cap.version);
  if (cap.version !== version) {
    setVersion(cap.version);
    setText(textOf(cap));
    setError(null);
  }

  const [applied, setApplied] = useState<DiscountActionResult | undefined>(undefined);
  const result = fetcher.data;
  if (result && result !== applied) {
    setApplied(result);
    if (result.ok) setSaved(true);
    else if (result.code === "IN_DOUBT") setVerifying(true);
    else setError(result.code === "DISCOUNT_CHANGED" ? "changed" : result.code === "INVALID_DISCOUNT" ? "invalid" : "notSaved");
  }
  // Core answered again: the field goes back to the last cap read, and the reload replaces it when the write did happen.
  const { revalidate } = revalidator;
  const onReached = useCallback(() => { setText(textOf(cap)); setVerifying(false); void revalidate(); }, [cap, revalidate]);
  useCheck(verifying ? `${listPath}?check=1` : null, onReached);

  function submit(event: FormEvent) {
    event.preventDefault();
    setError(null); setSaved(false);
    const percent = text.trim() === "" ? null : typedNumber(text);
    if (!parseSellerCapPercent(percent).success) { setError("invalid"); return; }
    void fetcher.submit({ intent: "save_cap", percent, version: cap.version } satisfies ListActionBody, { method: "post", encType: "application/json" });
  }
  const busy = fetcher.state !== "idle" || verifying;
  const message = error === "invalid" ? t("discounts.cap.invalid") : error === "changed" ? t("discounts.changed") : error ? t("discounts.notSaved") : null;

  return <form noValidate onSubmit={submit} className="flex max-w-sm flex-col gap-3">
    <Field data-invalid={Boolean(message)}>
      <FieldLabel htmlFor="seller-cap">{t("discounts.cap.label")}</FieldLabel>
      <Input id="seller-cap" inputMode="numeric" autoComplete="off" value={text} onChange={(event) => { setText(event.target.value); setError(null); }}
        aria-invalid={error === "invalid"} aria-describedby="seller-cap-hint" />
      <FieldDescription id="seller-cap-hint">{t("discounts.cap.hint")}</FieldDescription>
      {message && <FieldError>{message}</FieldError>}
    </Field>
    {verifying && <p role="status" className="text-sm text-muted-foreground">{t("discounts.verifying")}</p>}
    <div className="flex flex-wrap gap-3">
      <Button type="submit" disabled={busy || revalidator.state !== "idle"}>{busy ? t("discounts.cap.saving") : t("discounts.cap.save")}</Button>
      {error === "changed" && <Button type="button" variant="outline" onClick={() => void revalidate()}>{t("discounts.reload")}</Button>}
    </div>
    <SuccessToast open={saved} onOpenChange={setSaved}>{t("discounts.toasts.cap")}</SuccessToast>
  </form>;
}
