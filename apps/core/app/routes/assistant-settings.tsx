import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { data, useFetcher, useLoaderData, useRevalidator, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { Bot, Check, ChevronDown, Copy, Eye, PencilLine } from "lucide-react";
import { privateUserContext } from "@core/app/private-user-context";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Badge } from "@core/app/components/ui/badge";
import { Card } from "@core/app/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { PageHeader } from "@core/app/components/ui/page-header";
import { formatSalesDate, formatSalesTime, isSalesToday } from "@core/app/lib/assistant-display";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { mcpResourceUrl } from "@core/src/shared/infrastructure/auth";
import { assistantConnections } from "@core/src/features/assistants/composition";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { CompanyId, UserId } from "@shared/identity";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";

type ConnectionRow = { id: string; agentName: string | null; domain: string | null; connectedAt: string; lastUsedAt: string | null; permission: "read" | "read_write" };
type Disconnected = { disconnected: string } | { error: "disconnect_failed"; id: string | null };

function ownerOf(context: LoaderFunctionArgs["context"]) {
  const access = context.get(privateUserContext);
  return { companyId: access.company.id as CompanyId, userId: access.user.id as UserId };
}

// A failed read keeps the address and the steps: the page offers Reintentar for the list only.
export async function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "assistants.manage");
  const listed = await assistantConnections.list(ownerOf(context));
  const connections: ConnectionRow[] | null = listed.success
    ? listed.data.map((connection) => ({
      id: connection.id, agentName: connection.agentName,
      domain: connection.returnTarget.kind === "web" ? connection.returnTarget.domain : null,
      connectedAt: connection.authorizedAt.toISOString(), lastUsedAt: connection.lastUsedAt?.toISOString() ?? null, permission: connection.permission,
    }))
    : null;
  return { address: mcpResourceUrl, connections };
}

const disconnectSchema = z.object({ intent: z.literal("disconnect"), connectionId: z.uuid() });

export async function action({ context, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "assistants.manage");
  const form = Object.fromEntries(await request.formData());
  const parsed = disconnectSchema.safeParse(form);
  const id = typeof form.connectionId === "string" ? form.connectionId : null;
  if (!parsed.success) return data<Disconnected>({ error: "disconnect_failed", id }, { status: 400 });
  const result = await assistantConnections.disconnect({ connectionId: parsed.data.connectionId as AssistantConnectionId }, ownerOf(context));
  return result.success ? data<Disconnected>({ disconnected: parsed.data.connectionId }) : data<Disconnected>({ error: "disconnect_failed", id: parsed.data.connectionId }, { status: 503 });
}

// Not sent and in doubt read the same here: the list reloads and shows whether the connection is still active.
export async function clientAction({ request, serverAction }: ClientActionFunctionArgs) {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if (!lostResponse(cause)) throw cause;
    const id = await request.clone().formData().then((form) => { const value = form.get("connectionId"); return typeof value === "string" ? value : null; }, () => null);
    return data<Disconnected>({ error: "disconnect_failed", id }, { status: lostResponseStatus });
  }
}

function HowToConnect({ open }: { open: boolean }) {
  const { t } = useTranslation();
  const steps = [t("assistants.step1"), t("assistants.step2"), t("assistants.step3")];
  return <details open={open} className="group border-t border-border">
    <summary className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-base font-semibold outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5 [&::-webkit-details-marker]:hidden">
      {t("assistants.howTitle")}
      <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
    </summary>
    <div className="flex flex-col gap-4 px-4 pb-5 sm:px-5">
      <ol className="flex flex-col gap-3 text-sm">
        {steps.map((step, index) => <li key={index} className="flex gap-3">
          <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold tabular-nums text-secondary-foreground">{index + 1}</span>
          <span className="pt-0.5">{step}</span>
        </li>)}
      </ol>
      <p className="text-sm text-muted-foreground">{t("assistants.planNote")}</p>
    </div>
  </details>;
}

