import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  data, Link, useBlocker, useFetcher, useLoaderData, useLocation, useRouteError,
  type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs,
} from "react-router";
import {
  changeReplySettingsRequestSchema, replySettingsResponseSchema, type ChangeReplySettingsRequest, type ReplySettingsResponse,
} from "@shared/contracts/automatic-replies";
import type { CompanyId, UserId } from "@shared/identity";
import { pauseInputOf, pauseMinutesOf, type PauseInput, type PauseUnit } from "@shared/reply-pause";
import { useClientReady } from "@core/app/use-client-ready";
import { localizedPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { requireActionPermission, requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { requestJson } from "@core/app/lib/request";
import { accessRefusalKeys, refusalOf } from "@core/app/lib/access-refusal";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { catalogPublicationAnchor } from "@core/app/components/store-appearance-editor-actions";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { ErrorState } from "@core/app/components/ui/error-state";
import { FieldDescription, FieldError } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { Switch } from "@core/app/components/ui/switch";
import { SuccessToast } from "@core/app/components/ui/toast";
import { automaticRepliesFeature } from "@core/src/features/business-features/composition";
import { replySettings } from "@core/src/features/automatic-replies/composition";
import { toReplySettingsResponse } from "@core/src/features/automatic-replies/presentation/settings-response";

/** The pause before the next try to read what an unanswered save left (initial value, adjustable). */
const rereadPauseMs = 3000;

function accessOf(context: LoaderFunctionArgs["context"]) {
  const access = context.get(privateUserContext);
  return { companyId: access.company.id as CompanyId, userId: access.user.id as UserId };
}

export async function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "settings.manage");
  requirePageFeature(context, automaticRepliesFeature);
  const result = await replySettings.get(accessOf(context));
  if (!result.success) throw new Response("Reply settings unavailable", { status: result.error.code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500 });
  return toReplySettingsResponse(result.data);
}

export async function action({ context, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "settings.manage");
  requirePageFeature(context, automaticRepliesFeature);
  const input = changeReplySettingsRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return { error: "save_failed" as const, current: null };
  const access = accessOf(context);
  const result = await replySettings.change(input.data.change, access);
  if (result.success) return { saved: toReplySettingsResponse(result.data) };
  // A refusal means the screen is behind: it gets what core reads now.
  const current = await replySettings.get(access);
  return { error: "save_failed" as const, current: current.success ? toReplySettingsResponse(current.data) : null };
}

// A lost response is in doubt, not failed: the save may have been applied. Redirects and refusals keep their usual handling.
export async function clientAction({ serverAction }: ClientActionFunctionArgs) {
  // Asked before the call: once a request leaves, the save may be applied.
  if (navigator.onLine === false) return data({ error: "save_failed" as const, current: null }, { status: lostResponseStatus });
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if (!lostResponse(cause)) throw cause;
    return data({ error: "in_doubt" as const }, { status: lostResponseStatus });
  }
}

export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult: unknown; defaultShouldRevalidate: boolean }) {
  return actionResult && typeof actionResult === "object" && "error" in actionResult ? false : defaultShouldRevalidate;
}

type Change = ChangeReplySettingsRequest["change"];
type Phase = "idle" | "saving" | "in_doubt";

const applied = (change: Change, settings: ReplySettingsResponse) =>
  change.kind === "switch" ? settings.on === change.on : settings.pauseMinutes === change.minutes;

/** What core holds, and the one save under way: an unanswered one blocks the controls until the state is read. */
function useReplySettings(loaded: ReplySettingsResponse, onSaved: (change: Change, settings: ReplySettingsResponse) => void) {
  const fetcher = useFetcher<typeof clientAction>();
  const [settings, setSettings] = useState(loaded);
  const [sent, setSent] = useState<Change | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [failed, setFailed] = useState(false);
  // Each save reads under its own key, so an earlier read never answers for a later one.
  const [save, setSave] = useState(0);
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  const [handled, setHandled] = useState(answer);
  const reread = useQuery({
    queryKey: ["reply-settings", save],
    queryFn: ({ signal }) => requestJson("/api/automatic-replies/settings", replySettingsResponseSchema, { signal }),
    enabled: phase === "in_doubt",
    // A refusal of access answers the same every time; anything else is tried again.
    retry: (_failures, error) => !refusalOf(error),
    retryDelay: rereadPauseMs,
    gcTime: 0,
  });

  const conclude = (change: Change, read: ReplySettingsResponse) => {
    setSettings(read);
    setPhase("idle");
    if (applied(change, read)) onSaved(change, read);
    else setFailed(true);
  };

  // State that follows a new answer is set while rendering, before anything of the old one is shown.
  if (answer && answer !== handled && sent) {
    setHandled(answer);
    if ("saved" in answer && answer.saved) conclude(sent, answer.saved);
    else if (answer.error === "in_doubt") setPhase("in_doubt");
    else {
      if ("current" in answer && answer.current) setSettings(answer.current);
      setPhase("idle");
      setFailed(true);
    }
  }
  const read = reread.data;
  if (phase === "in_doubt" && sent && read) conclude(sent, read);

  const change = (next: Change) => {
    setSent(next);
    setSave((current) => current + 1);
    setPhase("saving");
    setFailed(false);
    void fetcher.submit({ version: 1, change: next }, { method: "post", encType: "application/json" });
  };

  return { settings, phase, failed, sending: phase === "idle" ? null : sent, change,
    refusal: phase === "in_doubt" ? refusalOf(reread.error) : null, verifyAgain: () => void reread.refetch() };
}

