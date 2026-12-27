import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useTranslation } from "react-i18next";
import { chargeReducer, initialCharge, newAttempt, type Attempt, type ChargeEvent, type ChargeState, type Sent } from "@shared/in-store-charge";
import { checkRows, firstRows, isCashRow, rowsFor, type EditedRows, type PaymentRow, type SaleMethodsState } from "@shared/in-store-payment-rows";
import { saleReducer, type SaleLine } from "@shared/in-store-sale-lines";
import type { ChargedSale, SaleVoucher, VoucherIssue, VoucherOptions } from "@shared/in-store-sale";
import { prefilled, untouchedVoucher, voucherKindOf, voucherRequestOf, type VoucherCustomer, type VoucherInput, type VoucherKind } from "@shared/in-store-voucher";
import type { Money } from "@shared/money";
import { useToast } from "@mobile/components/ui/toast";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { chargeSale, verifyCharge, type ChargeDependencies, type ChargeProgress } from "@mobile/features/in-store-sales/application/charge-sale";
import { discardCharge, resumeCharge } from "@mobile/features/in-store-sales/application/resume-charge";
import { chargeDependencies, keptCharges, newId, voucherPreference } from "@mobile/features/in-store-sales/composition";
import type { ChargeAccess, KeptCharge, KeptRead } from "@mobile/features/in-store-sales/domain/kept-charge";
import type { RefusedCharge, SettledCharge } from "@mobile/features/in-store-sales/domain/settled-charge";
import type { SaleRegister } from "@mobile/features/in-store-sales/presentation/use-sale-register";
import type { DraftCustomer } from "@mobile/features/orders/domain/order-draft";

type Person = Readonly<{ id: string; name: string }>;

/** What a sale lends to its charge. */
export type CheckoutSale = Readonly<{
  access: ChargeAccess;
  lines: () => readonly SaleLine[];
  setLines: (lines: readonly SaleLine[]) => void;
  closeCharge: () => void;
  openChargeRequest: () => void;
  total: Money;
  methods: SaleMethodsState;
  reloadMethods: () => void;
  voucherOptions: VoucherOptions | null;
  reloadOptions: () => void;
  register: SaleRegister;
  readRegister: () => void;
  customer: DraftCustomer | null;
  setCustomer: (customer: DraftCustomer | null) => void;
  seller: Person;
  chooseSeller: (seller: Person | null) => void;
  branch: Person | null;
  refuseBranch: () => void;
  /** The branch a kept sale was made in, to take once the places are read. */
  restoreBranch: (branchId: string) => void;
  refreshCatalog: () => void;
  emptySale: () => void;
}>;

export type Said = Readonly<{ text: string; error: boolean }>;

const voucherCustomer = (customer: DraftCustomer | null): VoucherCustomer => customer ?? { kind: "none" };
const inDoubtSteps: readonly ChargeState["step"][] = ["charging", "verifying", "unverified"];

