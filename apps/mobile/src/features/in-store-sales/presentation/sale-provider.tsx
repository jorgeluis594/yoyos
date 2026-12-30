import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { useTranslation } from "react-i18next";
import { countryCurrencies, isCountry } from "@shared/country";
import type { SaleVariant } from "@shared/in-store-sale";
import { limitReached, saleReducer, totalOf, type SaleAction, type SaleLine } from "@shared/in-store-sale-lines";
import type { SaleMethodsState } from "@shared/in-store-payment-rows";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import { useSaleBranch } from "@mobile/features/branches/sale-ui-composition";
import { useAccess } from "@mobile/features/users/ui-composition";
import type { DraftCustomer } from "@mobile/features/orders/domain/order-draft";
import { saleApi } from "@mobile/features/in-store-sales/composition";
import type { SaleOptions } from "@mobile/features/in-store-sales/domain/sale-reads";
import { useCheckout } from "@mobile/features/in-store-sales/presentation/use-checkout";
import { useSaleCatalog } from "@mobile/features/in-store-sales/presentation/use-sale-catalog";
import { useSaleRegister } from "@mobile/features/in-store-sales/presentation/use-sale-register";

export type ChargeRequestState = "idle" | "waiting" | "open";
/** What became of a product that was read: only `added` changed the sale. */
export type ReadOutcome = "added" | "sold_out" | "max_lines" | "max_quantity" | "charging";

type Person = Readonly<{ id: string; name: string }>;

/** A state that is also read at once, before the screen draws again. */
function useLive<T>(initial: T) {
  const [value, setValue] = useState(initial);
  const live = useRef(value);
  const update = useCallback((next: T) => { live.current = next; setValue(next); }, []);
  return [value, live, update] as const;
}

