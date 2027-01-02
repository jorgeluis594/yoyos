import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  data, Link, useBlocker, useFetcher, useLoaderData, useLocation, useRouteError,
  type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs,
} from "react-router";
import {
  changeReplySettingsRequestSchema, replyMessageCountResponseSchema, replySettingsResponseSchema, type ChangeReplySettingsRequest,
  type ReplyMode, type ReplySettingsResponse,
} from "@shared/contracts/automatic-replies";
import type { CompanyId, UserId } from "@shared/identity";
import { parseKeyword, type KeywordError } from "@shared/reply-keyword";
import { pauseInputOf, pauseMinutesOf, type PauseInput, type PauseUnit } from "@shared/reply-pause";
import { useClientReady } from "@core/app/use-client-ready";
import { localizedPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { requireActionPermission, requirePagePermission } from "@core/app/page-access";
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
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { SuccessToast } from "@core/app/components/ui/toast";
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
  const result = await replySettings.get(accessOf(context));
  if (!result.success) throw new Response("Reply settings unavailable", { status: result.error.code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500 });
  return toReplySettingsResponse(result.data);
}

export async function action({ context, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "settings.manage");
  const input = changeReplySettingsRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return { error: "save_failed" as const, current: null };
  const access = accessOf(context);
  const result = await replySettings.change(input.data.change, access);
  if (result.success) return { saved: toReplySettingsResponse(result.data) };
  // A refusal means the screen is behind: it gets what core reads now.
  const current = await replySettings.get(access);
  return { error: result.error.code === "FEATURE_OFF" ? "feature_off" as const : "save_failed" as const,
    current: current.success ? toReplySettingsResponse(current.data) : null };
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
  change.kind === "mode" ? settings.mode === change.mode
    : change.kind === "keyword" ? settings.keyword === change.keyword : settings.pauseMinutes === change.minutes;

/** What core holds, and the one save under way: an unanswered one blocks the controls until the state is read. */
function useReplySettings(loaded: ReplySettingsResponse, onSaved: (change: Change, settings: ReplySettingsResponse) => void) {
  const fetcher = useFetcher<typeof clientAction>();
  const [settings, setSettings] = useState(loaded);
  const [sent, setSent] = useState<Change | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [failed, setFailed] = useState(false);
  // «Atiende solo» was taken from the business while the screen showed it.
  const [featureOff, setFeatureOff] = useState(false);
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
      if (answer.error === "feature_off") setFeatureOff(true);
      else setFailed(true);
    }
  }
  const read = reread.data;
  if (phase === "in_doubt" && sent && read) conclude(sent, read);

  const change = (next: Change) => {
    setSent(next);
    setSave((current) => current + 1);
    setPhase("saving");
    setFailed(false);
    setFeatureOff(false);
    void fetcher.submit({ version: 1, change: next }, { method: "post", encType: "application/json" });
  };

  return { settings, phase, failed, featureOff, sending: phase === "idle" ? null : sent, change,
    refusal: phase === "in_doubt" ? refusalOf(reread.error) : null, verifyAgain: () => void reread.refetch() };
}

const modes = [{ mode: "off", label: "off" }, { mode: "takes_order", label: "takesOrder" }, { mode: "attends", label: "attends" }] as const;

/** Why an option cannot be chosen, or, for the one in force, that its number is gone. «Apagado» never has a reason. */
function reasonOf(mode: ReplyMode, settings: ReplySettingsResponse) {
  if (mode === "off") return null;
  const availability = settings.modes[mode];
  if (availability === undefined || availability === "available") return null;
  if (availability === "store_link_required") return mode === settings.mode ? null : "linkRequired";
  return availability === "disconnected" && mode === settings.mode ? "disconnected" : "notConnected";
}

/**
 * The three options, each with its reason under its name. It applies when chosen with click, touch, Space or Enter:
 * the arrows only move the focus. While it saves the options stay focusable, so the focus is not lost.
 */
