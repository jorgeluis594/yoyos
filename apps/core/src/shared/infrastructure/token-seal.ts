import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** A secret as it exists in the clear, only between the provider adapter and the seal. No read model, domain state or log carries it. */
export type PlainToken = string & { readonly __brand: "PlainToken" };
/** The secret as stored: opaque bytes that only this file can make or open. */
export type SealedToken = Uint8Array<ArrayBuffer> & { readonly __brand: "SealedToken" };
export type TokenSealUnavailable = Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>;
/** Layout of a sealed token: version (1 byte) | iv (12) | tag (16) | ciphertext. */
export type TokenUnreadable = Readonly<{ code: "TOKEN_UNREADABLE"; message: string }>;

const version = 1;
const ivLength = 12;
const tagLength = 16;
const keyLength = 32;

export function sealToken(token: PlainToken, key: Uint8Array): Result<SealedToken, TokenSealUnavailable> {
  if (key.length !== keyLength) return err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "The token key is not 32 bytes" });
  const iv = randomBytes(ivLength);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: tagLength });
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const sealed = new Uint8Array(Buffer.concat([Buffer.from([version]), iv, cipher.getAuthTag(), ciphertext]));
  return ok(sealed as SealedToken);
}

const unreadable = (): Result<never, TokenUnreadable> => err({ code: "TOKEN_UNREADABLE", message: "The saved token cannot be read" });

export function openToken(sealed: SealedToken, key: Uint8Array): Result<PlainToken, TokenUnreadable> {
  if (key.length !== keyLength || sealed.length <= 1 + ivLength + tagLength || sealed[0] !== version) return unreadable();
  const iv = sealed.subarray(1, 1 + ivLength);
  const tag = sealed.subarray(1 + ivLength, 1 + ivLength + tagLength);
  const ciphertext = sealed.subarray(1 + ivLength + tagLength);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: tagLength });
    decipher.setAuthTag(tag);
    return ok(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8") as PlainToken);
  } catch {
    return unreadable();
  }
}
