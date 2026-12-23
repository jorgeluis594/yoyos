import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TeamMember, TeamRole } from "@shared/contracts/team";
import type { ClientErrorCode, TeamClient } from "./team-client";
import { RoleOptions } from "./role-options";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";

type Found = Pick<TeamMember, "id" | "name" | "active">;
type Props = Readonly<{
  client: TeamClient;
  language: "es" | "pt";
  onClose: () => void;
  onSent: (email: string, emailSent: boolean) => void;
  onReload: () => void;
  onReactivate: (member: Found) => void;
}>;

const problemKey = (code: ClientErrorCode) => code === "INVITATION_LIMIT_REACHED" ? "team.limitReached" : code === "IN_DOUBT" ? "team.inDoubt" : "team.notSaved";

export function InviteDialog({ client, language, onClose, onSent, onReload, onReactivate }: Props) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamRole>("seller");
  const [invalid, setInvalid] = useState(false);
  const [problem, setProblem] = useState<ClientErrorCode | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [sending, setSending] = useState(false);
  const [discarding, setDiscarding] = useState(false);

  function requestClose() {
    if (sending) return;
    if (email.trim() !== "") setDiscarding(true);
    else onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setInvalid(false); setProblem(null); setFound(null); setSending(true);
    const result = await client.invite({ email, role, language });
    setSending(false);
    if (!result.success) {
      if (result.error.code === "INVALID_INPUT") { setInvalid(true); return; }
      setProblem(result.error.code);
      if (result.error.code === "IN_DOUBT") onReload();
      return;
    }
    if (result.data.status === "invited") onSent(result.data.invitation.email, result.data.emailSent);
    else setFound(result.data.member);
  }

  if (discarding) return <ConfirmDialog title={t("team.discardTitle")} description={t("team.discardBody")} confirm={t("team.discard")} cancel={t("team.keepWriting")}
    onConfirm={onClose} onCancel={() => setDiscarding(false)} />;

  return <Dialog open onOpenChange={(next) => { if (!next) requestClose(); }}>
    <DialogContent closeLabel={t("team.close")} aria-describedby={undefined}>
      <DialogHeader><DialogTitle>{t("team.invite")}</DialogTitle></DialogHeader>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <Field invalid={invalid}>
          <FieldLabel htmlFor="invite-email">{t("team.email")}</FieldLabel>
          <Input id="invite-email" type="email" autoComplete="off" value={email} disabled={sending} aria-invalid={invalid || undefined} aria-describedby={invalid ? "invite-email-error" : undefined}
            onChange={(event) => { setEmail(event.target.value); setInvalid(false); setFound(null); setProblem(null); }} />
          {invalid && <FieldError id="invite-email-error">{t("team.invalidEmail")}</FieldError>}
        </Field>
        <RoleOptions value={role} disabled={sending} onChange={setRole} />
        {found && <Alert role="alert" className="flex flex-col items-start gap-2">
          <AlertDescription>{t(found.active ? "team.alreadyInTeam" : "team.alreadyDeactivated", { name: found.name })}</AlertDescription>
          {!found.active && <Button type="button" variant="outline" className="min-h-touch" onClick={() => onReactivate(found)}>{t("team.reactivate")}</Button>}
        </Alert>}
        {problem && <Alert variant="destructive" role="alert"><AlertDescription>{t(problemKey(problem))}</AlertDescription></Alert>}
        <DialogFooter>
          <Button type="submit" className="min-h-touch" disabled={sending}>{t(sending ? "team.sending" : "team.send")}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
