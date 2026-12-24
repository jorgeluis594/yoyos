import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { emailAddressSchema } from "@core/src/features/users/application/account-links";
import { createSendActivationLink } from "@core/src/features/users/infrastructure/emails/activation-email";
import { formatActivationToken, parseActivationSecret, parseSignupId } from "@core/src/features/users/domain/account-activation";

const to = emailAddressSchema.parse("rosa@example.com");
const token = formatActivationToken(parseSignupId("3f2b8c1a-9d4e-4f6a-8b2c-1a2b3c4d5e6f"), parseActivationSecret("a".repeat(43)));

test("the activation email is in Spanish, carries the link and the expiry, and no received name", async () => {
  const sent: Parameters<SendEmail>[0][] = [];
  const send = createSendActivationLink(async (message) => { sent.push(message); return ok({ emailId: "mail-1" }); }, "http://localhost:3000");
  expect(await send({ to, token, days: 3 })).toEqual(ok(undefined));
  expect(await send({ to, token, days: 1 })).toEqual(ok(undefined));
  const [{ subject, text, html, idempotencyKey }] = sent;
  expect(subject).toBe("Activa tu cuenta de Yoyos y elige tu contraseña");
  expect(html).toContain('<html lang="es"');
  expect(text).toContain("Elige tu contraseña para entrar.");
  expect(html).toContain("Activar mi cuenta");
  expect(text).toContain(`http://localhost:3000/activate-account?token=${token}`);
  expect(text).toMatch(/Correo\s+rosa@example\.com/);
  expect(text).toMatch(/Vence\s+En 3 días/);
  expect(sent[1].text).toMatch(/Vence\s+En 1 día/);
  expect(text).not.toMatch(/Díaz|Kira/);
  expect(sent[1].idempotencyKey).not.toBe(idempotencyKey);
});
