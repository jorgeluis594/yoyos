/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useRef, useState } from "react";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useTranslation } from "react-i18next";
import { SymbolView } from "expo-symbols";
import { SafeAreaView } from "react-native-safe-area-context";
import { rowLabel, type EditorDraft, type EditorTier } from "@shared/product-variants";
import { checkVolumePrices, volumePriceLimits, type VolumePriceRow } from "@shared/volume-prices";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { useTheme } from "@mobile/hooks/use-theme";
import { formEdges } from "./form-edges";
import { ProductTopBar } from "./product-top-bar";
import { useProductEditor } from "./product-editor-state";
import { moneyText, tierIssueText } from "./volume-price-texts";
import { announceFocus } from "@mobile/components/announce-focus";
import tokens from "../../../../../../docs/design-tokens.json";

type Row = Readonly<{ key: number; min: string; price: string }>;
type Errors = Readonly<{ rows: Readonly<Record<string, string>>; form: string | null }>;
const noErrors: Errors = { rows: {}, form: null };

const amountOf = (text: string) => /^\d+(?:\.\d{0,2})?$/.test(text.trim()) && Number(text) > 0 ? Number(text) : null;
const cell = (text: string): number | null => text.trim() === "" ? null : /^\d+(?:\.\d+)?$/.test(text.trim().replace(",", ".")) ? Number(text.trim().replace(",", ".")) : Number.NaN;
const filled = (row: Row) => row.min.trim() !== "" || row.price.trim() !== "";
const asRows = (tiers: readonly EditorTier[]): Row[] => tiers.length === 0
  ? [{ key: 0, min: "", price: "" }]
  : [...tiers].sort((a, b) => a.minQuantity - b.minQuantity).map((tier, index) => ({ key: index, min: String(tier.minQuantity), price: tier.unitPrice.toFixed(2) }));
const snapshot = (rows: readonly Row[]) => JSON.stringify(rows.filter(filled).map((row) => [row.min.trim(), row.price.trim()]));

export default function VolumePricesScreen() {
  const { draft } = useProductEditor();
  return draft ? <VolumePrices draft={draft} /> : null;
}

/** Where the rows come from and go to: the product's base, a row of the draft, or a row's pending tiers on «Variantes». */
type Params = Readonly<{ target?: string; scope?: string; salePrice?: string }>;