function Address({ address }: { address: string }) {
  const { t } = useTranslation();
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setMessage(t("assistants.copied")); setCopied(true); }
    catch { setMessage(t("assistants.copyError")); setCopied(false); }
  };
  return <section className="flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="address-heading">
    <h2 id="address-heading" className="text-lg font-semibold">{t("assistants.addressTitle")}</h2>
    <div className="flex flex-col gap-2 sm:flex-row">
      <p id="connector-address" className="flex min-h-touch min-w-0 flex-1 items-center break-all rounded-[var(--radius-control)] border border-border bg-muted/60 px-3 py-2 text-sm tabular-nums select-all">{address}</p>
      <Button type="button" className="min-h-touch sm:self-stretch" onClick={() => void copy()}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{t("assistants.copy")}
      </Button>
    </div>
    <div aria-live="polite" className="text-sm text-muted-foreground empty:hidden">{message}</div>
  </section>;
}

function Permission({ permission }: { permission: ConnectionRow["permission"] }) {
  const { t } = useTranslation();
  const writes = permission === "read_write";
  const Icon = writes ? PencilLine : Eye;
  return <Badge data-permission variant={writes ? "info" : "secondary"} className="h-auto whitespace-normal py-0.5">
    <Icon aria-hidden />{t(writes ? "assistants.permissionReadWrite" : "assistants.permissionRead")}
  </Badge>;
}

