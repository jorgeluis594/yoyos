import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Currency } from "@shared/money";
import type { Product } from "../domain/product";
import { adoptVariant, removeSavedVariant, type EditorDraft, type EditorTier } from "@shared/product-variants";
import { editorProductOf, withDraftStock, withProductStock } from "../domain/product-editor";
import { useFormPhotos, type FormPhotos } from "./use-photo-field";
import type { Upload } from "./use-photo-uploads";
import type { StockWarehouse } from "./use-stock-places";

/** Rejections of one save, by the editor's own ids: rows by `ref`, options and values by id. */
export type EditorErrors = Readonly<{
  rows: Readonly<Record<string, string>>;
  options: Readonly<Record<string, string>>;
  values: Readonly<Record<string, string>>;
}>;
export const noEditorErrors: EditorErrors = { rows: {}, options: {}, values: {} };

type EditorContext = Readonly<{
  draft: EditorDraft | null;
  currency: Currency;
  /** The draft as the session started or was last saved: what renames are compared with. */
  baseline: EditorDraft | null;
  dirty: boolean;
  /** The form's photos: the product's own field and its upload queue. */
  photos: FormPhotos;
  selection: readonly string[];
  /** Volume prices typed for an expanded row of «Variantes» and not yet saved or applied, by row `ref`. */
  rowTiers: Readonly<Record<string, readonly EditorTier[]>>;
  /** Sets the pending tiers of a row; `null` drops them. */
  setRowTiers: (ref: string, tiers: readonly EditorTier[] | null) => void;
  errors: EditorErrors;
  /** The saved product as last read or answered by core: the saved variant detail reuses it and publishes what its actions answer. */
  detail: Product | null;
  publish: (product: Product) => void;
  /** The warehouse whose counts the draft holds and a save replaces; `null` when they are the sum of all. Its name stays readable after the access is lost. */
  warehouse: StockWarehouse | null;
  setWarehouse: (warehouse: StockWarehouse | null) => void;
  /** Shows the saved counts of another warehouse, keeping everything else typed; see `withDraftStock` for the typed counts. */
  recount: (stockOf: (variantId: string) => number, keepTyped: boolean) => void;
  /** Grows whenever stock may have been saved or read again: the units per warehouse are read again. */
  stockRevision: number;
  /** Counts the requests of the variants screen for the product screen, underneath it, to reload the product. */
  reloadRequests: number;
  requestReload: () => void;
  /** A saved variant answered its own save or status change: only that row (draft and baseline) takes the answer, and its product-save error is cleared. */
  adoptVariant: (answered: Product, variantId: string) => void;
  /** A saved variant was deleted: only its row goes, from draft and baseline. */
  removeVariant: (answered: Product, variantId: string) => void;
  /** Starts a new editing session with this draft as the saved starting point. */
  reset: (draft: EditorDraft, currency: Currency) => void;
  setDraft: (draft: EditorDraft) => void;
  setSelection: (selection: readonly string[]) => void;
  setErrors: (errors: EditorErrors) => void;
}>;

const Context = createContext<EditorContext | null>(null);

/**
 * The product editor's draft, shared by the product screen and the Opciones, Variantes and unsaved-variant screens
 * above it. It lives in the products stack, so leaving the stack ends the session.
 */
export function ProductEditorProvider({ children, upload }: { children: ReactNode; upload: Upload }) {
  const photos = useFormPhotos({ upload });
  const [state, setState] = useState<{ draft: EditorDraft | null; baseline: EditorDraft | null; currency: Currency }>({ draft: null, baseline: null, currency: "PEN" });
  const [selection, setSelection] = useState<readonly string[]>([]);
  const [errors, setErrors] = useState<EditorErrors>(noEditorErrors);
  const [rowTiers, setRowTiersState] = useState<Readonly<Record<string, readonly EditorTier[]>>>({});
  const setRowTiers = useCallback((ref: string, tiers: readonly EditorTier[] | null) => setRowTiersState((current) => {
    const { [ref]: _dropped, ...rest } = current;
    return tiers === null ? rest : { ...rest, [ref]: tiers };
  }), []);
  const [detail, publish] = useState<Product | null>(null);
  const [warehouse, setWarehouse] = useState<StockWarehouse | null>(null);
  const [stockRevision, setStockRevision] = useState(0);
  const recount = useCallback((stockOf: (variantId: string) => number, keepTyped: boolean) => {
    setState((current) => ({ ...current, draft: current.draft && withDraftStock(current.draft, stockOf, keepTyped), baseline: current.baseline && withDraftStock(current.baseline, stockOf, keepTyped) }));
    publish((current) => current && withProductStock(current, stockOf));
  }, []);
  const [reloadRequests, setReloadRequests] = useState(0);
  const requestReload = useCallback(() => setReloadRequests((value) => value + 1), []);
  const reset = useCallback((draft: EditorDraft, currency: Currency) => {
    setState({ draft, baseline: draft, currency });
    setSelection([]);
    setErrors(noEditorErrors);
    setRowTiersState({});
    setStockRevision((value) => value + 1);
  }, []);
  const setDraft = useCallback((draft: EditorDraft) => setState((current) => ({ ...current, draft })), []);
  const answer = useCallback((answered: Product, variantId: string, change: (draft: EditorDraft) => EditorDraft) => {
    setState((current) => ({ ...current, draft: current.draft && change(current.draft), baseline: current.baseline && change(current.baseline) }));
    setErrors((current) => {
      const refs = (state.draft?.rows ?? []).filter((row) => row.id === variantId).map((row) => row.ref);
      return { ...current, rows: Object.fromEntries(Object.entries(current.rows).filter(([ref]) => !refs.includes(ref))) };
    });
    publish(answered);
    setStockRevision((value) => value + 1);
  }, [state.draft]);
  const adopt = useCallback((answered: Product, variantId: string) => answer(answered, variantId, (draft) => adoptVariant(draft, editorProductOf(answered), variantId)), [answer]);
  const removeVariant = useCallback((answered: Product, variantId: string) => answer(answered, variantId, (draft) => removeSavedVariant(draft, variantId)), [answer]);
  const value = useMemo(() => ({
    draft: state.draft, baseline: state.baseline, currency: state.currency, photos,
    dirty: state.draft !== null && state.baseline !== null && state.draft !== state.baseline && JSON.stringify(state.draft) !== JSON.stringify(state.baseline),
    selection, rowTiers, setRowTiers, errors, detail, publish, warehouse, setWarehouse, recount, stockRevision, reloadRequests, requestReload, adoptVariant: adopt, removeVariant, reset, setDraft, setSelection, setErrors,
  }), [state, photos, selection, rowTiers, setRowTiers, errors, detail, warehouse, recount, stockRevision, reloadRequests, requestReload, adopt, removeVariant, reset, setDraft]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useProductEditor(): EditorContext {
  const value = useContext(Context);
  if (!value) throw new Error("ProductEditorProvider is required");
  return value;
}
