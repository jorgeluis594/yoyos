import express, { Router, type Request, type Response } from "express";
import { cutMessagingConnection } from "@core/src/features/messaging-connection/composition";
import { messagingNotices, receiveNotice as storeMessages } from "@core/src/features/messaging-connection/notice-composition";
import { log } from "@core/src/shared/infrastructure/logger";

const path = "/messaging-channel/notices";

/** The provider's check of the notice address. */
function checkAddress(request: Request, response: Response) {
  const challenge = messagingNotices.addressChallenge(request.query);
  if (challenge === null) return void response.sendStatus(403);
  response.type("text/plain").send(challenge);
}

/**
 * Handled in the request, without a queue. An unproven body is not parsed. 503 makes the provider send it again, which is safe;
 * a proven body that cannot be read answers 200, since a retry brings the same one.
 */
async function receiveNotice(request: Request, response: Response) {
  const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
  const reason = messagingNotices.signatureRefusal(body, request.get("x-hub-signature-256"));
  if (reason !== null) {
    log.warn({ event: "messaging_notice_refused", reason }, "messaging_notice_refused");
    return void response.sendStatus(403);
  }
  const notices = messagingNotices.read(body);
  if (notices.invalid > 0) {
    const field = notices.invalidFields.join(",") || undefined;
    log.error({ event: "messaging_notice_invalid", invalidCount: notices.invalid, field }, "messaging_notice_invalid");
  }
  let failed = false;
  for (const cut of notices.cuts) failed = !(await cutMessagingConnection(cut)).success || failed;
  // The cuts first: what was sent before one still enters.
  failed = !(await storeMessages(notices.delivery)).success || failed;
  response.sendStatus(failed ? 503 : 200);
}

export const noticeRoutes = Router();
noticeRoutes.get(path, checkAddress);
// 3 MB is the provider's largest notice. Compressed bodies are refused: the signature is over the bytes sent.
noticeRoutes.post(path, express.raw({ type: () => true, limit: "3mb", inflate: false }), receiveNotice);
