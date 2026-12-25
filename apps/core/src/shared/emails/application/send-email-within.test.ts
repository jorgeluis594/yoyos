import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { sendEmailWithin } from "@core/src/shared/emails/application/send-email-within";

const message = { to: "rosa@example.com", subject: "s", html: "h", text: "t", idempotencyKey: "k" };

test("sendEmailWithin reports a send that exceeds the wait as failed", async () => {
  expect(await sendEmailWithin(() => new Promise(() => {}), message, 5)).toEqual(err({ code: "EMAIL_SEND_FAILED", message: "Email send timed out" }));
  expect(await sendEmailWithin(async () => { throw new Error("down"); }, message, 1000)).toEqual(err({ code: "EMAIL_SEND_FAILED", message: "Unable to send email" }));
  expect(await sendEmailWithin(async () => ok({ emailId: "mail-1" }), message, 1000)).toEqual(ok({ emailId: "mail-1" }));
});
