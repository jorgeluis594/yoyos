import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ProviderToken } from "@core/src/features/invoicing/domain/peru/fiscal-profile";

/** The only form in which the token is stored: version (1 byte) | iv (12) | tag (16) | ciphertext. */
export type SealedToken = Uint8Array<ArrayBuffer> & { readonly __brand: "SealedToken" };
export type TokenSealUnavailable = Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>;
export type TokenUnreadable = Readonly<{ code: "TOKEN_UNREADABLE"; message: string }>;

const version = 1;
const ivLength = 12;
const tagLength = 16;
const keyLength = 32;

export function sealToken(token: ProviderToken, key: Uint8Array): Result<SealedToken, TokenSealUnavailable> {
  if (key.length !== keyLength) return err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "The token key is not 32 bytes" });
  const iv = randomBytes(ivLength);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: tagLength });
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const sealed = new Uint8Array(Buffer.concat([Buffer.from([version]), iv, cipher.getAuthTag(), ciphertext]));
  return ok(sealed as SealedToken);
}

const unreadable = (): Result<never, TokenUnreadable> => err({ code: "TOKEN_UNREADABLE", message: "The saved token cannot be read" });

export function openToken(sealed: SealedToken, key: Uint8Array): Result<ProviderToken, TokenUnreadable> {
  if (key.length !== keyLength || sealed.length <= 1 + ivLength + tagLength || sealed[0] !== version) return unreadable();
  const iv = sealed.subarray(1, 1 + ivLength);
  const tag = sealed.subarray(1 + ivLength, 1 + ivLength + tagLength);
  const ciphertext = sealed.subarray(1 + ivLength + tagLength);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: tagLength });
    decipher.setAuthTag(tag);
    return ok(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8") as ProviderToken);
  } catch {
    return unreadable();
  }
}