function Connections({ connections }: { connections: ConnectionRow[] }) {
  const { t } = useTranslation();
  const fetcher = useFetcher<typeof clientAction>();
  const [asking, setAsking] = useState<ConnectionRow | null>(null);
  const [lastAsked, setLastAsked] = useState<{ name: string; date: string } | null>(null);
  const focusAfter = useRef<{ removedId: string; nextId: string | null } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nameOf = (row: ConnectionRow) => row.agentName ?? t("assistants.unnamed");

  const confirm = () => {
    if (asking === null) return;
    const index = connections.findIndex((row) => row.id === asking.id);
    focusAfter.current = { removedId: asking.id, nextId: connections[index + 1]?.id ?? null };
    setLastAsked({ name: nameOf(asking), date: formatSalesDate(asking.connectedAt) });
    void fetcher.submit({ intent: "disconnect", connectionId: asking.id }, { method: "post" });
  };

  const result = fetcher.data as Disconnected | undefined;
  const settled = fetcher.state === "idle" ? result : undefined;
  const failedId = settled && "error" in settled ? settled.id : null;
  const announcement = settled && "disconnected" in settled && lastAsked !== null ? t("assistants.disconnected", lastAsked) : "";

  // A failed disconnect leaves the row in place: focus goes back to its button.
  useEffect(() => {
    if (failedId === null) return;
    focusAfter.current = null;
    document.querySelector<HTMLButtonElement>(`[data-disconnect="${failedId}"]`)?.focus();
  }, [failedId, result]);

  // Once the list no longer holds the removed row, focus moves on.
  useEffect(() => {
    const pending = focusAfter.current;
    if (pending === null || connections.some((row) => row.id === pending.removedId)) return;
    focusAfter.current = null;
    const next = pending.nextId === null ? null : document.querySelector<HTMLButtonElement>(`[data-disconnect="${pending.nextId}"]`);
    (next ?? headingRef.current)?.focus();
  }, [connections]);

  const lastUse = (row: ConnectionRow) => row.lastUsedAt === null ? t("assistants.neverUsed")
    : isSalesToday(row.lastUsedAt, new Date()) ? t("assistants.lastUsedToday", { time: formatSalesTime(row.lastUsedAt) })
      : t("assistants.lastUsedOn", { date: formatSalesDate(row.lastUsedAt), time: formatSalesTime(row.lastUsedAt) });

  return <>
    <div className="flex flex-col gap-1 p-4 sm:p-5">
      <h2 id="connected-heading" ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("assistants.listTitle")}</h2>
      <div id="connection-announcement" aria-live="polite" className="text-sm text-muted-foreground empty:hidden">{announcement}</div>
    </div>
    {connections.length === 0
      ? <div className="flex flex-col items-center gap-3 border-t border-border px-4 py-8 text-center">
        <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-secondary text-secondary-foreground"><Bot className="size-5" /></span>
        <p className="text-sm">{t("assistants.empty")}</p>
      </div>
      : <ul className="divide-y divide-border border-t border-border">
        {connections.map((row) => <li key={row.id} data-connection className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-5">
          <div className="flex min-w-0 gap-3">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground">{nameOf(row).charAt(0).toUpperCase()}</span>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-base font-semibold">{nameOf(row)}</p>
                <Permission permission={row.permission} />
              </div>
              <p className="flex flex-col text-sm text-muted-foreground sm:flex-row sm:flex-wrap sm:gap-x-2">
                <span>{row.domain ?? t("assistants.thisDevice")}</span>
                <span aria-hidden className="hidden sm:inline">·</span>
                <span>{t("assistants.connectedOn", { date: formatSalesDate(row.connectedAt) })}</span>
                <span aria-hidden className="hidden sm:inline">·</span>
                <span>{lastUse(row)}</span>
              </p>
              <div aria-live="polite" className="text-sm text-destructive empty:hidden">{failedId === row.id ? t("assistants.disconnectError") : null}</div>
            </div>
          </div>
          <Button type="button" variant="outline" className="ml-13 min-h-touch self-start sm:ml-0 sm:self-center" data-disconnect={row.id} disabled={fetcher.state !== "idle"} onClick={() => setAsking(row)}>{t("assistants.disconnect")}</Button>
        </li>)}
      </ul>}
    <div className="flex flex-col gap-2 border-t border-border bg-muted/40 px-4 py-4 text-sm text-muted-foreground sm:px-5">
      {connections.some((row) => row.permission === "read") && <p>{t("assistants.reconnectHint")}</p>}
      <p>{t(connections.length === 0 ? "assistants.autoDisconnectEmpty" : "assistants.autoDisconnect")}</p>
    </div>
    <Dialog open={asking !== null} onOpenChange={(open) => { if (!open) setAsking(null); }}>
      <DialogContent onCloseAutoFocus={(event) => { if (focusAfter.current !== null) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{asking && t("assistants.disconnectTitle", { name: nameOf(asking), date: formatSalesDate(asking.connectedAt) })}</DialogTitle>
          <DialogDescription>{t(asking?.permission === "read_write" ? "assistants.disconnectBodyWriter" : "assistants.disconnectBody")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-touch" onClick={() => { focusAfter.current = null; setAsking(null); }}>{t("assistants.keepConnected")}</Button>
          <Button type="button" variant="destructive" className="min-h-touch" onClick={() => { confirm(); setAsking(null); }}>{t("assistants.disconnectConfirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

export default function AssistantSettings() {
  const { t } = useTranslation();
  const { address, connections } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const revalidate = revalidator.revalidate;

  // An owner who connected in the agent and comes back sees the new row without reloading.
  useEffect(() => {
    const onFocus = () => { void revalidate(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [revalidate]);

  return <div className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("assistants.navTitle")}</PageHeader.Title>
      <PageHeader.Description>{t("assistants.settingsIntro")}</PageHeader.Description></PageHeader.Heading></PageHeader>
    <Card className="overflow-hidden">
      <Address address={address} />
      <HowToConnect open={connections === null || connections.length === 0} />
    </Card>
    <Card className="overflow-hidden">
      {connections === null
        ? <div className="flex flex-col gap-4 p-4 sm:p-5">
          <h2 id="connected-heading" className="text-lg font-semibold">{t("assistants.listTitle")}</h2>
          <Alert variant="destructive" role="alert"><AlertDescription>{t("assistants.loadError")}</AlertDescription></Alert>
          <div><Button type="button" className="min-h-touch" onClick={() => void revalidate()}>{t("assistants.retry")}</Button></div>
        </div>
        : <Connections connections={connections} />}
    </Card>
  </div>;
}
