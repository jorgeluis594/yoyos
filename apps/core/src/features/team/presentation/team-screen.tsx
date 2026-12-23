import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TeamInvitation, TeamMember, TeamResponse, TeamRole } from "@shared/contracts/team";
import { teamClient, type ClientErrorCode, type ClientResult, type TeamClient } from "./team-client";
import { InviteDialog } from "./invite-dialog";
import { DeactivateDialog, RoleDialog } from "./member-dialogs";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { SuccessToast } from "@core/app/components/ui/toast";
import { formatLimaDate } from "@core/app/lib/assistant-display";
import { languageForLocale } from "@core/app/locale";

type ListState = Readonly<{ status: "loading" } | { status: "error" } | { status: "loaded"; team: TeamResponse }>;
type Toast = Readonly<{ id: number; text: string; tone: "success" | "error" }>;
type Open = Readonly<{ kind: "invite" } | { kind: "role"; member: TeamMember } | { kind: "deactivate"; member: TeamMember } | { kind: "cancel"; invitation: TeamInvitation }>;

/** What a failed change says; null when the reloaded list already tells what happened. */
function failureKey(code: ClientErrorCode) {
  switch (code) {
    case "LAST_ADMINISTRATOR": return "team.lastAdministrator";
    case "INVITATION_LIMIT_REACHED": return "team.limitReached";
    case "IN_DOUBT": return "team.inDoubt";
    // The page is about to reload or leave: `privateFetch` says why.
    case "PERMISSION_DENIED":
    case "ACCESS_DEACTIVATED":
    case "INVITATION_NOT_FOUND":
    case "MEMBER_NOT_FOUND": return null;
    default: return "team.notSaved";
  }
}

