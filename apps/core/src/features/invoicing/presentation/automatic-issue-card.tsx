import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFetcher, useLocation } from "react-router";
import { useClientReady } from "@core/app/use-client-ready";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { FieldDescription } from "@core/app/components/ui/field";
import { Switch } from "@core/app/components/ui/switch";
import { SuccessToast } from "@core/app/components/ui/toast";
import type { AutomaticIssue } from "@core/src/features/invoicing/application/change-automatic-issue";

/** What the settings action answers to the switch. `current` is what core reads now, after a refusal. */
export type AutomaticIssueAnswer =
  | Readonly<{ saved: AutomaticIssue }>
  | Readonly<{ error: "save_failed"; current: AutomaticIssue | null }>
  | Readonly<{ error: "unavailable"; current: AutomaticIssue }>
  | Readonly<{ error: "in_doubt" }>;

/** The pause before the next try to read what an unanswered save left (initial value, adjustable). */
const rereadPauseMs = 3000;

/** What core holds and the one save under way: an unanswered one blocks the switch until the state is read. */
function useAutomaticIssue(loaded: AutomaticIssue, onSaved: (on: boolean) => void) {
  const fetcher = useFetcher<AutomaticIssueAnswer>();
  // The re-read asks this route alone: reloading every loader would fail too, offline.
  const reread = useFetcher<Readonly<{ automaticIssue: AutomaticIssue }> | Readonly<{ reloadFailed: true }>>();
  const { pathname } = useLocation();
  const [settings, setSettings] = useState(loaded);
  const [seen, setSeen] = useState(loaded);
  const [sent, setSent] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const answer = fetcher.state === "idle" ? fetcher.data : undefined;
  const [handled, setHandled] = useState(answer);
  const [verifying, setVerifying] = useState(false);
  const [readBefore, setReadBefore] = useState(reread.data);

  // State that follows a new value is set while rendering, before anything of the old one is shown.
  // The page may read the profile again, which changes whether the switch can be used.
  if (loaded !== seen) { setSeen(loaded); setSettings(loaded); }
  const conclude = (on: boolean, read: AutomaticIssue) => {
    setSettings(read);
    setSent(null);
    setVerifying(false);
    if (read.on === on) onSaved(on);
    else setFailed(true);
  };
  if (answer && answer !== handled && sent !== null) {
    setHandled(answer);
    if ("saved" in answer) conclude(sent, answer.saved);
    else if (answer.error === "in_doubt") { setVerifying(true); setReadBefore(reread.data); }
    // Refused, and able to issue by the time it was read: no reason of the switch would say why it went back.
    else if (answer.error === "unavailable" && answer.current.availability === "available") conclude(sent, answer.current);
    else {
      if (answer.current) setSettings(answer.current);
      setSent(null);
      // A refusal because the business cannot issue is said by the switch's own reason.
      if (answer.error === "save_failed") setFailed(true);
    }
  }
  const read = reread.data;
  if (verifying && sent !== null && read && read !== readBefore && "automaticIssue" in read) conclude(sent, read.automaticIssue);

  // Read again until an answer arrives.
  const load = useRef(reread.load);
  const reading = useRef(false);
  useEffect(() => { load.current = reread.load; reading.current = reread.state !== "idle"; });
  useEffect(() => {
    if (!verifying) return;
    const again = () => { if (!reading.current) void load.current(pathname); };
    again();
    const timer = window.setInterval(again, rereadPauseMs);
    return () => window.clearInterval(timer);
  }, [verifying, pathname]);

  const change = (on: boolean) => {
    setSent(on);
    setFailed(false);
    void fetcher.submit({ intent: "automatic_issue", on }, { method: "post", encType: "application/json" });
  };
  return { settings, sent, failed, verifying, change };
}

const unavailableTexts = { profile_incomplete: "profileIncomplete", not_active: "notActive" } as const;

/** The card «Emisión automática»: its switch applies when touched, apart from the page's Guardar. */
export function AutomaticIssueCard({ loaded }: Readonly<{ loaded: AutomaticIssue }>) {
  const { t } = useTranslation();
  const ready = useClientReady();
  const [toast, setToast] = useState<Readonly<{ key: number; on: boolean }> | null>(null);
  const { settings, sent, failed, verifying, change } = useAutomaticIssue(loaded, (on) => setToast((current) => ({ key: (current?.key ?? 0) + 1, on })));
  const { on, availability } = settings;
  // A switch that is on can always be turned off.
  const locked = !ready || sent !== null || (!on && availability !== "available");

  // The toast floats, but its viewport's wrapper stays where it is rendered: inside this block it takes no gap of the page's column.
  return <div>
    <Card>
      <CardHeader><CardTitle>{t("invoicingSettings.automaticIssue.title")}</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <label htmlFor="automatic-issue" className="font-semibold">{t("invoicingSettings.automaticIssue.label")}</label>
            <p id="automatic-issue-description" className="text-sm text-muted-foreground">{t("invoicingSettings.automaticIssue.description")}</p>
            {!on && availability !== "available" && <p id="automatic-issue-unavailable" className="text-sm font-medium">{t(`invoicingSettings.automaticIssue.${unavailableTexts[availability]}`)}</p>}
          </div>
          <Switch id="automatic-issue" aria-describedby={!on && availability !== "available" ? "automatic-issue-description automatic-issue-unavailable" : "automatic-issue-description"}
            disabled={locked} checked={sent ?? on} onCheckedChange={(next) => { setToast(null); change(next); }} />
        </div>
        {verifying && <FieldDescription role="status">{t("invoicingSettings.automaticIssue.inDoubt")}</FieldDescription>}
        {failed && <Alert variant="destructive"><AlertDescription>{t("invoicingSettings.automaticIssue.saveFailed")}</AlertDescription></Alert>}
      </CardContent>
    </Card>
    {toast && <SuccessToast key={toast.key} open onOpenChange={(open) => { if (!open) setToast(null); }}>{t(`invoicingSettings.automaticIssue.${toast.on ? "turnedOn" : "turnedOff"}`)}</SuccessToast>}
  </div>;
}
