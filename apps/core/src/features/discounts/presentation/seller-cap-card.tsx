import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiErrorResponseSchema } from "@shared/contracts/registration";
import { Button } from "@core/app/components/ui/button";
import { Card } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { SuccessToast } from "@core/app/components/ui/toast";
import { inDoubt, jsonBody, requestJson, RequestError } from "@core/app/lib/request";
import { parseSellerCapPercent, type SellerCap } from "@core/src/features/discounts/domain/seller-cap";
import { typedNumber } from "@core/src/features/discounts/presentation/discount-model";
import { sellerCapSchema } from "@core/src/features/discounts/presentation/seller-cap-schemas";
import { checkRetryMs } from "@core/src/features/discounts/presentation/use-check";

const url = "/api/discounts/seller-cap";
const capKey = ["seller-cap"];
// Not under `capKey`, whose queries are cancelled by prefix.
const checkKey = ["seller-cap-check"];
const capRead = { queryFn: ({ signal }: Readonly<{ signal: AbortSignal }>) => requestJson(url, sellerCapSchema, { signal }) } as const;

/** What the sellers may give, next to the people it applies to. It loads and fails apart from them. */
export function SellerCapCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const cap = useQuery({ queryKey: capKey, ...capRead });
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  async function take(next: SellerCap) {
    // A read still on its way would bring back what was there before.
    await queryClient.cancelQueries({ queryKey: capKey });
    queryClient.setQueryData(capKey, next);
    setEditing(false);
  }

  return <>
    <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:p-5">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="text-lg font-semibold">{t("discounts.cap.title")}</h2>
        {cap.data ? <p className="text-sm text-muted-foreground">{cap.data.percent === null ? t("discounts.cap.none") : t("discounts.cap.limit", { percent: cap.data.percent })}</p>
          : cap.isError && !cap.isFetching ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">{t("discounts.cap.loadError")}
            <Button type="button" variant="outline" className="min-h-touch" onClick={() => void cap.refetch()}>{t("discounts.retry")}</Button></div>
          : <div role="status" aria-label={t("discounts.cap.title")}><Skeleton className="h-5 w-full max-w-md" /></div>}
      </div>
      {cap.data && <Button type="button" variant="outline" className="min-h-touch self-start sm:self-center" onClick={() => { setSaved(false); setEditing(true); }}>{t("discounts.cap.change")}</Button>}
      {editing && cap.data && <CapDialog cap={cap.data} onClose={() => setEditing(false)}
        onSaved={(next) => { void take(next).then(() => setSaved(true)); }} onVerified={(next) => void take(next)} />}
    </Card>
    {/* Outside the card: the toast's region would take a place in its row. */}
    <SuccessToast open={saved} onOpenChange={setSaved}>{t("discounts.toasts.cap")}</SuccessToast>
  </>;
}

type Problem = "invalid" | "notSaved" | "changed" | "reloadFailed";

/** What a refused save says: nothing was stored. */
function problemOf(error: unknown): Problem {
  const body = apiErrorResponseSchema.safeParse((error as RequestError).body);
  if (!body.success) return "notSaved";
  return body.data.code === "INVALID_INPUT" ? "invalid" : body.data.code === "DISCOUNT_CHANGED" ? "changed" : "notSaved";
}

const textOf = (cap: SellerCap) => cap.percent === null ? "" : String(cap.percent);

function CapDialog({ cap, onClose, onSaved, onVerified }: Readonly<{
  cap: SellerCap; onClose: () => void; onSaved: (cap: SellerCap) => void; onVerified: (cap: SellerCap) => void;
}>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [text, setText] = useState(() => textOf(cap));
  const [version, setVersion] = useState(cap.version);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [reloading, setReloading] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const save = useMutation({ mutationFn: (next: SellerCap) => requestJson(url, sellerCapSchema, jsonBody("PUT", next)) });
  const busy = save.isPending || verifying;

  /** A lost answer: asks what core has, again every few seconds until it answers. */
  async function verify() {
    setVerifying(true);
    try {
      const stored = await queryClient.fetchQuery({ queryKey: checkKey, ...capRead, staleTime: 0, retry: () => mounted.current, retryDelay: checkRetryMs });
      if (mounted.current) onVerified(stored);
    } catch {
      // Only rejects once the card left the page.
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    const percent = text.trim() === "" ? null : typedNumber(text);
    if (!parseSellerCapPercent(percent).success) { setProblem("invalid"); return; }
    save.mutate({ percent, version }, {
      onSuccess: onSaved,
      onError: (error) => { if (inDoubt(error)) void verify(); else setProblem(problemOf(error)); },
    });
  }

  async function reload() {
    setReloading(true);
    try {
      const current = await queryClient.fetchQuery({ queryKey: capKey, ...capRead, staleTime: 0 });
      setText(textOf(current));
      setVersion(current.version);
      setProblem(null);
    } catch {
      setProblem("reloadFailed");
    }
    setReloading(false);
  }

  // Still behind what core has: only a reload brings the current version.
  const stale = problem === "changed" || problem === "reloadFailed";
  const message = problem === null ? null : problem === "invalid" ? t("discounts.cap.invalid") : problem === "changed" ? t("discounts.cap.changed")
    : problem === "reloadFailed" ? t("discounts.cap.reloadError") : t("discounts.notSaved");

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent closeLabel={t("discounts.cap.close")} aria-describedby={undefined}>
      <DialogHeader className="pr-10"><DialogTitle>{t("discounts.cap.title")}</DialogTitle></DialogHeader>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field data-invalid={Boolean(message)}>
          <FieldLabel htmlFor="seller-cap">{t("discounts.cap.label")}</FieldLabel>
          <Input id="seller-cap" inputMode="numeric" autoComplete="off" value={text} disabled={busy}
            onChange={(event) => { setText(event.target.value); if (!stale) setProblem(null); }}
            aria-invalid={problem === "invalid" || undefined} aria-describedby="seller-cap-hint" />
          <FieldDescription id="seller-cap-hint">{t("discounts.cap.hint")}</FieldDescription>
          {message && <FieldError>{message}</FieldError>}
        </Field>
        {verifying && <p role="status" className="text-sm text-muted-foreground">{t("discounts.verifying")}</p>}
        {stale && <Button type="button" variant="outline" className="min-h-touch self-start" disabled={reloading} onClick={() => void reload()}>{t("discounts.reload")}</Button>}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-touch" disabled={busy} onClick={onClose}>{t("discounts.cap.cancel")}</Button>
          <Button type="submit" className="min-h-touch" disabled={busy || reloading}>{busy ? t("discounts.cap.saving") : t("discounts.cap.save")}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
