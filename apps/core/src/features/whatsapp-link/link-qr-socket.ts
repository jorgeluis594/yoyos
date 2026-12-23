import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { linkQrSocketPath, type LinkQrSocketMessage } from "@shared/contracts/whatsapp-link-qr";
import { requireCompany } from "@core/src/features/users";
import { resolveCurrentAccess } from "@core/src/shared/infrastructure/current-user";
import { log } from "@core/src/shared/infrastructure/logger";
import type { LinkQrHub } from "@core/src/features/whatsapp-link/link-qr-hub";

const heartbeatMs = 30_000;

function toHeaders(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  return headers;
}

/** The session cookie travels with any cross-site WebSocket, so only the page's own origin may open one. */
function isSameOrigin(request: IncomingMessage): boolean {
  const origin = request.headers.origin;
  if (!origin) return false;
  try { return new URL(origin).host === request.headers.host; } catch { return false; }
}

function reject(socket: Duplex, status: number, reason: string) {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

type SocketAccess =
  | Readonly<{ kind: "allowed"; companyId: string }>
  | Readonly<{ kind: "denied"; status: 401 | 403; reason: string }>
  /** The access could not be read: not an answer about the person. */
  | Readonly<{ kind: "failed" }>;

async function socketAccess(request: IncomingMessage): Promise<SocketAccess> {
  const access = await resolveCurrentAccess(toHeaders(request));
  if (!access.success) return access.error.code === "UNAUTHENTICATED" ? { kind: "denied", status: 401, reason: "Unauthorized" } : { kind: "failed" };
  const ready = requireCompany(access.data);
  if (ready.success) return ready.data.permissions.includes("chats.attend")
    ? { kind: "allowed", companyId: ready.data.company.id }
    : { kind: "denied", status: 403, reason: "Forbidden" };
  return ready.error.code === "ACCESS_DEACTIVATED" ? { kind: "denied", status: 403, reason: "Forbidden" } : { kind: "denied", status: 401, reason: "Unauthorized" };
}

/** The open socket is checked again: it closes when the person's access ends, and stays when the check itself fails. */
async function closeIfDenied(client: WebSocket, request: IncomingMessage, companyId: string) {
  try {
    const access = await socketAccess(request);
    if (access.kind === "denied" || access.kind === "allowed" && access.companyId !== companyId) client.close(1008, "Access ended");
    else if (access.kind === "failed") log.warn({ event: "link_qr_socket_access_check_failed", companyId }, "link_qr_socket_access_check_failed");
  } catch (cause) {
    log.warn({ event: "link_qr_socket_access_check_failed", companyId, err: cause }, "link_qr_socket_access_check_failed");
  }
}

function send(socket: WebSocket, message: LinkQrSocketMessage) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

/** Streams the company's WhatsApp link QR to the seller's signed-in browser. */
export function attachLinkQrSocket(server: Server, hub: LinkQrHub, checkEveryMs = heartbeatMs) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on("upgrade", (request, socket, head) => {
    if (new URL(request.url ?? "/", "http://local").pathname !== linkQrSocketPath) return;
    // Node stops handling errors of an upgraded socket: a browser that resets it while the session is being resolved would otherwise crash the process.
    socket.on("error", (cause) => log.warn({ event: "link_qr_socket_reset", err: cause }, "link_qr_socket_reset"));
    if (!isSameOrigin(request)) return reject(socket, 403, "Forbidden");
    void socketAccess(request).then((access) => {
      if (access.kind === "failed") return reject(socket, 503, "Service Unavailable");
      if (access.kind === "denied") return reject(socket, access.status, access.reason);
      const { companyId } = access;
      sockets.handleUpgrade(request, socket, head, (client) => {
        let alive = true;
        client.on("pong", () => { alive = true; });
        const heartbeat = setInterval(() => {
          if (!alive) return client.terminate();
          alive = false;
          client.ping();
          void closeIfDenied(client, request, companyId);
        }, checkEveryMs);
        const unsubscribe = hub.subscribe(companyId, (qr) => send(client, qr ? { type: "qr", qr } : { type: "cleared" }));
        client.on("close", () => { clearInterval(heartbeat); unsubscribe(); });
        client.on("error", () => client.terminate());
      });
    }).catch((cause: unknown) => {
      log.error({ event: "link_qr_socket_failed", err: cause }, "link_qr_socket_failed");
      reject(socket, 503, "Service Unavailable");
    });
  });
  return sockets;
}
