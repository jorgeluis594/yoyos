import { EventEmitter } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { describe, expect, it } from "vitest";
import { linkQrSocketPath } from "@shared/contracts/whatsapp-link-qr";
import { createLinkQrHub } from "@core/src/features/whatsapp-link/link-qr-hub";
import { attachLinkQrSocket } from "@core/src/features/whatsapp-link/link-qr-socket";

describe("attachLinkQrSocket", () => {
  it("survives a browser that resets the connection while the upgrade is pending", () => {
    const server = createServer();
    attachLinkQrSocket(server, createLinkQrHub());
    const socket = Object.assign(new EventEmitter(), { end: () => undefined }) as unknown as Duplex;
    const request = { url: linkQrSocketPath, headers: { origin: "http://localhost", host: "localhost" } } as IncomingMessage;
    server.emit("upgrade", request, socket, Buffer.alloc(0));
    expect(() => socket.emit("error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }))).not.toThrow();
  });
});
