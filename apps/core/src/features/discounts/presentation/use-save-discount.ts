import { useCallback, useEffect, useState } from "react";
import { useFetcher, useLocation, useNavigate } from "react-router";
import { listReturnPath } from "@core/src/shared/presentation/list-return";
import { useUnsavedChangesGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";
import type { DiscountKind } from "@core/src/features/discounts/domain/discount";
import type { DiscountActionResult, DiscountFailure } from "@core/src/features/discounts/presentation/discount-actions";
import type { Verification } from "@core/src/features/discounts/presentation/discount-model";
import { discountPath } from "@core/src/features/discounts/presentation/discount-paths";
import { useCheck } from "@core/src/features/discounts/presentation/use-check";

/** The message the list shows after a save, carried in the navigation state. */
export type DiscountNotice = Readonly<{ kind: DiscountKind; done: "created" | "saved" }>;

type Body = Readonly<{ id: string; version: number | null }>;

/**
 * Saving a form of «Descuentos»: the action, the verification of a lost answer, the guard against leaving with changes
 * and the way back to the list. A creation returns to the bare list, so its filters never hide it; an edit returns where it came from.
 */
export function useSaveDiscount<B extends Body, Stored>({ kind, formPath, listPath, dirty, verify }: Readonly<{
  kind: DiscountKind; formPath: string; listPath: string; dirty: boolean;
  verify: (stored: Stored | null, sent: B) => Verification;
}>) {
  const fetcher = useFetcher<DiscountActionResult>();
  const navigate = useNavigate();
  const location = useLocation();
  const returnPath = listReturnPath("discounts", location.state, location.pathname);
  const [sent, setSent] = useState<B | null>(null);
  const [failure, setFailure] = useState<DiscountFailure | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [done, setDone] = useState<DiscountNotice["done"] | null>(null);

  // Each answer is applied once, while rendering (the documented way to adjust state to a changed value without an effect).
  const [applied, setApplied] = useState<DiscountActionResult | undefined>(undefined);
  const result = fetcher.data;
  if (result && result !== applied) {
    setApplied(result);
    if (result.ok) setDone(result.created ? "created" : "saved");
    else if (result.code === "IN_DOUBT") setVerifying(true);
    else setFailure(result);
  }

  const onAnswer = useCallback((stored: Stored | null) => {
    if (!sent) return;
    const outcome = verify(stored, sent);
    setVerifying(false);
    if (outcome === "saved") setDone(sent.version === null ? "created" : "saved");
    else setFailure({ ok: false, code: outcome === "changed" ? "DISCOUNT_CHANGED" : "NOT_SENT" });
  }, [sent, verify]);
  useCheck<Stored | null>(verifying && sent ? `${formPath}?check=${sent.id}` : null, onAnswer);

  const busy = fetcher.state !== "idle" || verifying || done !== null;
  // A creation may be stored although it looked lost: «Recargar» then opens that discount, so nothing is created twice.
  const createdPath = sent && sent.version === null ? discountPath(kind, listPath, sent.id) : undefined;
  const guard = useUnsavedChangesGuard({ dirty: done === null && dirty, inDoubt: done === null && (verifying || fetcher.state !== "idle"),
    allowedPath: createdPath });

  useEffect(() => {
    if (done) void navigate(done === "created" ? listPath : returnPath, { state: { notice: { kind, done } satisfies DiscountNotice } });
  }, [done, navigate, listPath, returnPath, kind]);

  return {
    busy, verifying, failure, guard, createdPath, returnPath,
    save(body: B) { setSent(body); setFailure(null); void fetcher.submit(body, { method: "post", encType: "application/json" }); },
    clearFailure: () => setFailure(null),
  };
}
