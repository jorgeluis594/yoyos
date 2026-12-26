import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { apiErrorResponseSchema, type ApiErrorCode } from "@shared/contracts/registration";
import { invitePersonResponseSchema, type InvitePersonRequest, type TeamMember, type TeamPlaceCatalog, type TeamRole } from "@shared/contracts/team";
import { inDoubt, jsonBody, requestJson, RequestError } from "@core/app/lib/request";
import { initialPlaces, missingPlaces, PlacesField, placesOfRole } from "./places-field";
import { RoleOptions } from "./role-options";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";

type Found = Pick<TeamMember, "id" | "name" | "active">;
type Props = Readonly<{
  language: "es" | "pt";
  places: TeamPlaceCatalog | null;
  onClose: () => void;
  onSent: (email: string, emailSent: boolean) => void;
  onReload: () => void;
  onReactivate: (member: Found) => void;
}>;

type ErrorCode = ApiErrorCode | "IN_DOUBT" | "UNKNOWN";
export function teamErrorCode(error: unknown): ErrorCode {
  if (inDoubt(error)) return "IN_DOUBT";
  const body = apiErrorResponseSchema.safeParse((error as RequestError).body);
  return body.success ? body.data.code : "UNKNOWN";
}
const problemKey = (code: ErrorCode) => code === "INVITATION_LIMIT_REACHED" ? "team.limitReached" : code === "IN_DOUBT" ? "team.inDoubt" : "team.notSaved";

export function InviteDialog({ language, places, onClose, onSent, onReload, onReactivate }: Props) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamRole>("seller");
  const [chosen, setChosen] = useState(() => initialPlaces(places, undefined, true));
  const [unchosen, setUnchosen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [problem, setProblem] = useState<ErrorCode | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const invite = useMutation({ mutationFn: (request: InvitePersonRequest) => requestJson("/api/team/invitations", invitePersonResponseSchema, jsonBody("POST", request)) });
  const sending = invite.isPending;
  const [discarding, setDiscarding] = useState(false);

  function requestClose() {
    if (sending) return;
    if (email.trim() !== "") setDiscarding(true);
    else onClose();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setInvalid(false); setProblem(null); setFound(null);
    if (missingPlaces(places, role, chosen)) { setUnchosen(true); return; }
    invite.mutate({ email, role, language, ...placesOfRole(role, chosen) }, {
      onSuccess: (answer) => {
        if (answer.status === "invited") onSent(answer.invitation.email, answer.emailSent);
        else setFound(answer.member);
      },
      onError: (error) => {
        const code = teamErrorCode(error);
        if (code === "INVALID_INPUT") { setInvalid(true); return; }
        setProblem(code);
        if (code === "IN_DOUBT") onReload();
      },
    });
  }

  if (discarding) return <ConfirmDialog title={t("team.discardTitle")} description={t("team.discardBody")} confirm={t("team.discard")} cancel={t("team.keepWriting")}
    onConfirm={onClose} onCancel={() => setDiscarding(false)} />;

  return <Dialog open onOpenChange={(next) => { if (!next) requestClose(); }}>
    <DialogContent closeLabel={t("team.close")} aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{t("team.invite")}</DialogTitle></DialogHeader>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field invalid={invalid}>
          <FieldLabel htmlFor="invite-email">{t("team.email")}</FieldLabel>
          <Input id="invite-email" type="email" autoComplete="off" value={email} disabled={sending} aria-invalid={invalid || undefined} aria-describedby={invalid ? "invite-email-error" : undefined}
            onChange={(event) => { setEmail(event.target.value); setInvalid(false); setFound(null); setProblem(null); }} />
          {invalid && <FieldError id="invite-email-error">{t("team.invalidEmail")}</FieldError>}
        </Field>
        <RoleOptions value={role} disabled={sending} offerKeeper={places !== null} onChange={(next) => { setRole(next); setUnchosen(false); }} />
        <PlacesField catalog={places} role={role} value={chosen} who={t("team.thisPerson")} invalid={unchosen} disabled={sending} onChange={setChosen} />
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