/** «Equipo»: the client side of `/api/team`. The loader only checks the permission. */
export function TeamScreen({ store, client = teamClient }: { store: string; client?: TeamClient }) {
  const { t, i18n } = useTranslation();
  const language = languageForLocale(i18n.language === "pt" ? "pt-BR" : "es-PE");
  const [list, setList] = useState<ListState>({ status: "loading" });
  const [open, setOpen] = useState<Open | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const sending = useRef(new Set<string>());

  const notify = (text: string, tone: Toast["tone"] = "success") => setToast((previous) => ({ id: (previous?.id ?? 0) + 1, text, tone }));
  const load = useCallback(async () => {
    const loaded = await client.load();
    if (loaded.success) setList({ status: "loaded", team: loaded.data });
    return loaded.success;
  }, [client]);
  useEffect(() => {
    let active = true;
    void client.load().then((loaded) => { if (active) setList(loaded.success ? { status: "loaded", team: loaded.data } : { status: "error" }); });
    return () => { active = false; };
  }, [client]);
  const reload = async () => { if (!await load()) setList({ status: "error" }); };
  async function retry() { setList({ status: "loading" }); if (!await load()) setList({ status: "error" }); }

  /** One change per row at a time. The list is read again before the row accepts another one. */
  async function run<T>(row: string, send: () => Promise<ClientResult<T>>, done: (data: T) => void): Promise<ClientResult<T> | null> {
    if (sending.current.has(row)) return null;
    sending.current.add(row);
    setBusy(new Set(sending.current));
    const result = await send();
    if (result.success) done(result.data);
    else {
      const key = failureKey(result.error.code);
      if (key) notify(t(key), "error");
    }
    // After a change that was made, or may have been, a list that cannot be read offers no action on an old state.
    if (!await load() && (result.success || result.error.code === "IN_DOUBT")) setList({ status: "error" });
    sending.current.delete(row);
    setBusy(new Set(sending.current));
    return result;
  }

  const restore = (member: Pick<TeamMember, "id">) => run(member.id, () => client.setAccess(member.id, true),
    (changed) => notify(t("team.accessRestored", { name: changed.name, role: t(`team.roles.${changed.role}`) })));

  async function changeRole(member: TeamMember, role: TeamRole) {
    if (role === member.role) { setOpen(null); return; }
    await run(member.id, () => client.changeRole(member.id, role), (changed) => notify(t("team.roleChanged", { name: changed.name, role: t(`team.roles.${changed.role}`) })));
    setOpen(null);
  }
  async function deactivate(member: TeamMember) {
    await run(member.id, () => client.setAccess(member.id, false), (changed) => notify(t("team.accessRemoved", { name: changed.name })));
    setOpen(null);
  }
  const resend = (invitation: TeamInvitation) => run(invitation.id, () => client.resend(invitation.id, language),
    (sent) => sent.emailSent ? notify(t("team.resent", { email: invitation.email })) : notify(t("team.savedNotSent"), "error"));
  async function cancel(invitation: TeamInvitation) {
    await run(invitation.id, () => client.cancel(invitation.id), () => notify(t("team.cancelled", { email: invitation.email })));
    setOpen(null);
  }

  const team = list.status === "loaded" ? list.team : null;
  return <div className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("team.title")}</PageHeader.Title>
      <PageHeader.Description>{t("team.description")}</PageHeader.Description></PageHeader.Heading>
      <PageHeader.Actions><Button type="button" className="min-h-touch" disabled={!team} onClick={() => setOpen({ kind: "invite" })}>{t("team.invite")}</Button></PageHeader.Actions></PageHeader>

    {list.status === "loading" && <div role="status" aria-label={t("team.loading")} className="flex flex-col gap-3">
      {[0, 1, 2].map((key) => <Skeleton key={key} className="h-20 w-full" />)}</div>}
    {list.status === "error" && <Alert variant="destructive" className="flex flex-col items-start gap-2">
      <AlertDescription>{t("team.loadError")}</AlertDescription>
      <Button type="button" variant="outline" className="min-h-touch" onClick={() => void retry()}>{t("team.retry")}</Button></Alert>}

    {team && <>
      {team.members.length === 1 && team.invitations.length === 0 && <p className="text-sm text-muted-foreground">{t("team.alone")}</p>}
      <Card className="overflow-hidden">
        <h2 id="team-people" className="p-4 text-lg font-semibold sm:p-5">{t("team.people")}</h2>
        <ul aria-labelledby="team-people" className="divide-y divide-border border-t border-border">
          {team.members.map((member) => <li key={member.id} data-member className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-5">
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="break-words text-base font-semibold">{member.name}</p>
                {member.isSelf && <Badge variant="secondary">{t("team.you")}</Badge>}
                {!member.active && <Badge variant="secondary">{t("team.deactivated")}</Badge>}
              </div>
              <p className="break-all text-sm text-muted-foreground">{member.email}</p>
              <p className="text-sm text-muted-foreground">{t(`team.roles.${member.role}`)}</p>
            </div>
            {!member.isSelf && <div className="flex flex-wrap gap-2">
              {member.active ? <>
                <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(member.id)} onClick={() => setOpen({ kind: "role", member })}>{t("team.changeRole")}</Button>
                <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(member.id)} onClick={() => setOpen({ kind: "deactivate", member })}>{t("team.deactivate")}</Button>
              </> : <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(member.id)} onClick={() => void restore(member)}>{t(busy.has(member.id) ? "team.reactivating" : "team.reactivate")}</Button>}
            </div>}
          </li>)}
        </ul>
      </Card>
      {team.invitations.length > 0 && <Card className="overflow-hidden">
        <h2 id="team-pending" className="p-4 text-lg font-semibold sm:p-5">{t("team.pending")}</h2>
        <ul aria-labelledby="team-pending" className="divide-y divide-border border-t border-border">
          {team.invitations.map((invitation) => <li key={invitation.id} data-invitation className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-5">
            <div className="flex min-w-0 flex-col gap-1">
              <p className="break-all text-base font-semibold">{invitation.email}</p>
              <p className="text-sm text-muted-foreground">{t(`team.roles.${invitation.role}`)}</p>
              <p className="text-sm text-muted-foreground">{invitation.expired ? <Badge variant="secondary">{t("team.expired")}</Badge> : t("team.expiresOn", { date: formatLimaDate(invitation.expiresAt) })}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(invitation.id)} onClick={() => void resend(invitation)}>{t(busy.has(invitation.id) && open === null ? "team.sending" : "team.resend")}</Button>
              <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(invitation.id)} onClick={() => setOpen({ kind: "cancel", invitation })}>{t("team.cancelInvitation")}</Button>
            </div>
          </li>)}
        </ul>
      </Card>}
    </>}

    {open?.kind === "invite" && <InviteDialog client={client} language={language} onClose={() => setOpen(null)} onReload={() => void reload()} onSent={(email, emailSent) => {
      notify(emailSent ? t("team.invited", { email }) : t("team.savedNotSent"), emailSent ? "success" : "error");
      setOpen(null);
      void reload();
    }} onReactivate={(member) => { setOpen(null); void restore(member); }} />}
    {open?.kind === "role" && <RoleDialog member={open.member} paymentReaderOffered={team?.paymentReaderOffered ?? false} busy={busy.has(open.member.id)}
      onClose={() => setOpen(null)} onSave={(role) => void changeRole(open.member, role)} />}
    {open?.kind === "deactivate" && <DeactivateDialog store={store} member={open.member} paymentReaderOffered={team?.paymentReaderOffered ?? false} busy={busy.has(open.member.id)}
      onClose={() => setOpen(null)} onConfirm={() => void deactivate(open.member)} />}
    {open?.kind === "cancel" && <Dialog open onOpenChange={(next) => { if (!next && !busy.has(open.invitation.id)) setOpen(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("team.cancelTitle", { email: open.invitation.email })}</DialogTitle>
          <DialogDescription>{t("team.cancelBody", { store })}</DialogDescription></DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(open.invitation.id)} onClick={() => setOpen(null)}>{t("team.keepInvitation")}</Button>
          <Button type="button" variant="destructive" className="min-h-touch" disabled={busy.has(open.invitation.id)} onClick={() => void cancel(open.invitation)}>{t(busy.has(open.invitation.id) ? "team.cancelling" : "team.cancelInvitation")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}

    {toast && <SuccessToast key={toast.id} tone={toast.tone} open onOpenChange={(next) => { if (!next) setToast(null); }}>{toast.text}</SuccessToast>}
  </div>;
}
