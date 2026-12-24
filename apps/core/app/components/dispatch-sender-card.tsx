import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useTranslation } from "react-i18next";
import { dispatchSenderNameMaxLength, dispatchSenderPhoneMaxLength, dispatchSenderResponseSchema, type DispatchSenderResponse } from "@shared/contracts/dispatch-sender";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent } from "@core/app/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { jsonBody, requestJson } from "@core/app/lib/request";
import { PICKUP_SAVE_DELAY_MS } from "@core/app/components/use-instant-delivery-settings";

type SenderDraft = Readonly<{ name: string; phone: string }>;

export const draftOf = (sender: DispatchSenderResponse): SenderDraft => ({ name: sender.configured.name ?? "", phone: sender.configured.phone ?? "" });
export const sameDraft = (a: SenderDraft, b: SenderDraft) => a.name.trim() === b.name.trim() && a.phone.trim() === b.phone.trim();

/** Saves on blur or after a short pause, one request at a time; the last text typed always ends up saved. */
function useSenderSave(initial: DispatchSenderResponse) {
  const [draft, setDraft] = useState<SenderDraft>(() => draftOf(initial));
  // The last text handed to a save, forgotten when that save fails so the same text can be sent again.
  const sent = useRef<SenderDraft | null>(draftOf(initial));
  const latest = useRef(draft);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The sender has its own endpoint and no version, so it never conflicts with the delivery settings. The scope queues the saves.
  const { mutate, isPending, isError, isSuccess } = useMutation({
    scope: { id: "dispatch-sender" },
    mutationFn: (sending: SenderDraft) => requestJson("/api/company/dispatch-sender", dispatchSenderResponseSchema,
      jsonBody("PUT", { name: sending.name.trim() || null, phone: sending.phone.trim() || null })),
    onError: (_, failed) => { if (sent.current === failed) sent.current = null; },
  });

  const commit = useCallback(() => {
    clearTimeout(timer.current);
    if (sent.current && sameDraft(latest.current, sent.current)) return;
    sent.current = latest.current;
    mutate(latest.current);
  }, [mutate]);
  // Leaving the page flushes text typed since the last save.
  useEffect(() => () => commit(), [commit]);

  const change = (field: keyof SenderDraft, value: string) => {
    const next = { ...latest.current, [field]: value };
    latest.current = next;
    setDraft(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(commit, PICKUP_SAVE_DELAY_MS);
  };
  return { draft, saving: isPending, saved: isSuccess, failed: isError, change, commit };
}

/** The «Remitente» card of the delivery settings page: the sender printed on dispatch labels. */
export function DispatchSenderCard({ sender, companyName }: Readonly<{ sender: DispatchSenderResponse; companyName: string }>) {
  const { t } = useTranslation();
  const { draft, saving, saved, failed, change, commit } = useSenderSave(sender);
  return <Card id="sender" className="min-w-0 scroll-mt-6" role="region" aria-labelledby="sender-title"><CardContent className="flex min-w-0 flex-col gap-4 p-4">
    <div className="flex items-start gap-3">
      <Send aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 id="sender-title" className="font-semibold leading-snug">{t("dispatchSender.title")}</h2>
        <p id="sender-description" className="text-sm text-muted-foreground">{t("dispatchSender.description")}</p>
      </div>
    </div>
    <FieldGroup className="sm:pl-7">
      <Field>
        <FieldLabel htmlFor="sender-name">{t("dispatchSender.name")}</FieldLabel>
        <Input id="sender-name" value={draft.name} placeholder={companyName} maxLength={dispatchSenderNameMaxLength} aria-describedby="sender-description"
          onChange={event => change("name", event.target.value)} onBlur={commit} />
      </Field>
      <Field>
        <FieldLabel htmlFor="sender-phone">{t("dispatchSender.phone")}</FieldLabel>
        <Input id="sender-phone" type="tel" value={draft.phone} maxLength={dispatchSenderPhoneMaxLength}
          onChange={event => change("phone", event.target.value)} onBlur={commit} />
      </Field>
      {saving && <FieldDescription role="status">{t("deliverySettings.saving")}</FieldDescription>}
      {saved && <FieldDescription role="status">{t("deliverySettings.rowSaved")}</FieldDescription>}
      {failed && <Alert variant="destructive"><AlertDescription>{t("deliverySettings.notSent")}</AlertDescription>
        <Button type="button" variant="outline" className="mt-3 max-md:min-h-touch" onClick={commit}>{t("deliverySettings.retrySave")}</Button></Alert>}
    </FieldGroup>
  </CardContent></Card>;
}
