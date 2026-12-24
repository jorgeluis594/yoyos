import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLoaderData, useLocation, useNavigate, useRevalidator, useSearchParams, type LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { AuthLayout, AuthLayoutDescription, AuthLayoutHeader, AuthLayoutTitle } from "@core/app/components/ui/auth-layout";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PasswordInput } from "@core/app/components/ui/password-input";
import { TextLink } from "@core/app/components/ui/text-link";
import { localizedPath } from "@core/app/locale";
import { useClientReady } from "@core/app/use-client-ready";
import { checkActivation } from "@core/src/composition/account-signups";
import { parseAccountName, parseNewPassword } from "@core/src/features/users/domain/account-activation";

export function headers() { return { "Cache-Control": "no-store" }; }
export function meta() { return [{ name: "referrer", content: "no-referrer" }]; }

/** Only reads: previews of the link never spend it. */
export async function loader({ request }: LoaderFunctionArgs) {
  const checked = await checkActivation(new URL(request.url).searchParams.get("token") ?? "");
  return checked.success ? checked.data : { state: "failed" as const };
}

const answerSchema = z.object({ status: z.enum(["activated", "already_active", "unusable"]) });
const refusalSchema = z.object({ code: z.literal("INVALID_INPUT"), issues: z.array(z.object({ field: z.string() })) });

type FieldErrors = Readonly<{ name?: boolean; password?: boolean }>;
type Answer = z.infer<typeof answerSchema>["status"] | Readonly<{ invalid: FieldErrors }> | "not_activated" | "unconfirmed";

/** A public page, with no panel session or query client yet. */
async function activate(input: Readonly<{ token: string; password: string; name?: string }>): Promise<Answer> {
  try {
    const response = await fetch("/api/account-activations", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(input), signal: AbortSignal.timeout(20_000) });
    if (response.ok) {
      const answer = answerSchema.safeParse(await response.json());
      return answer.success ? answer.data.status : "unconfirmed";
    }
    if (response.status !== 400) return "not_activated";
    const refusal = refusalSchema.safeParse(await response.json().catch(() => null));
    const fields = refusal.success ? refusal.data.issues.map((issue) => issue.field) : [];
    const invalid = { name: fields.includes("name"), password: fields.includes("password") };
    return invalid.name || invalid.password ? { invalid } : "not_activated";
  } catch { return "unconfirmed"; }
}

export default function ActivateAccount() {
  const { t } = useTranslation();
  const link = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  // Sent before hydration, the form would reload the page without the link's token.
  const ready = useClientReady();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<"activation.notActivated" | "activation.unconfirmed" | null>(null);
  const [outcome, setOutcome] = useState<"already_active" | "unusable" | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const path = (target: string) => localizedPath(pathname, target);

  function showErrors(found: FieldErrors) {
    setErrors(found);
    (found.name ? nameRef : passwordRef).current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>, needsName: boolean) {
    event.preventDefault();
    setProblem(null);
    const found = { name: needsName && !parseAccountName(name).success, password: !parseNewPassword(password).success };
    if (found.name || found.password) return showErrors(found);
    setErrors({});
    setPending(true);
    const answer = await activate({ token: params.get("token") ?? "", password, ...needsName ? { name } : {} });
    // Stays pending while the next page loads, so it cannot be sent twice.
    if (answer === "activated") return void await navigate(path("/dashboard"), { replace: true });
    setPending(false);
    if (answer === "already_active" || answer === "unusable") setOutcome(answer);
    else if (typeof answer === "object") showErrors(answer.invalid);
    else setProblem(answer === "not_activated" ? "activation.notActivated" : "activation.unconfirmed");
  }

  const state = outcome === "already_active" ? "active" : outcome ?? link.state;
  const login = <TextLink asChild><Link to={path("/login")}>{t("common.login")}</Link></TextLink>;

  if (state === "failed") {
    const checking = revalidator.state !== "idle";
    return <AuthLayout>
      <AuthLayoutHeader><AuthLayoutTitle>{t(checking ? "activation.checking" : "activation.checkFailed")}</AuthLayoutTitle></AuthLayoutHeader>
      <Button type="button" className="min-h-touch" disabled={checking} onClick={() => void revalidator.revalidate()}>{t("activation.retry")}</Button>
    </AuthLayout>;
  }

  if (state === "active") return <AuthLayout>
    <AuthLayoutHeader><AuthLayoutTitle>{t("activation.activeTitle")}</AuthLayoutTitle><AuthLayoutDescription>{t("activation.activeHint")}</AuthLayoutDescription></AuthLayoutHeader>
    <div className="flex flex-col items-center gap-3">
      <Button asChild className="min-h-touch w-full"><Link to={path("/login")}>{t("common.login")}</Link></Button>
      <TextLink asChild><Link to={path("/forgot-password")}>{t("auth.forgotLink")}</Link></TextLink>
    </div>
  </AuthLayout>;

  if (state === "unusable" || link.state !== "usable") return <AuthLayout>
    <AuthLayoutHeader><AuthLayoutTitle>{t("activation.unusableTitle")}</AuthLayoutTitle><AuthLayoutDescription>{t("activation.unusableHint")}</AuthLayoutDescription></AuthLayoutHeader>
    <p className="text-sm">{t("activation.alreadyActivated")} {login}</p>
  </AuthLayout>;

  const { email, needsName } = link;
  return <AuthLayout>
    <AuthLayoutHeader><AuthLayoutTitle>{t("activation.title")}</AuthLayoutTitle><AuthLayoutDescription className="break-words">{t("activation.description", { email })}</AuthLayoutDescription></AuthLayoutHeader>
    <form noValidate onSubmit={(event) => void submit(event, needsName)} className="flex flex-col gap-4">
      {needsName && <Field>
        <FieldLabel htmlFor="name">{t("activation.name")}</FieldLabel>
        <Input ref={nameRef} id="name" autoComplete="name" maxLength={120} value={name} onChange={(event) => setName(event.target.value)}
          aria-invalid={errors.name || undefined} aria-describedby={errors.name ? "name-error" : undefined} />
        {errors.name && <FieldError id="name-error">{t("activation.nameRequired")}</FieldError>}
      </Field>}
      <Field>
        <FieldLabel htmlFor="password">{t("activation.password")}</FieldLabel>
        <PasswordInput ref={passwordRef} id="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)}
          aria-invalid={errors.password || undefined} aria-describedby={errors.password ? "password-error" : undefined} />
        {errors.password && <FieldError id="password-error">{t("auth.invalidPassword")}</FieldError>}
      </Field>
      {problem && <Alert variant="destructive" role="alert"><AlertDescription>{t(problem)}</AlertDescription></Alert>}
      <Button type="submit" className="min-h-touch" disabled={!ready || pending}>{t(pending ? "activation.submitting" : "activation.submit")}</Button>
    </form>
  </AuthLayout>;
}
