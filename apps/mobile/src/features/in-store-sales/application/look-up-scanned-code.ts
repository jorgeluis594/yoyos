import { ok } from "@shared/functional";
import type { CodeMatch } from "@shared/in-store-sale";
import type { Result } from "@shared/result";
import type { SaleReadError } from "@mobile/features/in-store-sales/domain/sale-reads";

export type ScannedCode = Readonly<{ code: string; type: string }>;
export type FindCode = (code: string, branchId: string | null) => Promise<Result<CodeMatch, SaleReadError>>;

/** The longest code core looks up; a longer one is no product's. */
const maxCodeLength = 100;

/** The other way of writing a UPC-A or an EAN-13: they are one number, with or without a leading zero. */
function otherForm({ code, type }: ScannedCode): string | null {
  if (type !== "upc_a" && type !== "ean13") return null;
  if (/^\d{12}$/.test(code)) return `0${code}`;
  return /^0\d{12}$/.test(code) ? code.slice(1) : null;
}

/** The product of a code: the form the phone read and, only when no product has it, the other. */
export const lookUpScannedCode = (find: FindCode) => async (scanned: ScannedCode, branchId: string | null): Promise<Result<CodeMatch, SaleReadError>> => {
  if (scanned.code.trim() === "" || scanned.code.length > maxCodeLength) return ok(null);
  const found = await find(scanned.code, branchId);
  const other = otherForm(scanned);
  return found.success && found.data === null && other ? find(other, branchId) : found;
};
