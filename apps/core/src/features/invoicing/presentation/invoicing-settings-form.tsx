import { useEffect, useMemo, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch, type FieldErrors } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useBlocker, useFetcher, useLocation } from "react-router";
import type { PeruDistrictCode } from "@shared/peru-geography";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PeruDistrictSelect } from "@core/app/components/peru-district-select";
import { fiscalProfileFormSchema, toSaveRequest, type FiscalProfileFormValues, type FiscalProfileResponse, type SaveFiscalProfileRequest } from "@core/src/features/invoicing/presentation/schemas";

type Profile = FiscalProfileResponse["profile"];
/** What the settings action answers; a lost answer is `in_doubt` (the route's clientAction). */
export type SaveAnswer =
  | Readonly<{ saved: true }>
  | Readonly<{ error: "invalid"; issues: readonly Readonly<{ field: string; rule: string; lastUsed?: number }>[] }>
  | Readonly<{ error: "token_required" | "save_failed" | "in_doubt" }>;

const emptyValues = (): FiscalProfileFormValues => ({
  issuer: { taxId: "", legalName: "", tradeName: "", address: "", districtCode: "", establishmentCode: "0000" },
  series: { consumer: { series: "", nextNumber: "" }, business: { series: "", nextNumber: "" } }, token: "",
});
const valuesOf = (profile: Profile): FiscalProfileFormValues => profile ? {
  issuer: { ...profile.issuer, tradeName: profile.issuer.tradeName ?? "" },
  series: { consumer: { series: profile.series.consumer.series, nextNumber: String(profile.series.consumer.nextNumber) },
    business: { series: profile.series.business.series, nextNumber: String(profile.series.business.nextNumber) } }, token: "",
} : emptyValues();

/** Whether the stored profile is what was sent (the token cannot be compared: it is never read back). */
function sameProfile(profile: Profile, sent: SaveFiscalProfileRequest): boolean {
  if (!profile) return false;
  const stored = valuesOf(profile);
  return JSON.stringify([stored.issuer, stored.series]) === JSON.stringify([normalized(sent.issuer), normalizedSeries(sent.series)]);
}
const normalized = (issuer: SaveFiscalProfileRequest["issuer"]) => ({ taxId: issuer.taxId.trim(), legalName: issuer.legalName.trim(), tradeName: issuer.tradeName.trim(),
  address: issuer.address.trim(), districtCode: issuer.districtCode.trim(), establishmentCode: issuer.establishmentCode.trim() });
const normalizedSeries = (series: SaveFiscalProfileRequest["series"]) => ({
  consumer: { series: series.consumer.series.trim().toUpperCase(), nextNumber: String(Number(series.consumer.nextNumber)) },
  business: { series: series.business.series.trim().toUpperCase(), nextNumber: String(Number(series.business.nextNumber)) } });

const errorKeys: Readonly<Record<string, string>> = { "issuer.taxId": "taxId", "issuer.districtCode": "districtCode", "series.consumer.series": "consumerSeries", "series.business.series": "businessSeries",
  "series.consumer.nextNumber": "nextNumber", "series.business.nextNumber": "nextNumber", "issuer.establishmentCode": "establishmentCode",
  "issuer.legalName": "tooLong", "issuer.tradeName": "tooLong", "issuer.address": "tooLong", token: "tokenTooLong" };
type FieldName = "issuer.taxId" | "issuer.legalName" | "issuer.tradeName" | "issuer.address" | "issuer.districtCode" | "issuer.establishmentCode"
  | "series.consumer.series" | "series.consumer.nextNumber" | "series.business.series" | "series.business.nextNumber" | "token";

const fieldOrder: readonly FieldName[] = ["issuer.taxId", "issuer.legalName", "issuer.tradeName", "issuer.address", "issuer.districtCode", "issuer.establishmentCode",
  "series.consumer.series", "series.consumer.nextNumber", "series.business.series", "series.business.nextNumber", "token"];

/** After the server refuses fields, focus goes to the first one in page order: the formats are the server's, so the form's own submit never finds them. */
function focusFirstOf(fields: readonly string[]) {
  const first = fieldOrder.find((name) => fields.includes(name));
  if (!first) return;
  setTimeout(() => {
    const target = first === "issuer.districtCode" ? document.getElementById("issuer.districtCode-field")?.querySelector<HTMLElement>("button, input") : document.getElementById(first);
    target?.focus();
  }, 0);
}

function errorCount(errors: FieldErrors<FiscalProfileFormValues>): number {
  const find = (node: unknown): number => !node || typeof node !== "object" ? 0 : "message" in node || "type" in node ? 1 : Object.values(node).reduce<number>((sum, child) => sum + find(child), 0);
  return find(errors);
}

