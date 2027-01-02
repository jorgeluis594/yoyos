import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { memberResponseSchema, resendInvitationResponseSchema, teamResponseSchema, type MemberAccessInput, type TeamInvitation, type TeamMember, type TeamPlaceCatalog } from "@shared/contracts/team";
import { InviteDialog, teamErrorCode } from "./invite-dialog";
import { AccessDialog, DeactivateDialog } from "./member-dialogs";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { SuccessToast } from "@core/app/components/ui/toast";
import { formatSalesDate } from "@core/app/lib/assistant-display";
import { jsonBody, requestJson } from "@core/app/lib/request";
import { languageForLocale } from "@core/app/locale";

type Toast = Readonly<{ id: number; text: string; tone: "success" | "error" }>;
type Open = Readonly<{ kind: "invite" } | { kind: "role"; member: TeamMember } | { kind: "deactivate"; member: TeamMember } | { kind: "cancel"; invitation: TeamInvitation }>;

/** What a failed change says; null when the reloaded list already tells what happened. */
function failureKey(code: ReturnType<typeof teamErrorCode>) {
  switch (code) {
    case "LAST_ADMINISTRATOR": return "team.lastAdministrator";
    case "INVITATION_LIMIT_REACHED": return "team.limitReached";
    case "IN_DOUBT": return "team.inDoubt";
    // The page is about to reload or leave, and says why.
    case "PERMISSION_DENIED":
    case "ACCESS_DEACTIVATED":
    case "INVITATION_NOT_FOUND":
    case "MEMBER_NOT_FOUND": return null;
    default: return "team.notSaved";
  }
}

const sameIds = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((id) => right.includes(id));

/** The line under a person with their places; null with branches and warehouses off. */
function placesLine(member: TeamMember, places: TeamPlaceCatalog | null, everyBranch: string): string | null {
  if (!places) return null;
  if (member.role === "admin") return everyBranch;
  const [ids, all] = member.role === "seller" ? [member.branchIds, places.branches] : [member.warehouseIds, places.warehouses];
  return all.filter((place) => ids.includes(place.id)).map((place) => place.name).join(" · ") || null;
}

const base = "/api/team";
const teamKey = ["team"];
const memberUrl = (id: string, what: "role" | "access") => `${base}/members/${encodeURIComponent(id)}/${what}`;

