import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { data, useFetcher, useLoaderData, useRouteError, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { orderClosingSettingsSchema, type OrderClosingSettings } from "@shared/contracts/order-closing";
import type { CompanyId, UserId } from "@shared/identity";
import { useClientReady } from "@core/app/use-client-ready";
import { privateUserContext } from "@core/app/private-user-context";
import { requireActionPermission, requirePagePermission } from "@core/app/page-access";
import { requestJson } from "@core/app/lib/request";
import { accessRefusalKeys, refusalOf } from "@core/app/lib/access-refusal";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { ErrorState } from "@core/app/components/ui/error-state";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@core/app/components/ui/field";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";
import { SuccessToast } from "@core/app/components/ui/toast";
import { useUnsavedChangesGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";
import { orders } from "@core/src/features/orders/composition";
import { orderClosings, type OrderClosing } from "@core/src/features/orders/domain/order-closing";

/** The pause before the next try to read what an unanswered save left (initial value, adjustable). */
const rereadPauseMs = 3000;

function accessOf(context: LoaderFunctionArgs["context"]) {
  const access = context.get(privateUserContext);
  return { companyId: access.company.id as CompanyId, userId: access.user.id as UserId };
}

const settingsOf = (closing: OrderClosing): OrderClosingSettings => ({ version: 1, closing });

export async function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "settings.manage");
  const result = await orders.getClosing(accessOf(context));
  if (!result.success) throw new Response("Order closing unavailable", { status: result.error.code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500 });
  return settingsOf(result.data);
}

export async function action({ context, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "settings.manage");
  const input = orderClosingSettingsSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return { error: "save_failed" as const };
  const result = await orders.changeClosing({ closing: input.data.closing }, accessOf(context));
  return result.success ? { saved: settingsOf(result.data.closing) } : { error: "save_failed" as const };
}

// A lost response is in doubt, not failed: the save may have been applied. Redirects and refusals keep their usual handling.
export async function clientAction({ serverAction }: ClientActionFunctionArgs) {
  // Asked before the call: once a request leaves, the save may be applied.
  if (navigator.onLine === false) return data({ error: "save_failed" as const }, { status: lostResponseStatus });
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if (!lostResponse(cause)) throw cause;
    return data({ error: "in_doubt" as const }, { status: lostResponseStatus });
  }
}

export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult: unknown; defaultShouldRevalidate: boolean }) {
  return actionResult && typeof actionResult === "object" && "error" in actionResult ? false : defaultShouldRevalidate;
}

type Phase = "idle" | "saving" | "in_doubt";

/** What core holds, and the one save under way: an unanswered one blocks the controls until the stored value is read. */
function useOrderClosing(loaded: OrderClosing, onSaved: () => void) {
  const fetcher = useFetcher<typeof clientAction>();
  const [stored, setStored] = useState(loaded);
  const [sent, setSent] = useState<OrderClosing | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [failed, setFailed] = useState(false);
  // Each save reads under its own key, so an earlier read never answers for a later one.
  const [save, setSave] = useState(0);
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  const [handled, setHandled] = useState(answer);
  const reread = useQuery({
    queryKey: ["order-closing", save],
    queryFn: ({ signal }) => requestJson("/api/order-closing", orderClosingSettingsSchema, { signal }),
    enabled: phase === "in_doubt",
    // A refusal of access answers the same every time; anything else is tried again.
    retry: (_failures, error) => !refusalOf(error),
    retryDelay: rereadPauseMs,
    gcTime: 0,
  });

  const conclude = (chosen: OrderClosing, read: OrderClosing) => {
    setStored(read);
    setPhase("idle");
    if (read === chosen) onSaved();
    else setFailed(true);
  };

  // State that follows a new answer is set while rendering, before anything of the old one is shown.
  if (answer && answer !== handled && sent) {
    setHandled(answer);
    if ("saved" in answer && answer.saved) conclude(sent, answer.saved.closing);
    else if ("error" in answer && answer.error === "in_doubt") setPhase("in_doubt");
    else { setPhase("idle"); setFailed(true); }
  }
  if (phase === "in_doubt" && sent && reread.data) conclude(sent, reread.data.closing);

  const change = (closing: OrderClosing) => {
    setSent(closing);
    setSave((current) => current + 1);
    setPhase("saving");
    setFailed(false);
    void fetcher.submit(settingsOf(closing), { method: "post", encType: "application/json" });
  };

  return { stored, phase, failed, change, refusal: phase === "in_doubt" ? refusalOf(reread.error) : null, verifyAgain: () => void reread.refetch() };
}

