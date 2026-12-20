/** @jsxImportSource react */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../docs/design-tokens.json";

export type ToastTone = "success" | "error" | "info";
export type ToastInput = Readonly<{ message: string; tone?: ToastTone }>;
type Toast = Readonly<{ id: number; message: string; tone: ToastTone }>;

/** Long enough to read the message; an error stays a little longer. Anything that must stay reachable lives on the screen, never only here. */
const visibleMs: Readonly<Record<ToastTone, number>> = { success: 4000, info: 4000, error: 6000 };

const ToastContext = createContext<(toast: ToastInput) => void>(() => {});

/** Shows a notice over the current screen and announces it to screen readers. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const counter = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback(({ message, tone = "info" }: ToastInput) => {
    if (timer.current) clearTimeout(timer.current);
    counter.current += 1;
    setToast({ id: counter.current, message, tone });
    AccessibilityInfo.announceForAccessibility(message);
    timer.current = setTimeout(() => setToast(null), visibleMs[tone]);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const value = useMemo(() => show, [show]);
  return <ToastContext.Provider value={value}>
    {children}
    {toast ? <ToastView key={toast.id} toast={toast} /> : null}
  </ToastContext.Provider>;
}

function ToastView({ toast }: { toast: Toast }) {
  const theme = useTheme();
  const surface = toast.tone === "error" ? theme.destructive : toast.tone === "success" ? theme.successSurface : theme.backgroundElement;
  const color = toast.tone === "error" ? theme.destructiveForeground : toast.tone === "success" ? theme.success : theme.text;
  return <SafeAreaView edges={["bottom"]} pointerEvents="none" style={styles.layer}>
    <View accessible accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.toast, { backgroundColor: surface, borderColor: theme.border }]}>
      <ThemedText type="small" style={{ color }}>{toast.message}</ThemedText>
    </View>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  layer: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", paddingHorizontal: tokens.spacing["4"], paddingBottom: tokens.spacing["4"] },
  toast: { width: "100%", maxWidth: 480, borderRadius: tokens.radius.control, borderWidth: tokens.sizing.borderWidth, paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["3"] },
});
