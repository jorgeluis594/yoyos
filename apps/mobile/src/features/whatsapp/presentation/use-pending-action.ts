import { useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { chooseValues, initialValues, type PickerProduct } from "@mobile/features/orders/chat-action-composition";
import type { PendingWrite, PendingWriteOutcome } from "@mobile/features/whatsapp/application/resolve-pending";
import type { CurrentPending } from "@mobile/features/whatsapp/domain/chat-pendings";
import { dropProduct, editChoice, ownChange, pickProduct, refreshChoice, startChoice, type PendingChoice } from "@mobile/features/whatsapp/domain/pending-choice";
import { isOnline } from "@mobile/shared/infrastructure/is-online";

export type PendingSender = (write: PendingWrite, wasInDoubt: boolean, onInDoubt: () => void) => Promise<PendingWriteOutcome>;

export type ActionWrite = Readonly<{ request: PendingWrite; phase: "saving" | "verifying" | "doubt" }>;
export type ActionFailure = Readonly<{ kind: "not_sent" } | { kind: "refused"; action: "add" | "decline" | "ask" } | { kind: "quantity" }
  /** A variant or a product that is no longer sold, by the name the seller knows. */
  | { kind: "unavailable"; label: string }>;

/** How long the action stays held, at most, while the pending of a saved question is read again. */
export const ownChangeHoldMs = 10_000;

type State = Readonly<{
  choice: PendingChoice | null;
  /** The ids of the writes on this pending, created when it is shown and kept until core confirms one. */
  ids: Readonly<{ resolutionId: string; askId: string }>;
  unavailable: ReadonlySet<string>;
  failure: ActionFailure | null;
  /** Core said the pending changed; the next read shows it, even with the same revision. */
  refused: boolean;
  /** **Buscar** is open for this pending. */
  searching: boolean;
}>;

const newIds = () => ({ resolutionId: Crypto.randomUUID(), askId: Crypto.randomUUID() });
const nothing: ReadonlySet<string> = new Set();

type Handlers = Readonly<{
  send: PendingSender;
  /** The pending is gone: it is not shown again until a new read. */
  onResolved: (pendingId: string) => void;
  /** Core has something new for this chat; settles once it has been read, or not. */
  onChanged: () => Promise<unknown>;
  onQuestion: (question: string) => void;
}>;

/** The state of the action over one pending at a time: what is chosen, and the write that may be saving or in doubt. */
export function usePendingAction(current: CurrentPending | null, unread: boolean, handlers: Handlers) {
  const [state, setState] = useState<State>(() => ({ choice: null, ids: newIds(), unavailable: nothing, failure: null, refused: false, searching: false }));
  // The pending whose saved question is being read back.
  const [held, setHeld] = useState<string | null>(null);
  const [write, setWrite] = useState<ActionWrite | null>(null);
  const [closedOrder, setClosedOrder] = useState<number | null>(null);
  // The press marks the write before any `await`, so a second tap does nothing.
  const busy = useRef(false);

  // While a write is saving or in doubt, what was chosen stays as it is whatever a refresh brings.
  if (write === null && (state.choice?.pending ?? null) !== current) {
    if (current === null) setState((previous) => ({ ...previous, choice: null, refused: false, searching: false }));
    else if (state.choice?.pending.id !== current.id) setState({ choice: startChoice(current, initialValues), ids: newIds(), unavailable: nothing, failure: null, refused: false, searching: false });
    else setState({ ...state, choice: refreshChoice(state.choice, current, initialValues, chooseValues, state.refused), refused: false });
  }
  // A search never comes back by itself once the action was hidden.
  if (state.searching && unread && write === null) setState((previous) => ({ ...previous, searching: false }));

  const change = (next: (choice: PendingChoice) => PendingChoice) =>
    setState((previous) => previous.choice === null ? previous : { ...previous, choice: next(previous.choice), failure: null });

  async function send(request: PendingWrite, wasInDoubt: boolean) {
    if (busy.current) return;
    busy.current = true;
    setWrite({ request, phase: wasInDoubt ? "verifying" : "saving" });
    setState((previous) => ({ ...previous, failure: null }));
    setClosedOrder(null);
    try {
      if (!wasInDoubt && !await isOnline()) {
        setWrite(null);
        setState((previous) => ({ ...previous, failure: { kind: "not_sent" } }));
        return;
      }
      const conflict = state.choice?.conflict === true;
      // Sending again means the seller has seen what the buyer wrote; core says so again if there is more.
      setState((previous) => ({ ...previous, choice: previous.choice && { ...previous.choice, conflict: false } }));
      const outcome = await handlers.send(request, wasInDoubt, () => setWrite({ request, phase: "verifying" }));
      if (outcome.kind === "in_doubt") { setWrite({ request, phase: "doubt" }); return; }
      setWrite(null);
      // Nothing reached core, so what the buyer wrote is still unanswered.
      if (outcome.kind === "not_sent" && conflict) setState((previous) => ({ ...previous, choice: previous.choice && { ...previous.choice, conflict } }));
      settle(request, outcome);
    } finally { busy.current = false; }
  }

  function settle(request: PendingWrite, outcome: Exclude<PendingWriteOutcome, { kind: "in_doubt" }>) {
    if (request.kind === "undo") return;
    if (outcome.kind === "not_sent") { setState((previous) => ({ ...previous, failure: { kind: "not_sent" } })); return; }
    if (outcome.kind === "saved") {
      if (request.kind === "ask") {
        setState((previous) => ({ ...previous, ids: { ...previous.ids, askId: Crypto.randomUUID() }, choice: previous.choice && ownChange(previous.choice) }));
        if (outcome.question !== null) handlers.onQuestion(outcome.question);
        void holdWhileRead(request.pendingId);
        return;
      }
      handlers.onResolved(request.pendingId);
      void handlers.onChanged();
      return;
    }
    const { code, orderNumber } = outcome.error;
    if (code === "PENDING_CHANGED") {
      // With a change of the seller's own still unread, the revision sent was the old one: it is read before saying anything about the buyer.
      if (state.choice?.own) { const action = request.kind; setState((previous) => ({ ...previous, failure: { kind: "refused", action } })); }
      else setState((previous) => ({ ...previous, refused: true, choice: previous.choice && { ...previous.choice, conflict: true } }));
      void handlers.onChanged();
    } else if (code === "PENDING_RESOLVED" || code === "ORDER_CLOSED" || code === "NOT_FOUND") {
      if (code === "ORDER_CLOSED" && orderNumber !== undefined) setClosedOrder(orderNumber);
      handlers.onResolved(request.pendingId);
      void handlers.onChanged();
    } else if (code === "VARIANT_NOT_FOUND" && request.kind === "add") {
      setState((previous) => ({ ...previous, unavailable: new Set(previous.unavailable).add(request.variantId), failure: { kind: "unavailable", label: request.label } }));
    } else if (code === "PRODUCT_NOT_FOUND") {
      setState((previous) => ({ ...previous, failure: { kind: "unavailable", label: previous.choice?.product?.name ?? "" } }));
      void handlers.onChanged();
    } else {
      const action = request.kind;
      setState((previous) => ({ ...previous, failure: code === "QUANTITY_ABOVE_LIMIT" ? { kind: "quantity" } : { kind: "refused", action } }));
    }
  }

  /** Until the pending is read again, a write would send the revision the question just replaced. */
  async function holdWhileRead(pendingId: string) {
    setHeld(pendingId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([handlers.onChanged(), new Promise<void>((resolve) => { timer = setTimeout(resolve, ownChangeHoldMs); })]);
    clearTimeout(timer);
    setHeld((previous) => previous === pendingId ? null : previous);
  }

  const target = (choice: PendingChoice) => ({ messageId: choice.pending.messageId, pendingId: choice.pending.id, revision: choice.revision });

  return {
    held: held !== null && held === state.choice?.pending.id,
    searching: state.searching,
    // Searching is already choosing: what the seller saw stays as it was when the search opened.
    openSearch: () => setState((previous) => ({ ...previous, searching: true, choice: previous.choice && editChoice(previous.choice, {}) })),
    closeSearch: () => setState((previous) => ({ ...previous, searching: false })),
    choice: state.choice, unavailable: state.unavailable, failure: state.failure, write, closedOrder,
    edit: (edit: Parameters<typeof editChoice>[1]) => change((choice) => editChoice(choice, edit)),
    pick: (product: PickerProduct) => {
      setState((previous) => ({ ...previous, searching: false }));
      // The product already chosen keeps its values.
      if (product.id !== state.choice?.product?.id) change((choice) => pickProduct(choice, product, initialValues));
    },
    drop: () => change(dropProduct),
    add(variantId: string, quantity: number, label: string) {
      const choice = state.choice;
      if (!choice) return;
      change((previous) => editChoice(previous, {}));
      void send({ kind: "add", ...target(choice), resolutionId: state.ids.resolutionId, variantId, quantity, seen: choice.seen, label }, false);
    },
    decline() {
      if (state.choice) void send({ kind: "decline", ...target(state.choice), resolutionId: state.ids.resolutionId }, false);
    },
    ask(productId: string | null) {
      if (state.choice) void send({ kind: "ask", ...target(state.choice), askId: state.ids.askId, productId }, false);
    },
    /** **Comprobar de nuevo**: the same request with the same id. */
    check() { if (write?.phase === "doubt") void send(write.request, true); },
  };
}