function VolumePrices({ draft }: { draft: EditorDraft }) {
  const router = useRouter();
  const navigation = useNavigation();
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const editor = useProductEditor();
  const { target = "base", scope, salePrice: typedSale = "" } = useLocalSearchParams<Params>();
  const row = draft.rows.find((candidate) => candidate.ref === target);
  const stored = target === "base" ? draft.base.volumePrices : scope === "row" ? editor.rowTiers[target] ?? row?.volumePrices ?? [] : row?.volumePrices ?? [];
  const [initial] = useState(() => snapshot(asRows(stored)));
  const [rows, setRows] = useState<Row[]>(() => asRows(stored));
  const [errors, setErrors] = useState<Errors>(noErrors);
  const [announced, setAnnounced] = useState<string | null>(null);
  const next = useRef(rows.length);
  const inputs = useRef<Record<string, View | null>>({});
  const leaving = useRef(false);
  const sale = amountOf(typedSale);
  const format = (amount: number) => moneyText(amount, editor.currency, i18n.language);
  const changed = snapshot(rows) !== initial;
  const full = rows.length >= volumePriceLimits.maxTiers;
  const above99 = rows.some((candidate) => Number(candidate.min) > 99);

  const confirmDiscard = (onDiscard: () => void) => showConfirmation({
    title: t("discardChanges"), description: t("discardDescription"), confirmLabel: t("discard"), cancelLabel: t("keepEditing"), destructive: true, onConfirm: onDiscard,
  });
  usePreventRemove(changed, ({ data }) => {
    if (leaving.current) { navigation.dispatch(data.action); return; }
    confirmDiscard(() => { leaving.current = true; navigation.dispatch(data.action); });
  });
  const leave = () => { leaving.current = true; router.back(); };
  const close = () => { if (changed) confirmDiscard(leave); else leave(); };

  const edit = (key: number, field: "min" | "price", value: string) => {
    setRows((current) => current.map((candidate) => candidate.key === key ? { ...candidate, [field]: value } : candidate));
    setErrors((current) => ({ ...current, rows: Object.fromEntries(Object.entries(current.rows).filter(([name]) => !name.startsWith(`${key}.`))) }));
  };
  const announce = (text: string) => { setAnnounced(text); AccessibilityInfo.announceForAccessibility?.(text); };
  const add = () => {
    if (full) return;
    const key = next.current++;
    setRows((current) => [...current, { key, min: "", price: "" }]);
    setTimeout(() => announceFocus(inputs.current[`${key}.min`]), 0);
  };
  const remove = (position: number) => {
    const removed = rows[position];
    if (!removed) return;
    setRows(rows.filter((candidate) => candidate.key !== removed.key));
    setErrors(noErrors);
    announce(t("volumePricesRemoved", { number: position + 1 }));
    const following = rows[position + 1];
    setTimeout(() => announceFocus(following ? inputs.current[`${following.key}.min`] : inputs.current.add), 0);
  };

  const done = () => {
    const live = rows.filter(filled);
    const parsed: VolumePriceRow[] = live.map((candidate) => ({ minQuantity: cell(candidate.min), unitPrice: cell(candidate.price) }));
    const issues = checkVolumePrices(parsed, sale);
    if (issues.length > 0) {
      const found: Record<string, string> = {};
      let form: string | null = null;
      for (const issue of issues) {
        const text = tierIssueText(issue, issue.tierIndex === null ? null : parsed[issue.tierIndex]?.minQuantity ?? null, parsed.map((entry) => ({ min: entry.minQuantity })), format, t);
        if (issue.tierIndex === null || issue.field === null) { form ??= text; continue; }
        const key = live[issue.tierIndex].key;
        const name = `${key}.${issue.field === "minQuantity" ? "min" : "price"}`;
        found[name] ??= text;
      }
      setErrors({ rows: found, form });
      const first = Object.keys(found)[0];
      if (first) setTimeout(() => announceFocus(inputs.current[first]), 0);
      return;
    }
    const tiers: EditorTier[] = parsed.map((entry) => ({ minQuantity: entry.minQuantity as number, unitPrice: entry.unitPrice as number })).sort((a, b) => a.minQuantity - b.minQuantity);
    if (target === "base") editor.setDraft({ ...draft, base: { ...draft.base, volumePrices: tiers } });
    else if (scope === "row") editor.setRowTiers(target, tiers);
    else editor.setDraft({ ...draft, rows: draft.rows.map((candidate) => candidate.ref === target ? { ...candidate, volumePrices: tiers } : candidate) });
    leave();
  };

  return <ThemedView style={styles.page}><SafeAreaView edges={formEdges} style={styles.safe}>
    <ProductTopBar title={t("volumePricesTitle")} subtitle={row && draft.options.length > 0 ? rowLabel(draft, row) || undefined : undefined} onClose={close}>
      <Button onPress={done}>{t("done")}</Button>
    </ProductTopBar>
    <ScrollView style={styles.safe} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <ThemedText type="small" themeColor="textSecondary">{t("volumePricesHelp")}</ThemedText>
      <ThemedText type="smallBold">{sale === null ? t("volumePricesNoSalePrice") : t("volumePricesReference", { amount: format(sale) })}</ThemedText>
      {rows.length === 0 ? <ThemedText type="small" themeColor="textSecondary">{t("volumePricesNone")}</ThemedText> : null}
      {rows.map((candidate, position) => {
        const minError = errors.rows[`${candidate.key}.min`];
        const priceError = errors.rows[`${candidate.key}.price`];
        return <View key={candidate.key} style={[styles.card, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
          <View style={styles.pair}>
            <Field style={styles.column} invalid={!!minError}>
              <ThemedText type="smallBold">{t("volumePricesFrom")}</ThemedText>
              <View ref={(node) => { inputs.current[`${candidate.key}.min`] = node; }} accessible={false}>
                <Input value={candidate.min} onChangeText={(value) => edit(candidate.key, "min", value)} keyboardType="number-pad" placeholder="10"
                  accessibilityLabel={t("volumePricesFromLabel", { number: position + 1 })} />
              </View>
              <ThemedText type="small" themeColor="textSecondary">{t("volumePricesUnits")}</ThemedText>
              {minError ? <FieldError>{minError}</FieldError> : null}
            </Field>
            <Field style={styles.column} invalid={!!priceError}>
              <ThemedText type="smallBold">{t("volumePricesUnitPrice")}</ThemedText>
              <View ref={(node) => { inputs.current[`${candidate.key}.price`] = node; }} accessible={false}>
                <Input value={candidate.price} onChangeText={(value) => edit(candidate.key, "price", value)} keyboardType="decimal-pad" placeholder="0.00"
                  accessibilityLabel={t("volumePricesPriceLabel", { number: position + 1 })} />
              </View>
              {priceError ? <FieldError>{priceError}</FieldError> : null}
            </Field>
            <Pressable accessibilityRole="button" accessibilityLabel={t("volumePricesRemoveLabel", { number: position + 1 })} onPress={() => remove(position)} style={styles.trash}>
              <SymbolView name={{ ios: "trash", android: "delete" }} size={tokens.sizing.iconAction} tintColor={theme.textSecondary} />
            </Pressable>
          </View>
        </View>;
      })}
      {above99 ? <ThemedText type="small" themeColor="textSecondary">{t("volumePricesAbove99")}</ThemedText> : null}
      {errors.form ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{errors.form}</ThemedText> : null}
      {full
        ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("volumePricesMax", { count: volumePriceLimits.maxTiers })}</ThemedText>
        : <View ref={(node) => { inputs.current.add = node; }} accessible={false}><Button variant="secondary" onPress={add}>{t("volumePricesAddTier")}</Button></View>}
      {announced ? <ThemedText type="small" accessibilityLiveRegion="polite" style={styles.hidden}>{announced}</ThemedText> : null}
    </ScrollView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 }, safe: { flex: 1 },
  content: { gap: tokens.spacing["3"], padding: tokens.spacing["4"], paddingBottom: tokens.spacing["8"] },
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, padding: tokens.spacing["3"] },
  pair: { flexDirection: "row", alignItems: "flex-start", gap: tokens.spacing["2"] },
  column: { flex: 1, minWidth: 0 },
  trash: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, alignItems: "center", justifyContent: "center", marginTop: tokens.spacing["6"] },
  hidden: { height: 0, opacity: 0 },
});
