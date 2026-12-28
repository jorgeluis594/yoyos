import { z } from "zod";
import {
  bluetoothAddressPattern, bluetoothNameMaxLength, checkLabelPrinter, labelPrinterIdentityMaxLength,
  knownLabelPrinters, type LabelPrinter, type LabelPrinterAdapter,
} from "@shared/label-printer";
import { parseLocalNetworkAddress, type LocalNetworkAddress } from "@shared/local-network-address";

export const localNetworkAddressSchema = z.custom<LocalNetworkAddress>((value) => typeof value === "string" && parseLocalNetworkAddress(value).success);

export const printerIdentitySchema = z.strictObject({
  kind: z.enum(["serial", "mac"]),
  value: z.string().min(1).max(labelPrinterIdentityMaxLength),
});

const connectionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("wifi"), address: localNetworkAddressSchema, identity: printerIdentitySchema }),
  z.strictObject({ kind: z.literal("network"), address: localNetworkAddressSchema }),
  z.strictObject({ kind: z.literal("bluetooth"), address: z.string().regex(bluetoothAddressPattern), name: z.string().max(bluetoothNameMaxLength).nullable() }),
]);

export const labelPrinterSchema = z.strictObject({
  adapter: z.enum(Object.keys(knownLabelPrinters) as [LabelPrinterAdapter, ...LabelPrinterAdapter[]]),
  model: z.string().nullable(),
  connection: connectionSchema,
}).refine((printer) => checkLabelPrinter(printer).success, "Unknown printer, connection or model") satisfies z.ZodType<LabelPrinter>;

export const labelPrinterQuerySchema = z.strictObject({ branchId: z.uuid().optional() });

export const saveLabelPrinterSchema = z.strictObject({ branchId: z.uuid().nullable(), printer: labelPrinterSchema });

export const labelPrinterResponseSchema = z.strictObject({
  branch: z.strictObject({ id: z.uuid(), name: z.string().min(1) }).nullable(),
  printer: labelPrinterSchema.nullable(),
});

export const refreshLabelPrinterAddressSchema = z.strictObject({
  branchId: z.uuid().nullable(), identity: printerIdentitySchema, address: localNetworkAddressSchema,
});

export const refreshLabelPrinterAddressResponseSchema = z.strictObject({ updated: z.boolean() });

export type SaveLabelPrinterBody = z.infer<typeof saveLabelPrinterSchema>;
export type LabelPrinterResponse = z.infer<typeof labelPrinterResponseSchema>;
export type RefreshLabelPrinterAddressBody = z.infer<typeof refreshLabelPrinterAddressSchema>;
export type RefreshLabelPrinterAddressResponse = z.infer<typeof refreshLabelPrinterAddressResponseSchema>;
