import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useRevalidator } from "react-router";
import { checkAccountDeletionResponseSchema, type DeletionScope } from "@shared/contracts/account-deletion";
import { privacyEmail } from "@shared/privacy-contact";
import { localizedPath } from "@core/app/locale";
import { withOrigin } from "@core/app/auth-origin";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { AuthLayout, AuthLayoutHeader, AuthLayoutTitle } from "@core/app/components/ui/auth-layout";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { PasswordInput } from "@core/app/components/ui/password-input";
import { TextLink } from "@core/app/components/ui/text-link";
import type { DeletionPreview } from "@core/src/features/account-deletion/domain/deletion-preview";

export type DeletionPage =
  | Readonly<{ state: "signed_out"; whatsapp: string | null }>
  | Readonly<{ state: "unavailable" }>
  | Readonly<{ state: "ready"; userId: string; preview: DeletionPreview; whatsapp: string | null }>;

/** `in_doubt`: the request left and no answer says what happened, so only the check is offered. */
export type DeletionAnswer =
  | Readonly<{ done: DeletionScope }>
  | Readonly<{ error: "password" | "too_many" | "changed" | "offline" | "in_doubt" }>;

type Props = Readonly<{
  page: DeletionPage;
  answer: DeletionAnswer | undefined;
  pending: boolean;
  onDelete: (password: string, scope: DeletionScope) => void;
  onSwitchAccount: () => void;
}>;

