import { rememberedKinds, type VoucherKind } from "@shared/in-store-voucher";

const storageKey = "yoyos:in-store-voucher";
export function rememberVoucherKind(kind: VoucherKind): void {
  if (!rememberedKinds.includes(kind)) return;
  try { window.localStorage.setItem(storageKey, kind); } catch { /* A browser without storage proposes the first one. */ }
}

export function rememberedVoucherKind(): VoucherKind | null {
  try { return rememberedKinds.find((kind) => kind === window.localStorage.getItem(storageKey)) ?? null; } catch { return null; }
}