function ClosingForm({ loaded }: Readonly<{ loaded: OrderClosing }>) {
  const { t } = useTranslation();
  const ready = useClientReady();
  // Without a choice of the person the group shows the stored one, which another administrator may change.
  const [picked, setPicked] = useState<OrderClosing | null>(null);
  const [toast, setToast] = useState<number | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const { stored, phase, failed, change, refusal, verifyAgain } = useOrderClosing(loaded, () => {
    setPicked(null);
    setToast((current) => (current ?? 0) + 1);
  });
  const chosen = picked ?? stored;
  const dirty = chosen !== stored;
  const busy = !ready || phase !== "idle";
  const guard = useUnsavedChangesGuard({ dirty });
  // The button was disabled while saving, which drops the focus: after an error it goes back to it.
  useEffect(() => { if (failed) saveButton.current?.focus(); }, [failed]);

  return <>
    <Card><CardContent className="py-4">
      <form noValidate className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (!busy && dirty) change(chosen); }}>
        <Field>
          <FieldTitle id="closing-question">{t("orderClosing.question")}</FieldTitle>
          <RadioGroup aria-labelledby="closing-question" value={chosen} disabled={busy} onValueChange={(value) => setPicked(value as OrderClosing)}>
            {orderClosings.map((closing) => <Field key={closing} orientation="horizontal" className="items-start">
              <RadioGroupItem id={`closing-${closing}`} value={closing} className="mt-0.5" aria-describedby={`closing-${closing}-description`} />
              <FieldContent>
                <FieldLabel htmlFor={`closing-${closing}`}>{t(`orderClosing.options.${closing}.label`)}</FieldLabel>
                <FieldDescription id={`closing-${closing}-description`}>{t(`orderClosing.options.${closing}.description`)}</FieldDescription>
              </FieldContent>
            </Field>)}
          </RadioGroup>
          {chosen === "dispatch" && <FieldDescription>{t("orderClosing.dispatchNote")}</FieldDescription>}
        </Field>
        <Button ref={saveButton} type="submit" className="self-start max-md:min-h-touch" disabled={busy || !dirty}>{t("orderClosing.save")}</Button>
      </form>
    </CardContent></Card>
    {phase === "in_doubt" && !refusal && <FieldDescription role="status">{t("orderClosing.inDoubt")}</FieldDescription>}
    {refusal && <Alert variant="destructive"><AlertDescription>{t(accessRefusalKeys[refusal])}</AlertDescription></Alert>}
    {refusal === "signed_out" && <Button variant="outline" className="self-start max-md:min-h-touch" onClick={verifyAgain}>{t("orderClosing.retry")}</Button>}
    {failed && <Alert variant="destructive"><AlertDescription>{t("orderClosing.saveFailed")}</AlertDescription></Alert>}
    <Dialog open={guard.blocked} onOpenChange={(open) => { if (!open) guard.stay(); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("orderClosing.leave")}</DialogTitle></DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={guard.leave}>{t("orderClosing.discard")}</Button>
          <Button onClick={guard.stay}>{t("orderClosing.stay")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {toast !== null && <SuccessToast key={toast} open onOpenChange={(open) => { if (!open) setToast(null); }}>{t("orderClosing.saved")}</SuccessToast>}
  </>;
}

export default function OrderClosingSettingsPage() {
  const { t } = useTranslation();
  const settings = useLoaderData<typeof loader>();
  return <PageContainer width="form" className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("orderClosing.title")}</PageHeader.Title>
      <PageHeader.Description>{t("orderClosing.description")}</PageHeader.Description></PageHeader.Heading></PageHeader>
    <ClosingForm loaded={settings.closing} />
  </PageContainer>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("orderClosing.loadFailed")} action={<Button asChild variant="outline"><a href="">{t("orderClosing.retry")}</a></Button>} />;
}
