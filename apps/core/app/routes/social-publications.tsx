import { useEffect, useRef, useState } from "react";
import { data, Form, redirect, useActionData, useFetcher, useLoaderData, useRevalidator, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { privateUserContext } from "@core/app/private-user-context";
import { isLocale } from "@core/app/locale";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { connectRequestCookie } from "@core/app/social-connect-cookie";
import { publicationWeeks } from "@core/src/composition/publication-weeks";
import { socialAccounts } from "@core/src/features/social-publications/composition";
import { PublicationWeeksScreen } from "@core/src/features/social-publications/presentation/publication-weeks-screen";
import { parseConnectResult, socialConnectionJsonSchema, toSocialConnectionJson, type SocialConnectionActionData, type SocialConnectionJson } from "@core/src/features/social-publications/presentation/social-connection-json";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";

function ownerOf(context: LoaderFunctionArgs["context"]) {
  const { company, user } = context.get(privateUserContext);
  return { companyId: company.id, userId: user.id };
}

/**
 * The weekly read starts first and its promise is streamed, never awaited: it never rejects in the route, and the screen still renders a rejected stream as the failed state,
 * so the route error boundary never replaces the page title. Only the connection is awaited: read fresh on every load (never cached), so the weekly queries never wait a round trip for it.
 */
export async function loader({ context, request }: LoaderFunctionArgs) {
  requirePagePermission(context, "publications.manage");
  const owner = ownerOf(context);
  const weeks = publicationWeeks.read(owner);
  const read = await socialAccounts.read({ channel: "tiktok" }, owner);
  const json = read.success ? socialConnectionJsonSchema.safeParse(toSocialConnectionJson(read.data)) : null;
  const connection: SocialConnectionJson = json?.success ? json.data : { state: "unreadable" };
  return { weeks, connection, result: parseConnectResult(new URL(request.url).searchParams.get("connection")) };
}

const actionSchema = z.object({ intent: z.enum(["connect", "disconnect"]) });

export async function action({ context, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "publications.manage");
  const owner = ownerOf(context);
  const parsed = actionSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!parsed.success) return data<SocialConnectionActionData>({ intent: "connect", result: "start_failed" }, { status: 400 });
  if (parsed.data.intent === "disconnect") {
    const disconnected = await socialAccounts.disconnect({ channel: "tiktok" }, owner);
    return disconnected.success
      ? data<SocialConnectionActionData>({ intent: "disconnect", result: "disconnected" })
      : data<SocialConnectionActionData>({ intent: "disconnect", result: "failed" }, { status: 503 });
  }
  const locale = new URL(request.url).pathname.split("/")[1] ?? "";
  const started = socialAccounts.start({ channel: "tiktok", locale: isLocale(locale) ? locale : "" }, owner);
  if (!started.success) return data<SocialConnectionActionData>({ intent: "connect", result: "start_failed" }, { status: 503 });
  return redirect(started.data.redirectTo.toString(), { headers: { "Set-Cookie": connectRequestCookie(started.data.requestCookie, socialAccounts.requestSeconds) } });
}

// A disconnect whose answer was lost reads as failed: the reload shows whether the connection is still there. Connecting is a document request and never passes here.
export async function clientAction({ serverAction }: ClientActionFunctionArgs) {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if (!lostResponse(cause)) throw cause;
    return data<SocialConnectionActionData>({ intent: "disconnect", result: "failed" }, { status: lostResponseStatus });
  }
}

export default function SocialPublications() {
  const { weeks, connection, result } = useLoaderData<typeof loader>();
  const connectFailure = useActionData<typeof action>();
  const revalidator = useRevalidator();
  const connectForm = useRef<HTMLFormElement>(null);
  const fetcher = useFetcher<typeof clientAction>();
  const [connecting, setConnecting] = useState(false);

  // The return result shows once: it leaves the address, so reloading or going back and forward never shows it again.
  useEffect(() => {
    if (result === null) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("connection");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [result]);

  // Coming back with the browser's back button restores the page: the button is enabled again, never stuck in progress.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => { if (event.persisted) setConnecting(false); };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  const disconnectAnswer = fetcher.state === "idle" && fetcher.data?.intent === "disconnect" ? fetcher.data.result : null;
  return (
    <>
    {/* Connecting leaves the panel for the network's screen, so it is a document request: the action answers with the redirect and the request cookie. */}
    <Form ref={connectForm} method="post" reloadDocument hidden><input type="hidden" name="intent" value="connect" /></Form>
    <PublicationWeeksScreen
      weeks={weeks}
      onRetry={() => { void revalidator.revalidate(); }}
      retrying={revalidator.state === "loading"}
      connection={{
        state: connection,
        result: connectFailure?.intent === "connect" ? connectFailure.result : result,
        connecting,
        onConnect: () => { setConnecting(true); connectForm.current?.requestSubmit(); },
        disconnecting: fetcher.state !== "idle",
        disconnectOutcome: disconnectAnswer,
        onDisconnect: () => { void fetcher.submit({ intent: "disconnect" }, { method: "post" }); },
      }}
    />
    </>
  );
}