function Frame({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return <AuthLayout className="max-w-lg">
    <AuthLayoutHeader><AuthLayoutTitle>{t("deleteAccount.title")}</AuthLayoutTitle></AuthLayoutHeader>
    {children}
  </AuthLayout>;
}

const text = "text-base";

/** Where to write: the privacy email, and the WhatsApp number when one is configured. */
function Contact({ whatsapp }: { whatsapp: string | null }) {
  const { t } = useTranslation();
  return <>
    <p className={text}>{t("deleteAccount.email")}<TextLink href={`mailto:${privacyEmail}`}>{privacyEmail}</TextLink></p>
    {whatsapp && <p className={text}>{t("deleteAccount.whatsapp")}<TextLink href={`https://wa.me/${whatsapp.replace(/\D/g, "")}`}>{whatsapp}</TextLink></p>}
  </>;
}

function Explanation({ whatsapp }: { whatsapp: string | null }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const paragraphs = ["whoCanAsk", "whatAccount", "whatBusiness", "storeDeleted", "keptRecords", "keptElsewhere", "keptSales", "cannotSignIn"] as const;
  return <Frame>
    {paragraphs.map((name) => <p key={name} className={text}>{t(`deleteAccount.${name}`)}</p>)}
    <Contact whatsapp={whatsapp} />
    <Button asChild className="min-h-touch"><Link to={localizedPath(pathname, withOrigin("/login", "account-deletion"))}>{t("deleteAccount.signIn")}</Link></Button>
  </Frame>;
}

function LoadError() {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  const loading = revalidator.state !== "idle";
  return <Frame>
    <Alert variant="destructive" role="alert"><AlertDescription>{t("deleteAccount.loadError")}</AlertDescription></Alert>
    {loading && <p role="status" className={text}>{t("deleteAccount.loading")}</p>}
    <Button type="button" className="min-h-touch" disabled={loading} onClick={() => void revalidator.revalidate()}>{t("deleteAccount.retry")}</Button>
  </Frame>;
}

/** Plain paragraphs, the base one of the case and then only the lines that apply. */
function Consequences({ preview, whatsapp }: { preview: DeletionPreview; whatsapp: string | null }) {
  const { t } = useTranslation();
  if (preview.scope === "account") return <p className={text}>{t("deleteAccount.onlyAccount")}</p>;
  const store = preview.companyName;
  // Each line is `false` when it does not apply.
  const lines: readonly (string | false)[] = preview.scope === "membership"
    ? [
        t("deleteAccount.membership", { store }),
        preview.otherAdministrator && t("deleteAccount.otherAdministrator", { store }),
        preview.attendsChats && t("deleteAccount.attendsChats"),
        preview.readsPayments && t("deleteAccount.readsPayments"),
        preview.assistants && t("deleteAccount.assistants"),
      ]
    : [
        t("deleteAccount.company", { store }),
        t("deleteAccount.term"),
        preview.otherPeople && t("deleteAccount.otherPeople"),
        preview.taxDocuments.any && t("deleteAccount.taxDocuments"),
        preview.taxDocuments.unconfirmed > 0 && t("deleteAccount.unconfirmed", { count: preview.taxDocuments.unconfirmed }),
      ];
  return <>
    {lines.filter((line): line is string => Boolean(line)).map((line) => <p key={line} className={text}>{line}</p>)}
    {/* The line about unconfirmed documents, the last one, asks to write. */}
    {preview.scope === "company" && preview.taxDocuments.unconfirmed > 0 && <Contact whatsapp={whatsapp} />}
  </>;
}

function Deleted({ scope, store }: { scope: DeletionScope; store: string }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return <Frame>
    <p role="status" className={text}>{scope === "company" ? t("deleteAccount.deletedBusiness", { store }) : t("deleteAccount.deletedAccount")}</p>
    <Button asChild className="min-h-touch"><Link to={localizedPath(pathname, "/login")}>{t("deleteAccount.backToStart")}</Link></Button>
  </Frame>;
}

/** After a lost answer: asks whether the account still exists and never repeats the deletion. */
function InDoubt({ userId, onGone, onStillThere }: { userId: string; onGone: () => void; onStillThere: () => void }) {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  async function check() {
    setChecking(true);
    setFailed(false);
    try {
      const response = await fetch("/api/account-deletion/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId }) });
      const answer = checkAccountDeletionResponseSchema.safeParse(await response.json());
      if (!response.ok || !answer.success) setFailed(true);
      else if (answer.data.exists) onStillThere();
      else onGone();
    } catch { setFailed(true); }
    finally { setChecking(false); }
  }
  return <Frame>
    <Alert variant="destructive" role="alert"><AlertDescription>{t("deleteAccount.inDoubt")}</AlertDescription></Alert>
    {failed && <p role="status" className={text}>{t("deleteAccount.checkFailed")}</p>}
    <Button type="button" className="min-h-touch" disabled={checking} onClick={() => void check()}>{checking ? t("deleteAccount.checking") : t("deleteAccount.check")}</Button>
  </Frame>;
}

function Confirm({ preview, whatsapp, error, pending, onDelete, onSwitchAccount }: {
  preview: DeletionPreview; whatsapp: string | null; error: Extract<DeletionAnswer, { error: string }>["error"] | null; pending: boolean;
  onDelete: Props["onDelete"]; onSwitchAccount: Props["onSwitchAccount"];
}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [password, setPassword] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (password && !pending) onDelete(password, preview.scope);
  };
  const wrongPassword = error === "password";
  return <Frame>
    <div className="flex flex-col gap-1">
      <p className={`${text} font-semibold break-words`}>{t("deleteAccount.account", { email: preview.email })}</p>
      <p className={text}>{t("deleteAccount.notYours")} <Button type="button" variant="link" className="min-h-touch p-0" disabled={pending} onClick={onSwitchAccount}>{t("deleteAccount.signOut")}</Button></p>
    </div>
    {error === "changed" && <Alert variant="destructive" role="alert"><AlertDescription>{t("deleteAccount.changed")}</AlertDescription></Alert>}
    <Consequences preview={preview} whatsapp={whatsapp} />
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="password">{t("deleteAccount.password")}</FieldLabel>
        <PasswordInput id="password" autoComplete="current-password" maxLength={128} value={password} aria-invalid={wrongPassword} aria-describedby={wrongPassword ? "password-error" : undefined} onChange={(event) => setPassword(event.target.value)} />
        {wrongPassword && <FieldError id="password-error" role="alert">{t("deleteAccount.wrongPassword")}</FieldError>}
        <TextLink asChild><Link to={localizedPath(pathname, withOrigin("/forgot-password", "account-deletion"))}>{t("deleteAccount.forgot")}</Link></TextLink>
      </Field>
      {(error === "too_many" || error === "offline") && <Alert variant="destructive" role="alert"><AlertDescription>{t(error === "too_many" ? "deleteAccount.tooMany" : "deleteAccount.offline")}</AlertDescription></Alert>}
      <Button type="submit" variant="destructive" className="min-h-touch" disabled={pending || !password}>
        {pending ? t("deleteAccount.deleting") : t(preview.scope === "company" ? "deleteAccount.deleteBusiness" : "deleteAccount.deleteAccount")}
      </Button>
      {pending
        ? <Button type="button" variant="outline" className="min-h-touch" disabled>{t("deleteAccount.keep")}</Button>
        : <Button asChild variant="outline" className="min-h-touch"><Link to={localizedPath(pathname, "/dashboard")}>{t("deleteAccount.keep")}</Link></Button>}
    </form>
  </Frame>;
}

export function DeleteAccountScreen({ page, answer, pending, onDelete, onSwitchAccount }: Props) {
  const revalidator = useRevalidator();
  // What was on screen when the person confirmed: the confirmation and the check must not depend on a session that is gone.
  const [sent, setSent] = useState<Readonly<{ userId: string; store: string; scope: DeletionScope }> | null>(null);
  const [gone, setGone] = useState(false);
  const [settled, setSettled] = useState<DeletionAnswer>();
  const current = answer === settled ? undefined : answer;

  if (sent && (gone || (current && "done" in current))) {
    return <Deleted scope={current && "done" in current ? current.done : sent.scope} store={sent.store} />;
  }
  if (sent && current && "error" in current && current.error === "in_doubt") {
    return <InDoubt userId={sent.userId} onGone={() => setGone(true)} onStillThere={() => { setSettled(current); void revalidator.revalidate(); }} />;
  }
  if (page.state === "signed_out") return <Explanation whatsapp={page.whatsapp} />;
  if (page.state === "unavailable") return <LoadError />;
  return <Confirm
    // A new case starts with an empty password.
    key={`${page.userId}:${page.preview.scope}`}
    preview={page.preview} whatsapp={page.whatsapp} error={current && "error" in current ? current.error : null} pending={pending} onSwitchAccount={onSwitchAccount}
    onDelete={(password, scope) => {
      setSent({ userId: page.userId, store: page.preview.scope === "account" ? "" : page.preview.companyName, scope });
      onDelete(password, scope);
    }} />;
}
