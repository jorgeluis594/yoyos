import { createRequestHandler } from "@react-router/express";
import express from "express";
import { pathToFileURL } from "node:url";
import { app } from "@core/src/app";
import { warnIfSenderKeyMissing } from "@core/src/features/wallet-payments/infrastructure/sender-key";
import { log } from "@core/src/shared/infrastructure/logger";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { linkQrHub } from "@core/src/features/whatsapp-link/link-qr-hub";
import { attachLinkQrSocket } from "@core/src/features/whatsapp-link/link-qr-socket";
import { requireEmailConfiguration } from "@core/src/shared/emails/composition";

export async function startServer() {
  requireEmailConfiguration();
  warnIfSenderKeyMissing();
  const port = Number(process.env.PORT ?? 3000);
  const build = await import(new URL("../build/server/index.js", import.meta.url).href);
  const { provider } = applicationEventBus();
  await provider.start();
  app.use(express.static("build/client", { index: false }));
  app.all("/{*splat}", createRequestHandler({ build, mode: process.env.NODE_ENV,
    getLoadContext: (req) => build.entry.module.createRequestContext(req.ip, req.hostname),
  }));
  const server = app.listen(port, () => log.info({ event: "server_started", port }, "Core listening"));
  attachLinkQrSocket(server, linkQrHub);
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
    server.close(async () => { await provider.stop(); process.exit(0); });
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await startServer();
