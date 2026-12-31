import { useEffect, useState } from "react";
import { data, useFetcher, useLoaderData, useRevalidator, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireActionPermission, requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { messagingConnectionFeature } from "@core/src/features/business-features/domain/feature";
import { openSignupWindow } from "@core/src/features/messaging-connection/browser-composition";
import { messagingConnection } from "@core/src/features/messaging-connection/composition";
import { connectionActionSchema, connectionJsonSchema, toConnectionJson, type ConnectionAnswer, type ConnectionJson } from "@core/src/features/messaging-connection/presentation/connection-json";
import { MessagingConnectionScreen, type ConnectProblem } from "@core/src/features/messaging-connection/presentation/messaging-connection-screen";

function accessOf(context: LoaderFunctionArgs["context"]) {
  const { company, user } = context.get(privateUserContext);
  return { companyId: company.id, userId: user.id };
}

export async function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "settings.manage");
  requirePageFeature(context, messagingConnectionFeature);
  const read = await messagingConnection.read(accessOf(context));
  const json = read.success ? connectionJsonSchema.safeParse(toConnectionJson(read.data)) : null;
  const connection: ConnectionJson = json?.success ? json.data : { kind: "unreadable" };
  return { connection, signup: messagingConnection.signup, store: context.get(privateUserContext).company.name };
}

// It answers 200 also on failure: only then is the loader read again, and the page shows the real state after any failure.
export async function action({ context, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "settings.manage");
  requirePageFeature(context, messagingConnectionFeature);
  const form = Object.fromEntries(await request.formData());
  const parsed = connectionActionSchema.safeParse(form);
  if (!parsed.success) return data<ConnectionAnswer>({ intent: form.intent === "disconnect" ? "disconnect" : "connect", result: "failed" });
  if (parsed.data.intent === "disconnect") {
    const disconnected = await messagingConnection.disconnect(accessOf(context));
    return data<ConnectionAnswer>({ intent: "disconnect", result: disconnected.success ? "disconnected" : "failed" });
  }
  const { code, externalAccountId, externalNumberId } = parsed.data;
  const connected = await messagingConnection.connect({ code, externalAccountId, externalNumberId }, accessOf(context));
  const result = connected.success ? "connected" : connected.error.code === "NUMBER_TAKEN" ? "number_taken" : "failed";
  return data<ConnectionAnswer>({ intent: "connect", result });
}

// A lost answer reads as failed. With a connection the loader is read again and shows what was saved; without it, reading would replace the screen.
export async function clientAction({ request, serverAction }: ClientActionFunctionArgs) {
  const intent = (await request.clone().formData()).get("intent") === "disconnect" ? "disconnect" : "connect";
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if (!lostResponse(cause)) throw cause;
    return data<ConnectionAnswer>({ intent, result: "failed" }, { status: navigator.onLine ? 200 : lostResponseStatus });
  }
}

export default function MessagingConnection() {
  const { connection, signup, store } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const connector = useFetcher<typeof clientAction>();
  const disconnector = useFetcher<typeof clientAction>();
  const [signupWindow] = useState(() => openSignupWindow(signup));
  const [inWindow, setInWindow] = useState(false);
  const [problem, setProblem] = useState<ConnectProblem | null>(null);

  // Meta's script is ready before the press, so the window opens within the same gesture.
  const offersConnect = connection.kind === "not_connected" || connection.kind === "disconnected";
  useEffect(() => { if (offersConnect) signupWindow.prepare(); }, [offersConnect, signupWindow]);

  // The button stays busy from the press until the answer arrives, with no gap between the window and the request.
  const answer = connector.data;
  const [handled, setHandled] = useState(answer);
  if (answer !== handled) {
    setHandled(answer);
    if (answer?.intent === "connect") {
      setInWindow(false);
      setProblem(answer.result === "connected" ? null : answer.result);
    }
  }

  // Starting one operation discards the previous answer of the other, so an old failure never comes back over the new state.
  async function connect() {
    setInWindow(true);
    setProblem(null);
    disconnector.reset();
    const outcome = await signupWindow.open();
    if (outcome.kind === "finished") {
      const { code, externalAccountId, externalNumberId } = outcome;
      void connector.submit({ intent: "connect", code, externalAccountId, externalNumberId }, { method: "post" });
      return;
    }
    setInWindow(false);
    setProblem(outcome.kind === "cancelled" ? null : outcome.kind === "not_opened" ? "not_opened" : "failed");
  }

  return (
    <MessagingConnectionScreen
      connection={connection}
      store={store}
      connecting={inWindow || connector.state !== "idle"}
      connectProblem={problem}
      onConnect={() => { void connect(); }}
      disconnecting={disconnector.state !== "idle"}
      disconnectOutcome={disconnector.state === "idle" && disconnector.data?.intent === "disconnect" ? disconnector.data.result : null}
      onDisconnect={() => { setProblem(null); void disconnector.submit({ intent: "disconnect" }, { method: "post" }); }}
      retrying={revalidator.state === "loading"}
      onRetry={() => { void revalidator.revalidate(); }}
    />
  );
}
