import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import type { OrderReviewResponse } from "@shared/contracts/order-review";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { latestChangeText, messageRowSummary, rowTimeLabel, undoRefusalText } from "@mobile/features/orders/presentation/order-review-model";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

type Row = OrderReviewResponse["messageRows"][number];

type Props = Readonly<{
  rows: readonly Row[];
  moreRows: number;
  locale: string;
  /** The order has more than one product, so the latest change names it. */
  namesProduct: boolean;
  /** Why **Deshacer** is disabled right now (unsaved edits), or null. */
  disabledReason: string | null;
  busy: boolean;
  onUndo: (row: Row) => void;
  onMore: () => void;
  loadingMore: boolean;
}>;

/**
 * The foot of «Productos»: the latest message change in one row («Cambió a ×3 por mensaje», its time, **Deshacer** or why it is not offered),
 * and «Ver N cambios», which opens every change, newest first, with its own undo and «Ver más».
 */
export function MessageChangesFoot({ rows, moreRows, locale, namesProduct, disabledReason, busy, onUndo, onMore, loadingMore }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const latest = rows[0];
  if (!latest) return null;
  const now = new Date();
  const count = rows.length + moreRows;
  const undo = (row: Row, time: string, summary: string) => <>
    {row.undo.kind === "available" ? <Button variant="ghost" disabled={busy || disabledReason !== null}
      accessibilityLabel={t("orderReview.undoOf", { time, summary })} accessibilityHint={disabledReason ?? undefined} onPress={() => onUndo(row)}>{t("orderReview.undo")}</Button> : null}
    {row.undo.kind === "undone" ? <View style={styles.undone}>
      <SymbolView name={{ ios: "arrow.uturn.backward", android: "undo" }} size={tokens.sizing.iconInline} tintColor={theme.textSecondary} />
      <ThemedText type="small" themeColor="textSecondary">{t("orderReview.undone")}</ThemedText>
    </View> : null}
  </>;
  if (open) return <View style={[styles.foot, { borderColor: theme.border }]}>
    <View style={styles.header}>
      <ThemedText style={[styles.flex, styles.semibold]} accessibilityRole="header">{t("orderReview.changes")}</ThemedText>
      <Button variant="ghost" onPress={() => setOpen(false)}>{t("orderReview.hideChanges")}</Button>
    </View>
    {rows.map((row, index) => {
      const time = rowTimeLabel(row.at, now, locale);
      const summary = messageRowSummary(row.changes, t);
      return <View key={row.messageId} style={[styles.listRow, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
        <View style={styles.flex}>
          <ThemedText type="small">{summary}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">{time}</ThemedText>
          {row.undo.kind === "refused" ? <ThemedText type="small" themeColor="textSecondary">{undoRefusalText(row.undo.reason, row.changes, t)}</ThemedText> : null}
        </View>
        {undo(row, time, summary)}
      </View>;
    })}
    {moreRows > 0 ? <Button variant="ghost" loading={loadingMore} onPress={onMore}>{t("orderReview.more")}</Button> : null}
  </View>;
  const time = rowTimeLabel(latest.at, now, locale);
  const summary = latestChangeText(latest.changes, namesProduct, t);
  const text = <>
    <SymbolView name={{ ios: "bubble.left", android: "chat" }} size={tokens.sizing.iconAction} tintColor={theme.textSecondary} />
    <View style={styles.flex}>
      <ThemedText type="small">{summary}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">{count > 1 ? `${time} · ${t("orderReview.seeChanges", { count })}` : time}</ThemedText>
      {latest.undo.kind === "refused" ? <ThemedText type="small" themeColor="textSecondary">{undoRefusalText(latest.undo.reason, latest.changes, t)}</ThemedText> : null}
    </View>
  </>;
  return <View style={[styles.foot, styles.latest, { borderColor: theme.border }]}>
    {count > 1 ? <Pressable accessibilityRole="button" accessibilityLabel={`${t("orderReview.latestOf", { summary, time })}. ${t("orderReview.seeChanges", { count })}`}
      accessibilityState={{ expanded: false }} onPress={() => setOpen(true)}
      style={({ pressed }) => [styles.latestText, { backgroundColor: pressed ? theme.backgroundSelected : "transparent" }]}>{text}</Pressable>
      : <View accessible accessibilityLabel={t("orderReview.latestOf", { summary, time })} style={styles.latestText}>{text}</View>}
    {undo(latest, time, summary)}
  </View>;
}

const styles = StyleSheet.create({
  foot: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: tokens.spacing["1"], gap: tokens.spacing["1"] },
  latest: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"] },
  latestText: { flex: 1, flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"], minHeight: 56, borderRadius: tokens.radius.control },
  header: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"] },
  listRow: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingVertical: tokens.spacing["2"] },
  undone: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: tokens.sizing.touchTargetMinSize },
  flex: { flex: 1 }, semibold: { fontWeight: "600" },
});