/** «Equipo»: the client side of `/api/team`. The loader only checks the permission. */
export function TeamScreen({ store, sellerCap }: { store: string; sellerCap?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const language = languageForLocale(i18n.language === "pt" ? "pt-BR" : "es-PE");
  const [open, setOpen] = useState<Open | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [outdated, setOutdated] = useState(false);
  const sending = useRef(new Set<string>());
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: teamKey, queryFn: ({ signal }) => requestJson(base, teamResponseSchema, { signal }) });
  const resendInvitation = useMutation({ mutationFn: (id: string) => requestJson(`${base}/invitations/${id}/resend`, resendInvitationResponseSchema, jsonBody("POST", { language })) });
  const cancelInvitation = useMutation({ mutationFn: (id: string) => requestJson(`${base}/invitations/${id}`, z.null(), { method: "DELETE" }) });
  const saveRole = useMutation({ mutationFn: ({ id, access }: { id: string; access: MemberAccessInput }) => requestJson(memberUrl(id, "role"), memberResponseSchema, jsonBody("PUT", access)) });
  const saveAccess = useMutation({ mutationFn: ({ id, active }: { id: string; active: boolean }) => requestJson(memberUrl(id, "access"), memberResponseSchema, jsonBody("PUT", { active })) });

  const notify = (text: string, tone: Toast["tone"] = "success") => setToast((previous) => ({ id: (previous?.id ?? 0) + 1, text, tone }));
  async function reload() {
    const read = await list.refetch();
    // A read replaced by a later one says nothing yet.
    if (!read.isError && !read.isFetching) setOutdated(false);
  }
  /** After a change, a list that cannot be read is an error and not the old list. */
  const reread = () => { setOutdated(true); void reload(); };
  function retry() { setOutdated(false); void queryClient.resetQueries({ queryKey: teamKey }); }

  /** One change per row at a time. The list is read again before the row accepts another one. */
  async function run<T>(row: string, send: () => Promise<T>, done: (data: T) => void) {
    if (sending.current.has(row)) return;
    sending.current.add(row);
    setBusy(new Set(sending.current));
    try {
      done(await send());
      // After a change that was made, or may have been, a list that cannot be read offers no action on an old state.
      setOutdated(true);
    } catch (error) {
      const code = teamErrorCode(error);
      const key = failureKey(code);
      if (key) notify(t(key), "error");
      if (code === "IN_DOUBT") setOutdated(true);
    }
    await reload();
    sending.current.delete(row);
    setBusy(new Set(sending.current));
  }

  const restore = (member: Pick<TeamMember, "id">) => run(member.id, () => saveAccess.mutateAsync({ id: member.id, active: true }),
    ({ member: changed }) => notify(t("team.accessRestored", { name: changed.name, role: t(`team.roles.${changed.role}`) })));

  async function changeAccess(member: TeamMember, access: MemberAccessInput, places: TeamPlaceCatalog | null) {
    const sameRole = access.role === member.role;
    // Without places to choose, only the role can change.
    if (sameRole && (!places || (sameIds(access.branchIds, member.branchIds) && sameIds(access.warehouseIds, member.warehouseIds)))) { setOpen(null); return; }
    await run(member.id, () => saveRole.mutateAsync({ id: member.id, access }), ({ member: changed }) => notify(sameRole
      ? t("team.accessSaved", { name: changed.name }) : t("team.roleChanged", { name: changed.name, role: t(`team.roles.${changed.role}`) })));
    setOpen(null);
  }
  async function deactivate(member: TeamMember) {
    await run(member.id, () => saveAccess.mutateAsync({ id: member.id, active: false }), ({ member: changed }) => notify(t("team.accessRemoved", { name: changed.name })));
    setOpen(null);
  }
  const resend = (invitation: TeamInvitation) => run(invitation.id, () => resendInvitation.mutateAsync(invitation.id),
    (sent) => sent.emailSent ? notify(t("team.resent", { email: invitation.email })) : notify(t("team.savedNotSent"), "error"));
  async function cancel(invitation: TeamInvitation) {
    await run(invitation.id, () => cancelInvitation.mutateAsync(invitation.id), () => notify(t("team.cancelled", { email: invitation.email })));
    setOpen(null);
  }

  const failed = list.isError && !list.isFetching && (!list.data || outdated);
  const team = failed ? undefined : list.data;
  return <div className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("team.title")}</PageHeader.Title>
      <PageHeader.Description>{t("team.description")}</PageHeader.Description></PageHeader.Heading>
      <PageHeader.Actions><Button type="button" className="min-h-touch" disabled={!team} onClick={() => setOpen({ kind: "invite" })}>{t("team.invite")}</Button></PageHeader.Actions></PageHeader>

    {list.isPending && <div role="status" aria-label={t("team.loading")} className="flex flex-col gap-3">
      {[0, 1, 2].map((key) => <Skeleton key={key} className="h-20 w-full" />)}</div>}
    {failed && <Alert variant="destructive" className="flex flex-col items-start gap-2">
      <AlertDescription>{t("team.loadError")}</AlertDescription>
      <Button type="button" variant="outline" className="min-h-touch" onClick={retry}>{t("team.retry")}</Button></Alert>}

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
              {placesLine(member, team.places, t("team.allBranches")) && <p className="break-words text-sm text-muted-foreground">{placesLine(member, team.places, t("team.allBranches"))}</p>}
            </div>
            {!member.isSelf && <div className="flex flex-wrap gap-2">
              {member.active ? <>
                <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(member.id)} onClick={() => setOpen({ kind: "role", member })}>{t("team.editAccess")}</Button>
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
              <p className="text-sm text-muted-foreground">{invitation.expired ? <Badge variant="secondary">{t("team.expired")}</Badge> : t("team.expiresOn", { date: formatSalesDate(invitation.expiresAt) })}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(invitation.id)} onClick={() => void resend(invitation)}>{t(busy.has(invitation.id) && open === null ? "team.sending" : "team.resend")}</Button>
              <Button type="button" variant="outline" className="min-h-touch" disabled={busy.has(invitation.id)} onClick={() => setOpen({ kind: "cancel", invitation })}>{t("team.cancelInvitation")}</Button>
            </div>
          </li>)}
        </ul>
      </Card>}
    </>}
    {/* Loads and fails on its own, whatever happens with the people. */}
    {sellerCap}

    {open?.kind === "invite" && <InviteDialog language={language} places={team?.places ?? null} onClose={() => setOpen(null)} onReload={reread} onSent={(email, emailSent) => {
      notify(emailSent ? t("team.invited", { email }) : t("team.savedNotSent"), emailSent ? "success" : "error");
      setOpen(null);
      reread();
    }} onReactivate={(member) => { setOpen(null); void restore(member); }} />}
    {open?.kind === "role" && <AccessDialog member={open.member} places={team?.places ?? null} paymentReaderOffered={team?.paymentReaderOffered ?? false} busy={busy.has(open.member.id)}
      onClose={() => setOpen(null)} onSave={(access) => void changeAccess(open.member, access, team?.places ?? null)} />}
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