/** The sale in progress. It lives in the layout, so it stays while other screens are over the sale screen. */
function useSale() {
  const { t } = useTranslation();
  const { state: access } = useAccess();
  const ready = access.status === "ready" ? access : null;
  const currency = ready && isCountry(ready.company.country) ? countryCurrencies[ready.company.country] : "PEN";
  const person: Person = { id: ready?.user.id ?? "", name: ready?.user.name ?? "" };

  const [lines, liveLines, setLines] = useLive<readonly SaleLine[]>([]);
  const [charge, liveCharge, setCharge] = useLive<ChargeRequestState>("idle");
  const [pending, livePending, setPending] = useLive(0);
  /** What the reads and taps that added nothing have to say; one does not replace another. */
  const [notices, liveNotices, setNotices] = useLive<readonly string[]>([]);
  const [customer, setCustomer] = useState<DraftCustomer | null>(null);
  /** The chosen seller, with the name they had when chosen; `null` is the person charging. */
  const [chosenSeller, setChosenSeller] = useState<Person | null>(null);
  const [text, setText] = useState("");
  const [category, setCategory] = useState<string | null>(null);

  const saleBranch = useSaleBranch(lines.length > 0);
  const branchId = saleBranch.branch?.id ?? null;
  const catalog = useSaleCatalog({ branchId, ready: saleBranch.ready, text, category, onBranchRefused: saleBranch.refuse });
  const { restock } = catalog;
  /** The products on screen, whose units are read again with those of the lines. */
  const visible = useRef<readonly string[]>([]);
  const setVisible = useCallback((productIds: readonly string[]) => { visible.current = productIds; }, []);

  const [methods, setMethods] = useState<SaleMethodsState>({ kind: "loading" });
  const readMethods = useRef(0);
  const shownMethods = useRef(0);
  const loadMethods = useCallback(async function load(): Promise<void> {
    const turn = ++readMethods.current;
    const result = await saleApi.methods();
    if (result.success) {
      // An older answer does not replace a newer list, but it does when the newer reads only failed.
      if (turn < shownMethods.current) return;
      shownMethods.current = turn;
      setMethods({ kind: "ready", methods: result.data });
      return;
    }
    // A read that fails keeps what was there.
    if (turn !== readMethods.current) return;
    setMethods((before) => before.kind === "ready" ? before : { kind: "unavailable", retry: () => { setMethods({ kind: "loading" }); void load(); } });
  }, []);
  useEffect(() => { void loadMethods(); }, [loadMethods]);

  const [options, setOptions] = useState<SaleOptions>({ people: [], voucherOptions: null });
  /** An answer arrived: from then on, no voucher options means they could not be read. */
  const [optionsAnswered, setOptionsAnswered] = useState(false);
  const readOptions = useRef(0);
  const loadOptions = useCallback(async (branch: string | null) => {
    const turn = ++readOptions.current;
    const result = await saleApi.options(branch);
    if (turn !== readOptions.current) return;
    setOptionsAnswered(true);
    if (!result.success) return;
    setOptions((before) => ({ people: result.data.people, voucherOptions: result.data.voucherOptions ?? before.voucherOptions }));
  }, []);
  useEffect(() => { if (saleBranch.ready) void loadOptions(branchId); }, [saleBranch.ready, branchId, loadOptions]);
  const { register, readRegister } = useSaleRegister(branchId, saleBranch.ready, saleBranch.refuse);
  /** Set once the charge is built, so that emptying the sale can settle what was kept of it. */
  const emptied = useRef<() => void>(() => {});

  const dispatch = useCallback((action: SaleAction) => {
    if (liveCharge.current === "open") return;
    setLines(saleReducer(liveLines.current, action));
    // With no products left there is nothing to charge: a **Cobrar** still waiting is forgotten.
    if (liveLines.current.length === 0) { setCharge("idle"); emptied.current(); }
  }, [liveCharge, liveLines, setLines, setCharge]);

  // Another branch has other units: the lines stay and the ones it is short of are marked.
  const readFor = useRef(branchId);
  useEffect(() => {
    if (branchId === null || readFor.current === branchId) return;
    const first = readFor.current === null && liveLines.current.length === 0;
    readFor.current = branchId;
    if (first) return;
    setChosenSeller(null);
    setNotices([]);
    const ids = liveLines.current.map((line) => line.variant.variantId);
    if (ids.length === 0) return;
    void saleApi.stock(branchId, ids).then((result) => {
      // The charge reads the stock again, so an unread figure never lets a short sale through.
      if (readFor.current === branchId && result.success) setLines(saleReducer(liveLines.current, { type: "short", lines: result.data }));
    });
  }, [branchId, liveLines, setLines, setNotices]);

  /** The branch and seller of a kept sale, taken once the places are read. */
  const [restored, setRestored] = useState<Readonly<{ branchId: string; seller: Person | null }> | null>(null);
  useEffect(() => {
    if (!restored || saleBranch.kind === "loading" || saleBranch.kind === "unavailable") return;
    if (saleBranch.kind === "branches") {
      readFor.current = restored.branchId;
      saleBranch.review(restored.branchId, false);
      setChosenSeller(restored.seller);
    }
    setRestored(null);
  }, [restored, saleBranch]);

  const reread = async () => {
    void loadMethods();
    if (!saleBranch.ready) return;
    void loadOptions(branchId);
    const ids = new Set(liveLines.current.map((line) => line.variant.variantId));
    for (const product of catalog.products) if (visible.current.includes(product.productId)) for (const variant of product.variants) ids.add(variant.variantId);
    if (ids.size === 0) return;
    const result = await saleApi.stock(branchId, [...ids]);
    if (!result.success || readFor.current !== branchId) return;
    restock(result.data);
    if (liveLines.current.length > 0) setLines(saleReducer(liveLines.current, { type: "short", lines: result.data }));
  };
  const latestReread = useRef(reread);
  useEffect(() => { latestReread.current = reread; });
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") void latestReread.current(); });
    return () => subscription.remove();
  }, []);

  /** A product that did not get in: a **Cobrar** waiting for it does not open, so it cannot leave uncharged unseen. */
  const addedNothing = (said: string) => {
    setNotices([...liveNotices.current, said]);
    if (liveCharge.current === "waiting") setCharge("idle");
  };
  // A new read or tap clears what was said, unless an earlier read is still being looked up.
  const clearNotices = () => { if (livePending.current === 0) setNotices([]); };

  /** Why one more unit of a variant does not enter the sale, if it does not. */
  const keptOut = (variant: SaleVariant): Exclude<ReadOutcome, "added"> | null => {
    // The total already shown in the charge never changes.
    if (liveCharge.current === "open") return "charging";
    if (variant.available <= 0) return "sold_out";
    const limit = limitReached(liveLines.current, variant.variantId);
    return limit && (limit === "lines" ? "max_lines" : "max_quantity");
  };
  const addRead = (variant: SaleVariant): ReadOutcome => {
    const refused = keptOut(variant);
    if (refused) return refused;
    dispatch({ type: "add", variant });
    return "added";
  };
  const lineOf = (variantId: string) => liveLines.current.find((line) => line.variant.variantId === variantId);
  /** The quantity chosen for a product, which may have left the sale meanwhile; 0 takes it out. */
  const setQuantity = (variant: SaleVariant, quantity: number) => {
    const { variantId } = variant;
    if (quantity === 0) return dispatch({ type: "remove", variantId });
    if (!lineOf(variantId)) dispatch({ type: "add", variant });
    dispatch({ type: "quantity", variantId, quantity });
  };
  /** What the camera added to this sale, by the code read: reading one of these products again never adds by itself. */
  const read = useRef(new Map<string, SaleVariant>());
  const scans = {
    keep: (code: string, variant: SaleVariant) => { read.current.set(code, variant); },
    of: (code: string) => read.current.get(code),
    has: (variantId: string) => [...read.current.values()].some((variant) => variant.variantId === variantId),
  };
  /** A sale emptied with reads in flight leaves them behind. */
  const saleNumber = useRef(0);
  /** Answers whether the sale the read began in is still this one; when it is not, the read says nothing more. */
  const beginRead = () => {
    clearNotices();
    setPending(livePending.current + 1);
    const mine = saleNumber.current;
    return () => mine === saleNumber.current;
  };
  /** `said` is why the read added nothing, when the sale has to say it: the camera is no longer open. */
  const endRead = (said?: string) => {
    if (said !== undefined) addedNothing(said);
    setPending(Math.max(0, livePending.current - 1));
    if (livePending.current === 0 && liveCharge.current === "waiting") setCharge("open");
  };
  /** A tap on a product or on one of its combinations. */
  const pick = (variant: SaleVariant) => {
    clearNotices();
    const outcome = addRead(variant);
    if (outcome === "max_lines") addedNothing(t("inStoreSale.limits.lines", { name: variant.productName, max: maxOrderLines }));
    if (outcome === "max_quantity") addedNothing(t("inStoreSale.limits.quantity", { name: variant.productName, max: maxOrderLineQuantity }));
  };
  /** **Cobrar**: it waits for the reads still being looked up. */
  const requestCharge = () => {
    if (liveLines.current.length === 0 || liveCharge.current !== "idle") return;
    setCharge(livePending.current === 0 ? "open" : "waiting");
  };
  const closeCharge = useCallback(() => setCharge("idle"), [setCharge]);

  /** The next sale starts empty, for «Público general», the person charging and the remembered branch. */
  const emptySale = () => {
    saleNumber.current += 1;
    read.current.clear();
    setCharge("idle");
    setPending(0);
    setLines([]);
    setNotices([]);
    setCustomer(null);
    setChosenSeller(null);
    setText("");
    setCategory(null);
    saleBranch.reset();
  };

  const seller = chosenSeller ?? person;
  const team = options.people.some((item) => item.id === person.id) ? options.people : [person, ...options.people];
  // A later read can lack the chosen one: they stay until the charge refuses them.
  const sellers = team.some((item) => item.id === seller.id) ? team : [...team, seller];
  const units = useMemo(() => {
    const count = new Map<string, number>();
    for (const { variant, quantity } of lines) count.set(variant.productId, (count.get(variant.productId) ?? 0) + quantity);
    return count;
  }, [lines]);

  const chosen = useRef<Person | null>(null);
  const checkout = useCheckout({
    access: { companyId: ready?.company.id ?? "", personId: person.id },
    lines: () => liveLines.current, setLines, closeCharge, openChargeRequest: () => setCharge("open"),
    total: totalOf(lines, currency), methods, reloadMethods: () => { void loadMethods(); },
    voucherOptions: options.voucherOptions, reloadOptions: () => { void loadOptions(branchId); },
    register, readRegister: () => { void readRegister(); },
    customer, setCustomer, seller, chooseSeller: (next) => { chosen.current = next; setChosenSeller(next); },
    branch: saleBranch.branch, refuseBranch: saleBranch.refuse,
    restoreBranch: (id) => setRestored({ branchId: id, seller: chosen.current }),
    refreshCatalog: catalog.refresh, emptySale,
  });
  useEffect(() => {
    emptied.current = () => {
      if (checkout.checkout.step === "selling" && checkout.checkout.attempt) void checkout.discard(true);
    };
  });

  return {
    register, readRegister, checkout, currency, lines, units, total: totalOf(lines, currency), dispatch, pick,
    customer, setCustomer: (next: DraftCustomer | null) => { setCustomer(next); checkout.resetBuyer(); }, seller, sellers, chooseSeller: (id: string) => setChosenSeller(sellers.find((item) => item.id === id) ?? null),
    voucherOptions: options.voucherOptions, vouchersFailed: options.voucherOptions === null && optionsAnswered,
    reloadOptions: () => { void loadOptions(branchId); }, methods, saleBranch, branchId,
    catalog, text, setText, category, setCategory, setVisible,
    notices, pending, beginRead, addRead, endRead, keptOut, lineOf, setQuantity, scans, charge, requestCharge, closeCharge, emptySale,
  };
}

export type InStoreSale = ReturnType<typeof useSale>;

const Context = createContext<InStoreSale | null>(null);

export function InStoreSaleProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useSale()}>{children}</Context.Provider>;
}

export function useInStoreSale(): InStoreSale {
  const sale = useContext(Context);
  if (!sale) throw new Error("InStoreSaleProvider is required");
  return sale;
}