const switchText = ({ on, availability }: ReplySettingsResponse) =>
  availability === "not_connected" ? (on ? "onNotConnected" : "notConnected")
    : on ? "on" : availability === "store_link_required" ? "linkRequired" : "off";

function SettingsForm({ loaded }: Readonly<{ loaded: ReplySettingsResponse }>) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const ready = useClientReady();
  // Without a typed value the field shows the stored one, which another person may change.
  const [typed, setTyped] = useState<PauseInput | null>(null);
  const [outOfRange, setOutOfRange] = useState(false);
  const [toast, setToast] = useState<number | null>(null);
  const { settings, phase, failed, sending, change, refusal, verifyAgain } = useReplySettings(loaded, (saved) => {
    if (saved.kind === "pause") setTyped(null);
    setToast((current) => (current ?? 0) + 1);
  });

  const stored = pauseInputOf(settings.pauseMinutes);
  const pause = typed ?? stored;
  const dirty = pause.value !== stored.value || pause.unit !== stored.unit;
  const busy = !ready || phase !== "idle";
  // A switch that is on can always be turned off.
  const switchLocked = busy || (!settings.on && settings.availability !== "available");
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const units = [{ value: "minutes", label: t("automaticReplies.minutes") }, { value: "hours", label: t("automaticReplies.hours") }];
  const edit = (next: PauseInput) => { setTyped(next); setOutOfRange(false); };

  return <>
    <Card><CardContent className="flex flex-col gap-4 py-4">
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label htmlFor="replies-switch" className="font-semibold">{t("automaticReplies.title")}</label>
          <p id="replies-switch-state" className="text-sm text-muted-foreground">{t(`automaticReplies.${switchText(settings)}`)}</p>
        </div>
        <Switch id="replies-switch" aria-describedby="replies-switch-state" disabled={switchLocked}
          checked={sending?.kind === "switch" ? sending.on : settings.on} onCheckedChange={(on) => change({ kind: "switch", on })} />
      </div>
      {!settings.on && settings.availability === "store_link_required" && <Button asChild variant="outline" className="self-start max-md:min-h-touch">
        <Link to={`${localizedPath(pathname, "/settings/store-appearance")}#${catalogPublicationAnchor}`}>{t("automaticReplies.goToAppearance")}</Link>
      </Button>}
    </CardContent></Card>
    <Card><CardContent className="py-4">
      <form noValidate className="flex flex-col gap-4" onSubmit={(event) => {
        event.preventDefault();
        const minutes = pauseMinutesOf(pause);
        if (minutes === null) { setOutOfRange(true); return; }
        change({ kind: "pause", minutes });
      }}>
        {/* No Field around the pair: it would give the select the label of the pause too. */}
        <div className="flex flex-col gap-2">
          <label htmlFor="replies-pause" className="text-sm font-medium">{t("automaticReplies.pause")}</label>
          <div className="flex gap-3">
            <Input id="replies-pause" inputMode="numeric" className="w-24" disabled={busy} value={pause.value} aria-invalid={outOfRange}
              aria-describedby={outOfRange ? "replies-pause-error" : undefined} onChange={(event) => edit({ ...pause, value: event.target.value })} />
            <Select items={units} value={pause.unit} disabled={busy} onValueChange={(unit) => edit({ ...pause, unit: unit as PauseUnit })}>
              <SelectTrigger aria-label={t("automaticReplies.unit")} className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>{units.map((unit) => <SelectItem key={unit.value} value={unit.value}>{unit.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {outOfRange && <FieldError id="replies-pause-error">{t("automaticReplies.outOfRange")}</FieldError>}
        </div>
        <Button type="submit" className="self-start max-md:min-h-touch" disabled={busy || !dirty}>{t("automaticReplies.save")}</Button>
      </form>
    </CardContent></Card>
    {phase === "in_doubt" && !refusal && <FieldDescription role="status">{t("automaticReplies.inDoubt")}</FieldDescription>}
    {refusal && <Alert variant="destructive"><AlertDescription>{t(accessRefusalKeys[refusal])}</AlertDescription></Alert>}
    {refusal === "signed_out" && <Button variant="outline" className="self-start max-md:min-h-touch" onClick={verifyAgain}>{t("automaticReplies.retry")}</Button>}
    {failed && <Alert variant="destructive"><AlertDescription>{t("automaticReplies.saveFailed")}</AlertDescription></Alert>}
    <Dialog open={blocker.state === "blocked"} onOpenChange={(open) => { if (!open) blocker.reset?.(); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("automaticReplies.leave")}</DialogTitle></DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => blocker.proceed?.()}>{t("automaticReplies.discard")}</Button>
          <Button onClick={() => blocker.reset?.()}>{t("automaticReplies.stay")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {toast !== null && <SuccessToast key={toast} open onOpenChange={(open) => { if (!open) setToast(null); }}>{t("automaticReplies.saved")}</SuccessToast>}
  </>;
}

export default function AutomaticReplies() {
  const { t } = useTranslation();
  const settings = useLoaderData<typeof loader>();
  return <PageContainer width="form" className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("automaticReplies.title")}</PageHeader.Title></PageHeader.Heading></PageHeader>
    <SettingsForm loaded={settings} />
  </PageContainer>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("automaticReplies.loadFailed")}
    action={<Button asChild variant="outline"><a href="">{t("automaticReplies.retry")}</a></Button>} />;
}
