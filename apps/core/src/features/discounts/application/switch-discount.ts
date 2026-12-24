import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { discountState, type DiscountPeriod, type DiscountState } from "@shared/discounts";
import type { DiscountError, DiscountKind } from "@core/src/features/discounts/domain/discount";

export type SwitchDiscountDependencies = Readonly<{
  transaction: <T>(work: () => Promise<Result<T, DiscountError>>) => Promise<Result<T, DiscountError>>;
  lockPeriod: (kind: DiscountKind, id: string) => Promise<Result<DiscountPeriod | null, DiscountError>>;
  writeSwitch: (kind: DiscountKind, id: string, switchedOff: boolean) => Promise<Result<void, DiscountError>>;
  today: () => string;
}>;

/** Switching does not change the version: an open form saves only the content. Repeating it is harmless. */
export function switchDiscount(input: Readonly<{ kind: DiscountKind; id: string; on: boolean }>, deps: SwitchDiscountDependencies): Promise<Result<Readonly<{ state: DiscountState }>, DiscountError>> {
  return deps.transaction<Readonly<{ state: DiscountState }>>(async () => {
    const locked = await deps.lockPeriod(input.kind, input.id);
    if (!locked.success) return locked;
    if (!locked.data) return err<DiscountError>({ code: "DISCOUNT_NOT_FOUND", message: "Discount not found" });
    const today = deps.today();
    if (discountState(locked.data, today) === "ended") return err<DiscountError>({ code: "DISCOUNT_ENDED", message: "The discount ended" });
    const written = await deps.writeSwitch(input.kind, input.id, !input.on);
    return written.success ? ok({ state: discountState({ ...locked.data, switchedOff: !input.on }, today) }) : written;
  });
}
