import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { StyleSheet, View } from "react-native";
import { useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";

export type LeaveGuard = Readonly<{
  title: string; description: string; confirmLabel: string; cancelLabel: string;
  /** Runs once the person agreed to leave. It may take time, and `stay` calls the leaving off. */
  onLeave: () => Promise<"leave" | "stay">;
}>;

type GuardRef = RefObject<LeaveGuard | null>;

const Context = createContext<Readonly<{
  register: (guard: GuardRef) => () => void;
  /** Without an argument, asks the guard of the screen opened last that has something to lose. */
  confirmLeave: (guard?: GuardRef) => Promise<boolean>;
}> | null>(null);

export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const registered = useRef<GuardRef[]>([]);
  const pending = useRef<Promise<boolean> | null>(null);
  // The guard already answered `leave`: the navigation it allowed does not ask it again.
  const left = useRef<LeaveGuard | null>(null);
  const [leaving, setLeaving] = useState(false);

  const register = useCallback((guard: GuardRef) => {
    registered.current = [...registered.current, guard];
    return () => { registered.current = registered.current.filter((other) => other !== guard); };
  }, []);

  const confirmLeave = useCallback((asked?: GuardRef) => {
    if (pending.current) return pending.current;
    const guard = asked ? asked.current : registered.current.findLast((ref) => ref.current !== null)?.current;
    if (!guard || guard === left.current) return Promise.resolve(true);
    const answer = new Promise<boolean>((resolve) => {
      showConfirmation({
        title: guard.title, description: guard.description, confirmLabel: guard.confirmLabel,
        cancelLabel: guard.cancelLabel, destructive: true,
        onCancel: () => resolve(false),
        onConfirm: () => {
          setLeaving(true);
          void new Promise<"leave" | "stay">((settle) => settle(guard.onLeave()))
            .then((result) => result === "leave", () => false)
            .then((agreed) => { if (agreed) left.current = guard; setLeaving(false); resolve(agreed); });
        },
      });
    }).finally(() => { pending.current = null; });
    pending.current = answer;
    return answer;
  }, []);

  const value = useMemo(() => ({ register, confirmLeave }), [register, confirmLeave]);
  return <Context.Provider value={value}>
    {children}
    {/* Nothing else is accepted while the guard is leaving. */}
    {leaving ? <View testID="leaving-overlay" style={StyleSheet.absoluteFill} accessibilityViewIsModal /> : null}
  </Context.Provider>;
}

function useLeaveGuardContext() {
  const value = useContext(Context);
  if (!value) throw new Error("LeaveGuardProvider is required");
  return value;
}

/** Registers the guard of the open screen; `null` when there is nothing to lose. */
export function useLeaveGuard(guard: LeaveGuard | null): void {
  const { register, confirmLeave } = useLeaveGuardContext();
  const navigation = useNavigation();
  const current = useRef(guard);
  useLayoutEffect(() => { current.current = guard; });
  useLayoutEffect(() => register(current), [register]);
  usePreventRemove(guard !== null, ({ data }) => {
    void confirmLeave(current).then((agreed) => { if (agreed) navigation.dispatch(data.action); });
  });
}

/** Asks the registered guard. `true`: go on. `false`: the person stayed or `onLeave` answered `stay`. Without a guard, `true`. */
export function useConfirmLeave(): () => Promise<boolean> {
  const { confirmLeave } = useLeaveGuardContext();
  return useCallback(() => confirmLeave(), [confirmLeave]);
}
