/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { comparableText } from "@shared/comparable-text";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";
import type { StockWarehouse } from "./use-stock-places";
import { unitsOf, type WarehouseStock } from "./use-warehouse-stock";
import tokens from "../../../../../../docs/design-tokens.json";

export type WarehousePickerProps = Readonly<{
  warehouses: readonly StockWarehouse[];
  /** `null` is «Todos los almacenes». */
  value: StockWarehouse | null;
  onChange: (warehouseId: string | null) => void;
  /** Offers «Todos los almacenes». */
  all: boolean;
  /** The saved variants whose units each warehouse shows; absent on a product that is not saved. */
  figures?: Readonly<{ stock: WarehouseStock; variantIds: readonly string[] }> | undefined;
  disabled?: boolean;
}>;

type Frame = Readonly<{ x: number; y: number; width: number; height: number }>;
const gap = tokens.spacing["1"];
/** Shows part of the ninth row, so it is clear that the list scrolls. */
const popupMaxHeight = 470;

/** Whose units the product shows: one control of the same size for 2 warehouses or 20, with their units, a search and a scroll. */
export function WarehousePicker({ warehouses, value, onChange, all, figures, disabled = false }: WarehousePickerProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const screen = useWindowDimensions();
  const trigger = useRef<View>(null);
  const root = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [anchor, setAnchor] = useState<Frame | null>(null);
  /** The room the open list has: what the keyboard leaves. */
  const [room, setRoom] = useState<number | null>(null);
  const name = value?.name ?? t(all ? "stockWarehouseAll" : "stockWarehouseChoose");
  const failed = figures?.stock.failed ?? false;
  const wanted = comparableText(search);
  const choices = [...(all ? [{ id: null, name: t("stockWarehouseAll") }] : []), ...warehouses].filter((choice) => comparableText(choice.name).includes(wanted));

  const show = () => { setSearch(""); setAnchor(null); setRoom(null); setOpen(true); };
  const close = () => setOpen(false);
  // Both are measured in the window, so what the window leaves out (status bar) cancels out.
  const place = () => root.current?.measureInWindow((rootX, rootY) => trigger.current?.measureInWindow((x, y, width, height) =>
    setAnchor({ x: x - rootX, y: y - rootY, width, height })));
  const available = room ?? screen.height;
  const below = anchor ? anchor.y + anchor.height + gap : 0;
  // Of the whole list, so the popup stays where it is while the search shortens it.
  const fullHeight = (warehouses.length + (all ? 2 : 1)) * (tokens.sizing.touchTargetMinSize + 1);
  const height = Math.min(popupMaxHeight, fullHeight + (failed ? 100 : 0), available - 2 * tokens.spacing["4"]);
  // Under the control when the list fits there; otherwise as low as it fits, so the keyboard never covers it.
  const top = Math.max(tokens.spacing["4"], Math.min(below, available - height - tokens.spacing["4"]));

  const failure = <View style={styles.failure}>
    <ThemedText type="small" accessibilityRole="alert">{t("stockByWarehouseError")}</ThemedText>
    <Button variant="secondary" onPress={() => figures?.stock.retry()}>{t("stockRetry")}</Button>
  </View>;

  return <View style={styles.block}>
    <View ref={trigger} collapsable={false}>
      <Pressable testID="warehouse-picker" accessibilityRole="button" accessibilityLabel={`${t("stockWarehouse")}: ${name}`} accessibilityState={{ disabled, expanded: open }}
        disabled={disabled} onPress={show} style={[styles.control, { backgroundColor: disabled ? theme.secondary : theme.backgroundElement, borderColor: theme.input }]}>
        <ThemedText numberOfLines={1} style={[styles.name, disabled && { color: theme.textSecondary }]}>{name}</ThemedText>
        <SymbolView name={{ ios: "chevron.down", android: "expand_more" }} size={tokens.sizing.iconAction} tintColor={theme.textSecondary} />
      </Pressable>
    </View>
    {failed ? failure : null}
    <Modal visible={open} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close} onShow={place}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <View ref={root} collapsable={false} style={styles.fill} onLayout={({ nativeEvent }) => { setRoom(nativeEvent.layout.height); place(); }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("close")} onPress={close} style={StyleSheet.absoluteFill} />
          <View accessibilityViewIsModal style={[styles.popup, { backgroundColor: theme.backgroundElement, borderColor: theme.border, maxHeight: height },
            // Unmeasured it stays out of sight but in place, so it never jumps under the finger.
            anchor ? { top, left: anchor.x, width: anchor.width } : styles.unplaced]}>
            <View style={[styles.search, { borderBottomColor: theme.border }]}>
              <Input value={search} onChangeText={setSearch} accessibilityLabel={t("stockWarehouseSearch")} placeholder={t("stockWarehouseSearch")}
                returnKeyType="search" autoCapitalize="none" autoCorrect={false} style={styles.searchInput} />
              <View pointerEvents="none" style={styles.searchIcon}><SymbolView name={{ ios: "magnifyingglass", android: "search" }} size={22} tintColor={theme.textSecondary} /></View>
            </View>
            {failed ? <View style={styles.inset}>{failure}</View> : null}
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {choices.length === 0 ? <ThemedText type="small" themeColor="textSecondary" style={styles.inset}>{t("stockWarehouseNoMatch")}</ThemedText> : null}
              {choices.map((choice) => {
                const units = figures && unitsOf(figures.stock.data, figures.variantIds, choice.id);
                const selected = choice.id === (value?.id ?? null);
                // Without their figure one warehouse or all of them cannot be shown, so they cannot be chosen: a 0 would look like a count.
                const unknown = figures !== undefined && units === undefined;
                return <Pressable key={choice.id ?? "all"} accessibilityRole="button" accessibilityLabel={units === undefined ? choice.name : `${choice.name}: ${units}`}
                  accessibilityState={{ selected, disabled: unknown }} disabled={unknown} onPress={() => { close(); if (!selected) onChange(choice.id); }}
                  style={({ pressed }) => [styles.option, { backgroundColor: selected ? theme.accent : pressed ? theme.secondary : "transparent" }]}>
                  <ThemedText style={styles.name}>{choice.name}</ThemedText>
                  {units !== undefined ? <ThemedText themeColor="textSecondary" style={styles.units}>{units}</ThemedText>
                    : figures && !failed ? <View style={[styles.skeleton, { backgroundColor: theme.backgroundSelected }]} /> : null}
                </Pressable>;
              })}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: tokens.spacing["2"] },
  fill: { flex: 1 },
  control: { minHeight: tokens.sizing.touchTargetMinSize, borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.control, flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["3"], paddingVertical: tokens.spacing["2"] },
  name: { flex: 1, minWidth: 0 },
  popup: { position: "absolute", borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.control, overflow: "hidden", boxShadow: "0 4px 12px rgba(0, 0, 0, 0.15)" },
  unplaced: { top: 0, left: 0, right: 0, opacity: 0 },
  search: { borderBottomWidth: tokens.sizing.borderWidth },
  searchInput: { borderWidth: 0, borderRadius: 0, paddingLeft: 44 },
  searchIcon: { position: "absolute", left: tokens.spacing["3"], top: 0, bottom: 0, justifyContent: "center" },
  list: { flexGrow: 0, flexShrink: 1 },
  option: { minHeight: tokens.sizing.touchTargetMinSize, flexDirection: "row", alignItems: "center", gap: tokens.spacing["4"], paddingHorizontal: tokens.spacing["3"], paddingVertical: tokens.spacing["2"] },
  units: { fontVariant: ["tabular-nums"] },
  skeleton: { width: 32, height: 16, borderRadius: tokens.radius.control },
  failure: { gap: tokens.spacing["2"], alignItems: "flex-start" },
  inset: { padding: tokens.spacing["3"] },
});