export function InvoicingSettingsForm({ profile: loaded }: Readonly<{ profile: Profile }>) {
  const { t } = useTranslation();
  const fetcher = useFetcher<SaveAnswer>();
  // The re-read of a save without answer asks this route alone: reloading every loader would fail too, offline, and take the whole page down.
  const reread = useFetcher<FiscalProfileResponse | Readonly<{ reloadFailed: true }>>();
  const { pathname } = useLocation();
  const rereadProfile = reread.data && !("reloadFailed" in reread.data) ? reread.data.profile : undefined;
  // The profile as last known: what the route loaded, or what the re-read of a doubtful save found.
  const [profile, setProfile] = useState(loaded);
  const [seenLoaded, setSeenLoaded] = useState(loaded);
  const [seenReread, setSeenReread] = useState<unknown>(undefined);
  if (loaded !== seenLoaded) { setSeenLoaded(loaded); setProfile(loaded); }
  const tokenSaved = profile?.tokenSaved === true;
  // Cambiar token opens the field; Cancelar, or a save that turns out saved, closes it. A later save never reopens it.
  const [tokenOpen, setTokenOpen] = useState(false);
  const [sent, setSent] = useState<SaveFiscalProfileRequest | null>(null);
  const resolver = useMemo(() => zodResolver(fiscalProfileFormSchema(!tokenSaved)), [tokenSaved]);
  const form = useForm<FiscalProfileFormValues>({ resolver: resolver as never, defaultValues: valuesOf(profile) });
  const { register, handleSubmit, setValue, getValues, reset, setError, control, formState: { errors, isDirty, submitCount } } = form;
  const district = useWatch({ control, name: "issuer.districtCode" });
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  // A save without answer is settled once the profile has been read again after that answer (a new read result, whatever it holds).
  const [followed, setFollowed] = useState(answer);
  const [rereadBefore, setRereadBefore] = useState(reread.data);
  if (answer !== followed) { setFollowed(answer); setRereadBefore(reread.data); }
  const inDoubt = answer !== undefined && "error" in answer && answer.error === "in_doubt";
  const settled = inDoubt && reread.state === "idle" && reread.data !== undefined && reread.data !== rereadBefore;
  // A re-read that failed proves nothing: the save stays unconfirmed, with the form as typed.
  const savedFound = settled && rereadProfile !== undefined && sent !== null && sameProfile(rereadProfile, sent);
  const saved = (answer !== undefined && "saved" in answer) || savedFound;
  if (settled && rereadProfile !== undefined && reread.data !== seenReread) { setSeenReread(reread.data); setProfile(rereadProfile); }
  const failed = (answer !== undefined && "error" in answer && (answer.error === "save_failed" || answer.error === "token_required")) || (settled && !saved);
  const verifying = inDoubt && !settled;
  // Closed when an answer first turns out saved (adjusting state while rendering, once per answer).
  const [closedFor, setClosedFor] = useState<unknown>(undefined);
  if (saved && closedFor !== answer) { setClosedFor(answer); setTokenOpen(false); }
  const busy = fetcher.state !== "idle" || verifying;
  const blocker = useBlocker(isDirty && !busy);

  // Each answer is acted on once, whatever re-renders follow it.
  const handled = useRef<unknown>(undefined);
  useEffect(() => {
    if (!answer || handled.current === answer) return;
    handled.current = answer;
    if ("saved" in answer) { reset({ ...getValues(), token: "" }); }
    else if (answer.error === "invalid") {
      for (const issue of answer.issues) setError(issue.field as FieldName, { type: "server", message: issue.rule === "not_above_last_used" ? `not_above_last_used:${issue.lastUsed}` : issue.rule });
      focusFirstOf(answer.issues.map((issue) => issue.field));
    }
    else if (answer.error === "in_doubt") reread.load(pathname);
  }, [answer, getValues, reset, reread, pathname, setError]);
  // A save without answer that turns out saved leaves the form as the stored profile.
  useEffect(() => { if (savedFound && rereadProfile) reset({ ...valuesOf(rereadProfile), token: "" }); }, [savedFound, rereadProfile, reset]);

  // The error texts are chosen by field and rule, so their keys are built at run time.
  const tr = t as unknown as (key: string, options?: Record<string, unknown>) => string;
  const text = (field: string, message: string | undefined) => {
    if (!message) return undefined;
    if (message.startsWith("not_above_last_used:")) {
      const series = getValues(field.startsWith("series.consumer") ? "series.consumer.series" : "series.business.series").trim().toUpperCase();
      return tr("invoicingSettings.errors.notAboveLastUsed", { lastUsed: message.split(":")[1], series });
    }
    return tr(message === "required" ? "invoicingSettings.errors.required" : `invoicingSettings.errors.${errorKeys[field] ?? "required"}`);
  };
  const invalidField = (name: FieldName) => {
    const node = name.split(".").reduce<unknown>((current, key) => (current as Record<string, unknown> | undefined)?.[key], errors) as { message?: string } | undefined;
    return node?.message ? { message: text(name, node.message), id: `${name}-error` } : null;
  };
  const input = (name: Exclude<FieldName, "issuer.districtCode" | "token">, label: string, extra: Partial<React.ComponentProps<"input">> = {}) => {
    const error = invalidField(name);
    return <Field data-invalid={!!error}><FieldLabel htmlFor={name}>{label}</FieldLabel>
      <Input id={name} {...register(name)} aria-invalid={!!error} aria-describedby={error?.id} {...extra} />
      {error && <FieldError id={error.id}>{error.message}</FieldError>}</Field>;
  };

  // The resolver validates; what is sent is what was typed (the server parses it again), not the resolver's normalized output.
  function submit() {
    const request = toSaveRequest(getValues(), { tokenSaved });
    setSent(request);
    void fetcher.submit(request, { method: "post", encType: "application/json" });
  }
  const tokenError = invalidField("token");
  const districtError = invalidField("issuer.districtCode");
  const failedCount = errorCount(errors);
  const showTokenField = !tokenSaved || tokenOpen;
  const tokenText = answer && "error" in answer && answer.error === "token_required" ? "invoicingSettings.tokenRequired" : "invoicingSettings.saveFailed";
  const stateLine = profile ? <><p>{t("invoicingSettings.ready")}</p><p className="text-sm text-muted-foreground">{t("invoicingSettings.readyHint")}</p></> : <p>{t("invoicingSettings.neverConfigured")}</p>;

  return <form noValidate onSubmit={(event) => void handleSubmit(submit)(event)} className="flex flex-col gap-5" aria-busy={busy}>
    <Alert variant={profile ? "success" : "default"}><AlertDescription>{stateLine}</AlertDescription></Alert>
    <Card><CardHeader><CardTitle>{t("invoicingSettings.business")}</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {input("issuer.taxId", t("invoicingSettings.taxId"), { inputMode: "numeric", maxLength: 11 })}
          {input("issuer.legalName", t("invoicingSettings.legalName"), { maxLength: 200 })}
          {input("issuer.tradeName", t("invoicingSettings.tradeName"), { maxLength: 200 })}
          {input("issuer.address", t("invoicingSettings.address"), { maxLength: 200 })}
        </div>
        <div id="issuer.districtCode-field"><PeruDistrictSelect title={t("invoicingSettings.addressTitle")} value={(district || null) as PeruDistrictCode | null} invalid={!!districtError}
          onChange={(code) => { setValue("issuer.districtCode", code ?? "", { shouldDirty: true, shouldValidate: submitCount > 0 }); }} /></div>
        {districtError && <FieldError id={districtError.id}>{districtError.message}</FieldError>}
        <div className="sm:max-w-xs">{input("issuer.establishmentCode", t("invoicingSettings.establishmentCode"), { inputMode: "numeric", maxLength: 4 })}
          <FieldDescription>{t("invoicingSettings.establishmentHint")}</FieldDescription></div>
      </CardContent></Card>
    <Card><CardHeader><CardTitle>{t("invoicingSettings.seriesCard")}</CardTitle><CardDescription>{t("invoicingSettings.seriesHint")}</CardDescription></CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {input("series.consumer.series", t("invoicingSettings.consumerSeries"), { placeholder: "B001", maxLength: 4 })}
        {input("series.consumer.nextNumber", t("invoicingSettings.nextNumber"), { placeholder: "1", inputMode: "numeric" })}
        {input("series.business.series", t("invoicingSettings.businessSeries"), { placeholder: "F001", maxLength: 4 })}
        {input("series.business.nextNumber", t("invoicingSettings.nextNumber"), { placeholder: "1", inputMode: "numeric" })}
      </CardContent></Card>
    <Card><CardHeader><CardTitle>{t("invoicingSettings.connection")}</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        {showTokenField ? <Field data-invalid={!!tokenError}><FieldLabel htmlFor="token">{tokenSaved ? t("invoicingSettings.newToken") : t("invoicingSettings.token")}</FieldLabel>
          <Input id="token" type="password" autoComplete="new-password" autoCapitalize="off" spellCheck={false} {...register("token")} aria-invalid={!!tokenError} aria-describedby={tokenError?.id ?? "token-hint"} />
          {tokenError ? <FieldError id={tokenError.id}>{tokenError.message}</FieldError> : <FieldDescription id="token-hint">{t("invoicingSettings.tokenHint")}</FieldDescription>}
          {tokenSaved && <Button type="button" variant="outline" className="self-start" onClick={() => { setTokenOpen(false); setValue("token", "", { shouldDirty: false }); }}>{t("invoicingSettings.cancelToken")}</Button>}
        </Field>
          : <div className="flex flex-wrap items-center gap-3"><span>{t("invoicingSettings.tokenSaved")}</span>
            <Button type="button" variant="outline" onClick={() => setTokenOpen(true)}>{t("invoicingSettings.changeToken")}</Button></div>}
      </CardContent></Card>
    {submitCount > 0 && failedCount > 0 && <Alert variant="destructive" role="alert"><AlertDescription>{t("invoicingSettings.notSaved", { count: failedCount })}</AlertDescription></Alert>}
    {verifying && <Alert role="status"><AlertDescription>{t("invoicingSettings.inDoubt")}</AlertDescription></Alert>}
    {saved && <Alert variant="success" role="status" aria-live="polite"><AlertDescription>{t("invoicingSettings.saved")}</AlertDescription></Alert>}
    {failed && <Alert variant="destructive" role="alert"><AlertDescription>{t(tokenText)}</AlertDescription></Alert>}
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
