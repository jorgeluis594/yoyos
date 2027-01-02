import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useRevalidator } from "react-router";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent } from "@core/app/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PageHeader } from "@core/app/components/ui/page-header";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";
import type { LeaveGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";
import type { DiscountFailure } from "@core/src/features/discounts/presentation/discount-actions";

export function TextField({ id, label, value, onChange, error, hint, ...input }: Readonly<{
  id: string; label: string; value: string; onChange: (value: string) => void; error?: string; hint?: ReactNode;
}> & Omit<React.ComponentProps<typeof Input>, "id" | "value" | "onChange">) {
  return <Field data-invalid={Boolean(error)}>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <Input id={id} value={value} autoComplete="off" onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)}
      aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} {...input} />
    {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
  </Field>;
}

/**
 * Why the save did not happen, for failures that no field explains. A change by someone else offers to read the discount again;
 * `createdPath`, set when what was sent was new, is where that discount is read.
 */
export function SaveFailure({ failure, verifying, fieldShown, createdPath }: Readonly<{
  failure: DiscountFailure | null; verifying: boolean; fieldShown: boolean; createdPath?: string;
}>) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  const navigate = useNavigate();
  const { state } = useLocation();
  // The discount it turned out to be keeps the way back to the list.
  const reload = () => void (createdPath ? navigate(createdPath, { replace: true, state }) : revalidator.revalidate());
  if (verifying) return <p role="status" className="text-sm text-muted-foreground">{t("discounts.verifying")}</p>;
  if (!failure || fieldShown) return null;
  const changed = failure.code === "DISCOUNT_CHANGED" || failure.code === "DISCOUNT_ENDED";
  const message = failure.code === "DISCOUNT_CHANGED" ? t("discounts.changed") : failure.code === "DISCOUNT_ENDED" ? t("discounts.ended") : t("discounts.notSaved");
  return <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">
    {message}
    {changed && <Button type="button" variant="outline" size="sm" disabled={revalidator.state !== "idle"} onClick={reload}>{t("discounts.reload")}</Button>}
  </AlertDescription></Alert>;
}

export function FormHeader({ title }: Readonly<{ title: string }>) {
  return <PageHeader><PageHeader.Heading><PageHeader.Title>{title}</PageHeader.Title></PageHeader.Heading></PageHeader>;
}

export function FormCard({ title, titleId, action, children }: Readonly<{ title: string; titleId?: string; action?: ReactNode; children: ReactNode }>) {
  return <Card><CardContent className="flex flex-col gap-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
      {action}
    </div>
    {children}
  </CardContent></Card>;
}

/**
 * The cards, their summary and what goes at the end. On a wide screen the summary has its own column; in the document it comes
 * after the cards and before the buttons, which is the order of a narrow one.
 */
export function FormLayout({ cards, summary, end }: Readonly<{ cards: ReactNode; summary: (className: string) => ReactNode; end: ReactNode }>) {
  return <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
    <div className="min-w-0 lg:col-start-1">{cards}</div>
    {summary("self-start lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1")}
    <div className="flex flex-col gap-6 lg:col-start-1">{end}</div>
  </div>;
}

export function FormActions({ listPath, submit, busy, readOnly }: Readonly<{ listPath: string; submit: string; busy: boolean; readOnly: boolean }>) {
  const { t } = useTranslation();
  if (readOnly) return <p className="text-sm text-muted-foreground">{t("discounts.ended")}</p>;
  return <div className="flex flex-wrap justify-end gap-3">
    <Button asChild variant="outline"><Link to={listPath}>{t("discounts.form.cancel")}</Link></Button>
    <Button type="submit" disabled={busy}>{busy ? t("discounts.form.saving") : submit}</Button>
  </div>;
}

export function DiscardDialog({ guard }: Readonly<{ guard: LeaveGuard }>) {
  const { t } = useTranslation();
  if (!guard.blocked) return null;
  return <ConfirmDialog title={t("discounts.form.discardTitle")} description={t(guard.mode === "doubt" ? "discounts.form.discardBodyDoubt" : "discounts.form.discardBody")}
    confirm={t("discounts.form.discard")} cancel={t("discounts.form.keepEditing")} onConfirm={guard.leave} onCancel={guard.stay} />;
}
