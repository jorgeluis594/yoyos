import { useSyncExternalStore } from "react";

const phone = "(max-width: 47.99rem)";
const query = () => typeof window.matchMedia === "function" ? window.matchMedia(phone) : null;
const subscribe = (change: () => void) => { const media = query(); media?.addEventListener("change", change); return () => media?.removeEventListener("change", change); };

/** Whether there is no room for the sale beside the catalog: it opens from the bottom of the screen. */
export const usePhone = () => useSyncExternalStore(subscribe, () => query()?.matches ?? false, () => false);
