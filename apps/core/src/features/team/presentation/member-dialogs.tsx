import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TeamMember, TeamRole } from "@shared/contracts/team";
import { RoleOptions } from "./role-options";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { permissionsOf } from "@core/src/features/users";

/** What a role loses that is worth warning about: the payment reader works only for who may use it. */
const usesReader = (role: TeamRole) => permissionsOf(role).includes("payment_reader.use");

export function RoleDialog({ member, paymentReaderOffered, busy, onClose, onSave }: Readonly<{
  member: TeamMember; paymentReaderOffered: boolean; busy: boolean; onClose: () => void; onSave: (role: TeamRole) => void;
}>) {
  const { t } = useTranslation();
  const [role, setRole] = useState<TeamRole>(member.role);
  const losesReader = paymentReaderOffered && usesReader(member.role) && !usesReader(role);
  const losesAssistants = member.hasAssistants && permissionsOf(member.role).includes("assistants.manage") && !permissionsOf(role).includes("assistants.manage");
  return <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
    <DialogContent closeLabel={t("team.close")} aria-describedby={undefined}>
      <DialogHeader><DialogTitle>{t("team.roleTitle", { name: member.name })}</DialogTitle></DialogHeader>
      <RoleOptions value={role} disabled={busy} onChange={setRole} />
      {(losesAssistants || losesReader) && <div aria-live="polite" className="flex flex-col gap-2 text-sm text-muted-foreground">
        {losesAssistants && <p>{t("team.assistantsWillEnd")}</p>}
        {losesReader && <p>{t("team.readerWillStop")}</p>}
      </div>}
      <DialogFooter>
        <Button type="button" className="min-h-touch" disabled={busy} onClick={() => onSave(role)}>{t(busy ? "team.saving" : "team.saveRole")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** The dialog speaks in conditional: Yoyos does not check which phone carries the chats or the payments. */
export function DeactivateDialog({ store, member, paymentReaderOffered, busy, onClose, onConfirm }: Readonly<{
  store: string; member: TeamMember; paymentReaderOffered: boolean; busy: boolean; onClose: () => void; onConfirm: () => void;
}>) {
  const { t } = useTranslation();
  return <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("team.deactivateTitle", { name: member.name })}</DialogTitle>
        <DialogDescription asChild><div className="flex flex-col gap-2">
          <p>{t("team.deactivateAccess", { store })}</p>
          <p>{t("team.deactivateChats")}</p>
          {paymentReaderOffered && usesReader(member.role) && <p>{t("team.readerWillStop")}</p>}
          <p>{t("team.deactivatePending")}</p>
          {member.hasAssistants && <p>{t("team.assistantsWillEnd")}</p>}
        </div></DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-touch" disabled={busy} onClick={onClose}>{t("team.keepAccess")}</Button>
        <Button type="button" variant="destructive" className="min-h-touch" disabled={busy} onClick={onConfirm}>{busy ? t("team.deactivating") : t("team.deactivateConfirm", { name: member.name })}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
