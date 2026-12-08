import { z } from "zod";
import { walletProviderSchema } from "@shared/wallet-providers";
import { moneySchema } from "@shared/contracts/money";

export const registerWalletPaymentSchema = z.strictObject({ id: z.uuid(), provider: walletProviderSchema, amount: moneySchema,
  senderName: z.string().trim().min(1).max(120), code: z.string().regex(/^[A-Za-z0-9]{1,12}$/).nullable(), occurredAt: z.iso.datetime() });
export const registerWalletPaymentResponseSchema = z.strictObject({ id: z.uuid(), status: z.enum(["created", "duplicate", "expired"]),
  receivedAt: z.iso.datetime() });
export const walletCandidateSchema = z.strictObject({ id: z.uuid(), provider: walletProviderSchema, amount: moneySchema,
  senderName: z.string().min(1).max(120), code: z.string().nullable(), occurredAt: z.iso.datetime() });
export const walletCandidatesResponseSchema = z.strictObject({ candidates: z.array(walletCandidateSchema) });
export const confirmWithWalletPaymentSchema = z.strictObject({ walletPaymentId: z.uuid() });

export type RegisterWalletPaymentRequest = z.infer<typeof registerWalletPaymentSchema>;
export type RegisterWalletPaymentResponse = z.infer<typeof registerWalletPaymentResponseSchema>;
export type WalletCandidateResponse = z.infer<typeof walletCandidateSchema>;
export type WalletCandidatesResponse = z.infer<typeof walletCandidatesResponseSchema>;
export type ConfirmWithWalletPaymentRequest = z.infer<typeof confirmWithWalletPaymentSchema>;