function ModeCard({ settings, checked, ready, saving, onChoose }: Readonly<{
  settings: ReplySettingsResponse; checked: ReplyMode; ready: boolean; saving: boolean; onChoose: (mode: ReplyMode) => void }>) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return <Card><CardContent className="py-4">
    <RadioGroup aria-label={t("automaticReplies.title")} value={checked} disabled={!ready} aria-disabled={saving || undefined}
      onValueChange={(value) => { if (!saving) onChoose(value as ReplyMode); }}>
      {/* Without the feature «Atiende solo» is not an option. */}
      {modes.filter(({ mode }) => mode === "off" || settings.modes[mode] !== undefined).map(({ mode, label }) => {
        const reason = reasonOf(mode, settings);
        const locked = !ready || (mode !== "off" && mode !== settings.mode && settings.modes[mode] !== "available");
        return <Field key={mode} orientation="horizontal" className="items-start">
          <RadioGroupItem id={`replies-${mode}`} value={mode} className="mt-0.5 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            disabled={locked} aria-disabled={saving || undefined}
            // A prevented focus keeps Radix from choosing the option an arrow lands on; Enter it ignores by itself.
            onFocus={(event) => event.preventDefault()}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.click(); } }}
            aria-describedby={reason ? `replies-${mode}-reason` : undefined} />
          <FieldContent>
            <FieldLabel htmlFor={`replies-${mode}`}>{t(`automaticReplies.${label}`)}</FieldLabel>
            {reason && <FieldDescription id={`replies-${mode}-reason`}>{t(`automaticReplies.${reason}`)}</FieldDescription>}
            {reason === "linkRequired" && <Button asChild variant="outline" className="self-start max-md:min-h-touch">
              <Link to={`${localizedPath(pathname, "/settings/store-appearance")}#${catalogPublicationAnchor}`}>{t("automaticReplies.goToAppearance")}</Link>
            </Button>}
          </FieldContent>
        </Field>;
      })}
    </RadioGroup>
  </CardContent></Card>;
}

/** This month's messages of the connected number. Read apart, so that its failure does not hide the setting. */
function MessageCountCard() {
  const { t, i18n } = useTranslation();
  const count = useQuery({
    queryKey: ["reply-message-count"],
    queryFn: ({ signal }) => requestJson("/api/automatic-replies/message-count", replyMessageCountResponseSchema, { signal }),
    retry: false,
  });
  const read = count.data?.count;
  if (read === null) return null;
  const format = (value: number) => new Intl.NumberFormat(i18n.language.startsWith("pt") ? "pt-BR" : "es-PE").format(value);
  return <Card><CardContent className="flex flex-col gap-1 py-4">
    <h2 className="font-semibold">{t("automaticReplies.countTitle")}</h2>
    {read ? <>
      <p>{read.sent < read.free
        ? t("automaticReplies.countUsed", { sent: format(read.sent), free: format(read.free) })
        : t("automaticReplies.countOver", { sent: format(read.sent) })}</p>
      {/* Stopped with free ones counted as left (some failed afterwards): «te quedan» would contradict the notice. */}
      {!(read.stopped && read.sent < read.free) && <p className="text-sm text-muted-foreground">{read.sent < read.free
        ? t("automaticReplies.countLeft", { left: format(read.free - read.sent) })
        : t("automaticReplies.countFreeUsed", { free: format(read.free) })}</p>}
      {read.stopped && <p className="text-sm text-destructive">{t("automaticReplies.countStopped")}</p>}
    </> : count.isError && !count.isFetching ? <>
      <p role="alert" className="text-sm text-destructive">{t("automaticReplies.loadFailed")}</p>
      <Button variant="outline" className="self-start max-md:min-h-touch" onClick={() => void count.refetch()}>{t("automaticReplies.retry")}</Button>
    </> : <div role="status" aria-label={t("automaticReplies.countLoading")}><Skeleton className="h-5 w-40" /></div>}
  </CardContent></Card>;
}

