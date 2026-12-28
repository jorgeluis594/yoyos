import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import tokens from "../../../../../../docs/design-tokens.json";

type NoticeStore = Readonly<{ get: () => ReactNode; set: (card: ReactNode) => void; subscribe: (listener: () => void) => () => void }>;

/** Holds the card another feature places, so showing it renders only the stack. */
export function createNoticeStore(): NoticeStore {
  const listeners = new Set<() => void>();
  let held: ReactNode = null;
  return {
    get: () => held,
    set(card) {
      if (held === card) return;
      held = card;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const NoticeStoreContext = createContext<NoticeStore | null>(null);

/** Puts one card in the stack of printing notices. Its content is drawn there, outside the providers of the caller. */
export function PrintNoticeSlot({ children }: Readonly<{ children: ReactNode }>) {
  const store = useContext(NoticeStoreContext);
  if (!store) throw new Error("PrintProvider is required");
  useLayoutEffect(() => { store.set(children); });
  useLayoutEffect(() => () => store.set(null), [store]);
  return null;
}

/** The printing cards, under the header of the screen: the tab bar and the fixed bars of each screen stay free. */
export function PrintNoticeStack({ store, children }: Readonly<{ store: NoticeStore; children: ReactNode }>) {
  const placed = useSyncExternalStore(store.subscribe, store.get);
  if (!placed && !children) return null;
  return <SafeAreaView edges={["top", "left", "right"]} pointerEvents="box-none" style={styles.layer}>
    {placed}
    {children}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  layer: { position: "absolute", top: 0, left: 0, right: 0, paddingTop: tokens.layout.appHeaderMinHeight, paddingHorizontal: tokens.spacing["3"], gap: tokens.spacing["2"] },
});
