import { comparableText } from "@shared/comparable-text";
import type { ChosenValues, PickerProduct } from "@mobile/features/orders/domain/variant-choice";
import type { CurrentPending, SeenChanges } from "@mobile/features/whatsapp/domain/chat-pendings";

/** What the seller has on screen for one product to resolve. Nothing of it is stored. */
export type PendingChoice = Readonly<{
  /** The latest data of the pending. */
  pending: CurrentPending;
  /** What a write sends: fixed at the first touch and replaced only by a conflict. */
  revision: string;
  seen: SeenChanges | null;
  touched: boolean;
  product: PickerProduct | null;
  /** The seller picked the product: the pending's own data does not replace it. */
  picked: boolean;
  values: ChosenValues;
  quantity: string;
  /** The buyer wrote while the seller was choosing. */
  conflict: boolean;
  /** A write of the seller changed the pending and its new revision has not been read yet. */
  own: boolean;
}>;

/** What arrives marked for a product, given what the buyer said. */
export type MarkedValues = (product: PickerProduct, said: ChosenValues) => ChosenValues;
/** `chosen` plus each previous mark that is still sold with it. */
export type KeptValues = (product: PickerProduct, previous: ChosenValues, chosen: ChosenValues) => ChosenValues;

/** The product the pending is about: only a pending that names one has it. */
export const subjectOf = (pending: CurrentPending): PickerProduct | null => pending.kind === "variant" ? pending.options[0] ?? null : null;

export function startChoice(pending: CurrentPending, marked: MarkedValues): PendingChoice {
  const product = subjectOf(pending);
  return { pending, revision: pending.revision, seen: pending.seen, touched: false, product, picked: false,
    values: product ? marked(product, pending.known) : {}, quantity: String(pending.quantity), conflict: false, own: false };
}

/**
 * The choice after a new read of the same pending. It shows the new data and keeps what the seller chose that still applies.
 * `refused` says core answered that the pending changed, which can happen with the same revision.
 */
export function refreshChoice(previous: PendingChoice, pending: CurrentPending, marked: MarkedValues, kept: KeptValues, refused = false): PendingChoice {
  // The first new revision after a write of the seller is that write, not the buyer.
  const fresh = previous.own && pending.revision !== previous.revision;
  const changed = pending.revision !== previous.revision || refused;
  const subject = subjectOf(pending);
  const subjectChanged = subjectOf(previous.pending)?.id !== subject?.id;
  const keepsPick = previous.picked && previous.product !== null && !(subjectChanged && subject !== null);
  const chosen = keepsPick ? pending.options.find((option) => option.id === previous.product!.id) ?? previous.product : subject;
  // What the pending says now and did not before. The seller's own write can respell a name or a value, as core compares them, or drop one, never add it.
  const before = new Map(Object.entries(previous.pending.known).map(([name, value]) => [comparableText(name), comparableText(value)]));
  const stated = Object.fromEntries(Object.entries(pending.known).filter(([name, value]) => before.get(comparableText(name)) !== comparableText(value)));
  // The buyer can write before the seller's own write is read, so that read is theirs too when it says something new.
  const buyer = !fresh || Object.keys(stated).length > 0 || pending.quantity !== previous.pending.quantity;
  const values = chosen === null ? {}
    : previous.product?.id === chosen.id ? kept(chosen, previous.values, marked(chosen, stated))
    : marked(chosen, pending.known);
  return {
    pending, product: chosen, picked: keepsPick, values,
    quantity: pending.quantity !== previous.pending.quantity ? String(pending.quantity) : previous.quantity,
    revision: previous.touched && !changed ? previous.revision : pending.revision,
    seen: previous.touched && !changed ? previous.seen : pending.seen,
    touched: previous.touched,
    conflict: previous.touched && changed && buyer ? true : previous.conflict,
    own: previous.own && !fresh,
  };
}

export const editChoice = (choice: PendingChoice, edit: Partial<Pick<PendingChoice, "values" | "quantity">>): PendingChoice =>
  ({ ...choice, ...edit, touched: true });

export const pickProduct = (choice: PendingChoice, product: PickerProduct, marked: MarkedValues): PendingChoice =>
  ({ ...choice, product, picked: true, values: marked(product, choice.pending.known), quantity: String(choice.pending.quantity), touched: true });

/** **Cambiar**: back to the options of a doubtful product. */
export const dropProduct = (choice: PendingChoice): PendingChoice => ({ ...choice, product: null, picked: false, values: {}, touched: true });

/** A write of the seller's own changed the pending: the next read is not the buyer's doing. */
export const ownChange = (choice: PendingChoice): PendingChoice => ({ ...choice, conflict: false, own: true });

/** **Preguntar** saves first when it changes what is to be resolved; `undefined` when it saves nothing. */
export function askToSave(choice: PendingChoice): Readonly<{ productId: string | null }> | undefined {
  const { pending, product } = choice;
  if (product !== null && product.id !== subjectOf(pending)?.id) return { productId: product.id };
  return pending.kind === "unrecognized" ? { productId: null } : undefined;
}