function SettingsForm({ loaded }: Readonly<{ loaded: ReplySettingsResponse }>) {
  const { t } = useTranslation();
  const ready = useClientReady();
  // Without a typed value each field shows the stored one, which another person may change.
  const [typed, setTyped] = useState<PauseInput | null>(null);
  const [typedKeyword, setTypedKeyword] = useState<string | null>(null);
  const [outOfRange, setOutOfRange] = useState(false);
  const [keywordError, setKeywordError] = useState<KeywordError["code"] | null>(null);
  const [toast, setToast] = useState<number | null>(null);
  const { settings, phase, failed, featureOff, sending, change, refusal, verifyAgain } = useReplySettings(loaded, (saved) => {
    // Another option hides the field, so what was typed there goes with it.
    if (saved.kind !== "keyword") { setTyped(null); setOutOfRange(false); }
    if (saved.kind !== "pause") { setTypedKeyword(null); setKeywordError(null); }
    setToast((current) => (current ?? 0) + 1);
  });

  const stored = pauseInputOf(settings.pauseMinutes);
  const pause = typed ?? stored;
  const pauseDirty = pause.value !== stored.value || pause.unit !== stored.unit;
  const storedKeyword = settings.keyword ?? t("automaticReplies.defaultKeyword");
  const keyword = typedKeyword ?? storedKeyword;
  const keywordDirty = keyword !== storedKeyword;
  const dirty = settings.mode === "attends" ? pauseDirty : settings.mode === "takes_order" && keywordDirty;
  const busy = !ready || phase !== "idle";
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const units = [{ value: "minutes", label: t("automaticReplies.minutes") }, { value: "hours", label: t("automaticReplies.hours") }];
  const edit = (next: PauseInput) => { setTyped(next); setOutOfRange(false); };
  const choose = (mode: ReplyMode) => change(mode === "takes_order" ? { kind: "mode", mode, keyword: storedKeyword } : { kind: "mode", mode });

  return <>
    <ModeCard settings={settings} checked={sending?.kind === "mode" ? sending.mode : settings.mode}
      ready={ready} saving={phase !== "idle"} onChoose={choose} />
    {settings.mode === "takes_order" && <Card><CardContent className="py-4">
      <form noValidate className="flex flex-col gap-4" onSubmit={(event) => {
        event.preventDefault();
        const parsed = parseKeyword(keyword);
        if (!parsed.success) { setKeywordError(parsed.error.code); return; }
        setTypedKeyword(parsed.data);
        change({ kind: "keyword", keyword: parsed.data });
      }}>
        <div className="flex flex-col gap-2">
          <label htmlFor="replies-keyword" className="text-sm font-medium">{t("automaticReplies.keyword")}</label>
          <Input id="replies-keyword" autoCapitalize="none" disabled={busy} value={keyword} aria-invalid={keywordError !== null}
            aria-describedby={keywordError ? "replies-keyword-error" : undefined}
            onChange={(event) => { setTypedKeyword(event.target.value); setKeywordError(null); }} />
          {keywordError && <FieldError id="replies-keyword-error">
            {t(keywordError === "empty" ? "automaticReplies.keywordEmpty" : "automaticReplies.keywordFormat")}
          </FieldError>}
        </div>
        <Button type="submit" className="self-start max-md:min-h-touch" disabled={busy || !keywordDirty}>{t("automaticReplies.save")}</Button>
      </form>
    </CardContent></Card>}
    {settings.mode === "attends" && <Card><CardContent className="py-4">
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
        <Button type="submit" className="self-start max-md:min-h-touch" disabled={busy || !pauseDirty}>{t("automaticReplies.save")}</Button>
      </form>
    </CardContent></Card>}
    <MessageCountCard />
    {phase === "in_doubt" && !refusal && <FieldDescription role="status">{t("automaticReplies.inDoubt")}</FieldDescription>}
    {refusal && <Alert variant="destructive"><AlertDescription>{t(accessRefusalKeys[refusal])}</AlertDescription></Alert>}
    {refusal === "signed_out" && <Button variant="outline" className="self-start max-md:min-h-touch" onClick={verifyAgain}>{t("automaticReplies.retry")}</Button>}
    {featureOff && <Alert variant="destructive"><AlertDescription>{t(accessRefusalKeys.feature_off)}</AlertDescription></Alert>}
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