/** The charge of the sale in progress: its payments and voucher, sending it, and settling what came back. */
export function useCheckout(sale: CheckoutSale) {
  const { t } = useTranslation();
  const money = useMoney();
  const toast = useToast();
  const live = useRef(sale);
  useEffect(() => { live.current = sale; });

  const [state, setState] = useState<ChargeState>(initialCharge);
  const current = useRef(state);
  const dispatch = useCallback((event: ChargeEvent) => setState((current.current = chargeReducer(current.current, event))), []);

  const [editedRows, setEditedRows] = useState<EditedRows | null>(null);
  const [voucher, setVoucher] = useState<VoucherInput>(untouchedVoucher);
  const [remembered, setRemembered] = useState<VoucherKind | null>(null);
  const [issues, setIssues] = useState<readonly VoucherIssue[]>([]);
  const [said, setSaid] = useState<Said | null>(null);
  /** The kept charge is being looked for: nothing is sold before. */
  const [resuming, setResuming] = useState(true);
  /** A refusal that the lines explain: the sale opens to show them. */
  const [showLines, setShowLines] = useState(0);
  /** The person left from the charge screen: the sale leaves too once it is on screen. */
  const [exited, setExited] = useState(false);

  useEffect(() => { void voucherPreference.read().then(setRemembered); }, []);

  const returnedAt = useRef<number | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") returnedAt.current = Date.now(); });
    return () => subscription.remove();
  }, []);
  const deps = useCallback((): ChargeDependencies => ({ ...chargeDependencies, returnedAt: () => returnedAt.current }), []);

  /** What is running is given up when the person leaves; what is kept stays. */
  const running = useRef(new AbortController());
  useEffect(() => {
    if (running.current.signal.aborted) running.current = new AbortController();
    return () => running.current.abort();
  }, []);

  const { total, methods, voucherOptions, customer } = sale;
  const rows = editedRows ? rowsFor(editedRows, total) : firstRows(methods, total);
  const check = checkRows(rows, total, isCashRow(methods));
  const kind = voucherOptions === null ? "none" : voucherKindOf(voucher.kind, voucherOptions, remembered);
  const fields = prefilled(voucherCustomer(customer));
  const consumer = voucher.consumer ?? fields.consumer;
  const business = voucher.business ?? fields.business;

  const clearPayments = () => {
    setEditedRows(null);
    setVoucher(untouchedVoucher);
    setIssues([]);
  };

  /** The charge on its way, to verify it again also when the phone no longer has it. */
  const held = useRef<KeptRead | null>(null);

  /** Set while a confirmed charge is not on the phone yet; leaving waits for it. */
  const keeping = useRef<Promise<void> | null>(null);
  const [holdingLeave, setHoldingLeave] = useState(false);

  /** Brings the state to the recorded sale, also when what was on screen was not being charged. */
  const record = (recorded: ChargedSale, kept: KeptRead) => {
    if (current.current.step === "issuing" || current.current.step === "charged") return;
    if (current.current.step === "selling") {
      dispatch({ type: "new_sale" });
      dispatch({ type: "open", attempt: attemptOf(kept) });
      dispatch({ type: "confirm", sent: sentOf(kept) });
    }
    dispatch({ type: "recorded", sale: recorded });
  };
  const sentOf = (kept: KeptRead): Sent => kept.charge ? { ...kept.charge.sent, at: Date.now() }
    // Without its parts only the kind of voucher is known: the total of zero keeps any change off the screen.
    : { total: { amount: 0, currency: live.current.total.currency }, change: null, at: Date.now(), voucher: { kind: kept.voucher } as SaleVoucher,
      customerName: "", voucherOffered: false };
  const attemptOf = (kept: KeptRead): Attempt => kept.charge?.attempt ?? { orderId: kept.orderId, paymentIds: [], documentId: "" };

  /** The recorded sale leaves the screen as charged. */
  const finished = (settled: Extract<SettledCharge, { kind: "recorded" }>, kept: KeptRead, emptied = false) => {
    record(settled.sale, kept);
    if (settled.voucher !== "none") dispatch({ type: "voucher_done", outcome: settled.voucher });
    // Where nothing was offered, nobody chose «Sin comprobante».
    if (kept.charge?.sent.voucherOffered) {
      const used = kept.charge.sent.voucher.kind;
      void voucherPreference.save(used).then(() => voucherPreference.read().then(setRemembered));
    }
    clearPayments();
    setSaid(null);
    // A product added while an emptied sale was being discarded is not thrown away.
    if (!emptied || live.current.lines().length === 0) live.current.emptySale();
    live.current.refreshCatalog();
  };

  /** A sale read back from the phone, on screen as it was sent. */
  const restore = (charge: KeptCharge) => {
    const at = live.current;
    at.setLines(charge.lines);
    at.setCustomer(charge.customer);
    at.chooseSeller(charge.seller);
    if (charge.branch) at.restoreBranch(charge.branch.id);
    setEditedRows({ rows: charge.rows, total: charge.sent.total });
    setVoucher(charge.voucher);
  };

  /** Nothing was recorded: what each refusal does to the sale and to the charge. */
  const refused = (error: RefusedCharge) => {
    const at = live.current;
    dispatch({ type: "not_recorded" });
    const close = (text: string | null) => { at.closeCharge(); setSaid(text === null ? null : { text, error: false }); };
    const stay = (text: string) => setSaid({ text, error: true });
    // The catalog showed older units or prices than the ones that refused the charge.
    if (error.code === "TOTAL_CHANGED" || error.code === "INSUFFICIENT_STOCK" || error.code === "VARIANT_NOT_FOUND") at.refreshCatalog();
    switch (error.code) {
      case "TOTAL_CHANGED":
        at.setLines(saleReducer(at.lines(), { type: "repriced", lines: error.lines }));
        return close(t("inStoreSale.refused.totalChanged", { total: money(error.total) }));
      case "INSUFFICIENT_STOCK":
        at.setLines(saleReducer(at.lines(), { type: "short", lines: error.lines }));
        setShowLines((times) => times + 1);
        return close(error.lines.length > 0 ? null : t("inStoreSale.refused.stock"));
      case "VARIANT_NOT_FOUND":
        at.setLines(saleReducer(at.lines(), { type: "unavailable", variantId: error.variantId }));
        setShowLines((times) => times + 1);
        return close(t("inStoreSale.refused.variant"));
      case "REGISTER_CLOSED":
        at.readRegister();
        return close(t("inStoreSale.register.closedMeanwhile"));
      case "PAYMENT_METHOD_NOT_FOUND":
        at.reloadMethods();
        setEditedRows({ total: at.total, rows: rows.map((row) => row.paymentMethodId === error.paymentMethodId ? { ...row, paymentMethodId: null } : row) });
        return stay(t("inStoreSale.refused.method"));
      case "BRANCH_NOT_ALLOWED":
        at.refuseBranch();
        at.reloadOptions();
        return close(null);
      case "SELLER_NOT_IN_BRANCH":
        at.reloadOptions();
        return close(t("inStoreSale.refused.sellerBranch", { name: at.seller.name }));
      case "SELLER_NOT_ACTIVE":
        at.chooseSeller(null);
        at.reloadOptions();
        return close(t("inStoreSale.refused.seller", { name: at.seller.name }));
      case "INVALID_BUYER": return setIssues(error.issues);
      case "PROFILE_INCOMPLETE": case "TOKEN_REFUSED": case "INVOICING_UNAVAILABLE":
        at.reloadOptions();
        return stay(t(error.code === "PROFILE_INCOMPLETE" ? "inStoreSale.voucher.incomplete" : "inStoreSale.voucher.unavailable"));
      case "UNAUTHENTICATED": case "ACCESS_DEACTIVATED": case "PERMISSION_DENIED": case "FEATURE_OFF": case "RATE_LIMITED":
        return stay(t("operationError"));
      default: return stay(t("inStoreSale.refused.invalid"));
    }
  };

  /** What became of a charge, whichever way it was settled. */
  const settle = (settled: SettledCharge, kept: KeptRead) => {
    switch (settled.kind) {
      case "recorded": return finished(settled, kept);
      case "refused": return refused(settled.error);
      case "not_sent": case "cannot_keep":
        dispatch({ type: "not_recorded" });
        return setSaid({ text: t(settled.kind === "not_sent" ? "inStoreSale.charge.notSent" : "inStoreSale.charge.cannotKeep"), error: true });
      case "not_recorded": {
        dispatch({ type: "not_recorded" });
        // A sale looked for on opening the app is not on screen yet: its charge comes back as it was.
        if (live.current.lines().length === 0) {
          if (!kept.charge) return dispatch({ type: "new_sale" });
          restore(kept.charge);
          live.current.openChargeRequest();
          return setSaid({ text: t("inStoreSale.refused.notRecorded"), error: true });
        }
        live.current.closeCharge();
        return setSaid({ text: t("inStoreSale.refused.notRecorded"), error: false });
      }
      case "unverified":
        dispatch({ type: "lost" });
        dispatch({ type: "cannot_verify" });
        return setSaid(null);
    }
  };

  const progress = (kept: () => KeptRead): ChargeProgress => ({
    signal: running.current.signal,
    onVerifying: () => dispatch({ type: "lost" }),
    onIssuing: (recorded) => record(recorded, kept()),
    onEarlierRecorded: ({ number }) => toast({ message: t("inStoreSale.charge.earlierRecorded", { number }) }),
  });

  const confirm = async () => {
    const at = live.current;
    const { step } = current.current;
    if (step !== "selling" || !current.current.attempt || at.register.status !== "open" || at.methods.kind !== "ready" || at.voucherOptions === null || !check.valid) return;
    const { attempt } = current.current;
    const buyer = voucherRequestOf(kind, voucher, voucherCustomer(at.customer));
    const charge: KeptCharge = {
      attempt, shiftId: at.register.shiftId, lines: at.lines(), rows, voucher, customer: at.customer, seller: at.seller, branch: at.branch,
      sent: { total: at.total, change: check.change, voucher: buyer, customerName: at.customer?.name ?? "", voucherOffered: at.voucherOptions !== "unavailable" },
    };
    setSaid(null);
    setIssues([]);
    dispatch({ type: "confirm", sent: { ...charge.sent, at: Date.now() } });
    const kept: KeptRead = { orderId: attempt.orderId, voucher: buyer.kind, charge };
    held.current = kept;
    const controller = running.current;
    let release = () => {};
    keeping.current = new Promise<void>((resolve) => { release = resolve; });
    const onKept = () => { keeping.current = null; release(); };
    try {
      const settled = await chargeSale(charge, at.access, deps(), { ...progress(() => kept), onKept });
      if (!controller.signal.aborted) settle(settled, kept);
    } finally {
      // It ended without being kept: whoever waits finds how.
      onKept();
    }
  };

  /** **Verificar de nuevo** */
  const checkAgain = async () => {
    if (current.current.step !== "unverified") return;
    setSaid(null);
    dispatch({ type: "check_again" });
    const kept = held.current;
    if (!kept) return dispatch({ type: "cannot_verify" });
    const controller = running.current;
    const settled = await verifyCharge(deps(), live.current.access, kept, progress(() => kept));
    if (controller.signal.aborted) return;
    if (settled.kind === "not_recorded" && !kept.charge) await keptCharges.forget(live.current.access, kept.orderId);
    settle(settled, kept);
  };

  // Once, on opening the sale: a charge left without an end is looked for before the catalog is used.
  const resume = async () => {
    const controller = running.current;
    let kept: KeptRead | null = null;
    const resumed = await resumeCharge(live.current.access, deps(), {
      ...progress(() => kept!),
      onKept: (read) => {
        kept = read;
        held.current = read;
        dispatch({ type: "new_sale" });
        dispatch({ type: "open", attempt: attemptOf(read) });
        dispatch({ type: "confirm", sent: sentOf(read) });
        dispatch({ type: "lost" });
        setResuming(false);
      },
    });
    if (controller.signal.aborted) return;
    setResuming(false);
    if (resumed) settle(resumed.settled, resumed.kept);
  };
  const latestResume = useRef(resume);
  useEffect(() => { void latestResume.current(); }, []);

  /** Nothing of this charge goes on: the next one takes new ids. */
  const dropCharge = () => {
    dispatch({ type: "new_sale" });
    clearPayments();
    setSaid(null);
  };

  /** An emptied sale is being settled: emptying again meanwhile adds nothing. */
  const settlingEmptied = useRef(false);

  /**
   * **Descartar venta**, or every product removed (`emptied`): a charge that may have been recorded is looked for once more.
   * `stay`: it was, and it is shown as charged.
   */
  const discard = async (emptied = false): Promise<"leave" | "stay"> => {
    if (emptied) {
      if (settlingEmptied.current) return "leave";
      if (!keptCharges.has(live.current.access)) {
        dropCharge();
        return "leave";
      }
      // Nothing is sold before the kept charge is read, or the answer would fall on the next sale.
      settlingEmptied.current = true;
      setResuming(true);
    }
    try {
      const found = await discardCharge(live.current.access, deps(), { signal: running.current.signal });
      if (found.kind === "recorded") {
        finished(found.settled, found.kept, emptied);
        return "stay";
      }
      dropCharge();
      if (!emptied) live.current.emptySale();
      return "leave";
    } finally {
      if (emptied) {
        settlingEmptied.current = false;
        setResuming(false);
      }
    }
  };

  /** A new attempt once the charge screen first opens; the same ids from then until the sale ends. */
  const open = useCallback(() => {
    dispatch({ type: "open", attempt: newAttempt(newId) });
    setIssues([]);
  }, [dispatch]);

  /**
   * The person agreed to leave a charge in doubt. `stay`: the answer arrived while they were asked, so nothing is given up and
   * they see what it was.
   */
  const abandon = async (leaveSale: boolean): Promise<"leave" | "stay"> => {
    if (keeping.current) {
      setHoldingLeave(true);
      await keeping.current;
      setHoldingLeave(false);
    }
    if (!inDoubtSteps.includes(current.current.step)) return "stay";
    running.current.abort();
    if (leaveSale) setExited(true);
    return "leave";
  };

  /** Back on a sale whose verification was given up, without having left it: it is looked for again. */
  const takeUp = () => {
    if (!running.current.signal.aborted || exited) return;
    running.current = new AbortController();
    const { step } = current.current;
    if (step === "charging") dispatch({ type: "lost" });
    if (step === "charging" || step === "verifying") dispatch({ type: "cannot_verify" });
    void checkAgain();
  };

  return {
    takeUp,
    checkout: state, doubt: inDoubtSteps.includes(state.step), resuming, exited, said, setSaid, showLines,
    rows, check, setRows: (next: readonly PaymentRow[]) => { setSaid(null); setEditedRows({ rows: next, total }); },
    voucherKind: kind, consumer, business, issues,
    chooseVoucher: (next: VoucherKind) => { setIssues([]); setSaid(null); setVoucher({ ...voucher, kind: next }); },
    setConsumer: (next: typeof consumer) => { setIssues((all) => stillWrong(all, consumer, next)); setVoucher({ ...voucher, consumer: next }); },
    setBusiness: (next: typeof business) => { setIssues((all) => stillWrong(all, business, next)); setVoucher({ ...voucher, business: next }); },
    /** Another customer brings other billing data. */
    resetBuyer: () => setVoucher((before) => ({ ...before, consumer: null, business: null })),
    open, confirm, checkAgain, discard, abandon, holdingLeave,
    newSale: () => dispatch({ type: "new_sale" }),
  };
}

/** A corrected field loses its error; the document number's depends on the document type too, and an incomplete pair on either half. */
function stillWrong(issues: readonly VoucherIssue[], before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): readonly VoucherIssue[] {
  return issues.filter((issue) => before[issue.field] === after[issue.field] && !(issue.field === "documentNumber" && before.documentType !== after.documentType)
    && !(issue.rule === "incomplete" && (before.documentNumber !== after.documentNumber || before.name !== after.name)));
}

export type Checkout = ReturnType<typeof useCheckout>;
