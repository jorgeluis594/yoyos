import { useEffect, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useBlocker, useFetcher, useLocation } from "react-router";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import type { SaveAnswer } from "@core/src/features/invoicing/presentation/invoicing-settings-form";
import { salesNoteSeriesFormSchema, type FiscalProfileResponse, type SalesNoteSeriesFormValues, type SaveSalesNoteSeriesRequest } from "@core/src/features/invoicing/presentation/schemas";

type Stored = FiscalProfileResponse["salesNoteSeries"];
type FieldName = keyof SalesNoteSeriesFormValues;

const valuesOf = (stored: Stored): SalesNoteSeriesFormValues => ({ series: stored.series, nextNumber: String(stored.nextNumber) });
/** Whether the stored series is what was sent: the server upper-cases and trims the series and reads the number as a number. */
const sameSeries = (stored: Stored, sent: SaveSalesNoteSeriesRequest) => stored.series === sent.series.trim().toUpperCase() && stored.nextNumber === Number(sent.nextNumber.trim());

/** The «Nota de venta» card of Configuración → Facturación electrónica: its own form and its own Guardar, because it does not depend on the business data. */
export function SalesNoteSeriesForm({ series: loaded }: Readonly<{ series: Stored }>) {
  const { t } = useTranslation();
  const fetcher = useFetcher<SaveAnswer>();
  // The re-read of a save without answer asks this route alone, like the business form does.
  const reread = useFetcher<FiscalProfileResponse | Readonly<{ reloadFailed: true }>>();
  const { pathname } = useLocation();
  const rereadSeries = reread.data && !("reloadFailed" in reread.data) ? reread.data.salesNoteSeries : undefined;
  const [sent, setSent] = useState<SaveSalesNoteSeriesRequest | null>(null);
  const form = useForm<SalesNoteSeriesFormValues>({ resolver: zodResolver(salesNoteSeriesFormSchema) as never, defaultValues: valuesOf(loaded) });
  const { register, handleSubmit, getValues, reset, setError, setFocus, formState: { errors, isDirty } } = form;
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  const [followed, setFollowed] = useState(answer);
  const [rereadBefore, setRereadBefore] = useState(reread.data);
  if (answer !== followed) { setFollowed(answer); setRereadBefore(reread.data); }
  const inDoubt = answer !== undefined && "error" in answer && answer.error === "in_doubt";
  const settled = inDoubt && reread.state === "idle" && reread.data !== undefined && reread.data !== rereadBefore;
  // A re-read that failed proves nothing: the save stays unconfirmed, with the form as typed.
  const savedFound = settled && rereadSeries !== undefined && sent !== null && sameSeries(rereadSeries, sent);
  const saved = (answer !== undefined && "saved" in answer) || savedFound;
  const failed = (answer !== undefined && "error" in answer && answer.error === "save_failed") || (settled && !saved);
  const verifying = inDoubt && !settled;
  const busy = fetcher.state !== "idle" || verifying;
  const blocker = useBlocker(isDirty && !busy);

  // Each answer is acted on once, whatever re-renders follow it.
  const handled = useRef<unknown>(undefined);
  useEffect(() => {
    if (!answer || handled.current === answer) return;
    handled.current = answer;
    if ("saved" in answer) reset(getValues());
    else if (answer.error === "invalid") {
      let first: FieldName | null = null;
      for (const issue of answer.issues) {
        const field = issue.field as FieldName;
        setError(field, { type: "server", message: issue.rule === "not_above_last" ? `not_above_last:${issue.lastUsed}` : issue.rule });
        first ??= field;
      }
      if (first) setFocus(first);
    }
    else if (answer.error === "in_doubt") reread.load(pathname);
  }, [answer, getValues, reset, reread, pathname, setError, setFocus]);
  // A save without answer that turns out saved leaves the form as the stored series.
  useEffect(() => { if (savedFound && rereadSeries) reset(valuesOf(rereadSeries)); }, [savedFound, rereadSeries, reset]);

  const message = (field: FieldName, code: string | undefined) => {
    if (!code) return undefined;
    if (code.startsWith("not_above_last:")) return t("invoicingSettings.salesNote.errors.notAboveLast", { lastUsed: code.split(":")[1], series: getValues("series").trim().toUpperCase() });
    return code === "required" ? t("invoicingSettings.salesNote.errors.required") : field === "series" ? t("invoicingSettings.salesNote.errors.series") : t("invoicingSettings.salesNote.errors.nextNumber");
  };
  const input = (name: FieldName, label: string, extra: Partial<React.ComponentProps<"input">> = {}) => {
    const text = message(name, errors[name]?.message);
    const id = `salesNote.${name}`;
    return <Field data-invalid={!!text}><FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} {...register(name)} aria-invalid={!!text} aria-describedby={text ? `${id}-error` : undefined} {...extra} />
      {text && <FieldError id={`${id}-error`}>{text}</FieldError>}</Field>;
  };

  // What is sent is what was typed (the server parses it again), not the resolver's output.
  function submit() {
    const request: SaveSalesNoteSeriesRequest = { intent: "sales_note_series", ...getValues() };
    setSent(request);
    void fetcher.submit(request, { method: "post", encType: "application/json" });
  }

  return <form noValidate onSubmit={(event) => void handleSubmit(submit)(event)} className="flex flex-col gap-5" aria-busy={busy}>
    <Card><CardHeader><CardTitle>{t("invoicingSettings.salesNote.title")}</CardTitle><CardDescription>{t("invoicingSettings.salesNote.hint")}</CardDescription></CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {input("series", t("invoicingSettings.salesNote.series"), { placeholder: "NV01", maxLength: 4 })}
        {input("nextNumber", t("invoicingSettings.salesNote.nextNumber"), { placeholder: "1", inputMode: "numeric" })}
      </CardContent></Card>
    {verifying && <Alert role="status"><AlertDescription>{t("invoicingSettings.salesNote.inDoubt")}</AlertDescription></Alert>}
    {saved && <Alert variant="success" role="status" aria-live="polite"><AlertDescription>{t("invoicingSettings.salesNote.saved")}</AlertDescription></Alert>}
    {failed && <Alert variant="destructive" role="alert"><AlertDescription>{t("invoicingSettings.salesNote.saveFailed")}</AlertDescription></Alert>}
    <Button type="submit" disabled={busy} className="self-start">{fetcher.state === "submitting" ? t("invoicingSettings.saving") : t("invoicingSettings.save")}</Button>
    <Dialog open={blocker.state === "blocked"} onOpenChange={(open) => { if (!open && blocker.state === "blocked") blocker.reset(); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("invoicingSettings.leaveTitle")}</DialogTitle></DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => blocker.state === "blocked" && blocker.proceed()}>{t("invoicingSettings.leaveConfirm")}</Button>
          <Button onClick={() => blocker.state === "blocked" && blocker.reset()}>{t("invoicingSettings.leaveStay")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </form>;
}
