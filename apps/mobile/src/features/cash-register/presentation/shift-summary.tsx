import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import type { Expense, ShiftSummary } from "../domain/register";
import { differenceText, momentOf, money, personNameText } from "./format";
import tokens from "../../../../../../docs/design-tokens.json";

function Block({ title, children }: { title: string; children: ReactNode }) {
  const theme = useTheme();
  return <View style={[styles.block, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <ThemedText type="smallBold" accessibilityRole="header">{title}</ThemedText>
    {children}
  </View>;
}

/** A term and its amount; the amount stays alone in the right column, so marks go under the term. */
function Line({ term, note, value, strong = false }: { term: string; note?: string; value: string; strong?: boolean }) {
  return <View accessible style={styles.line}>
    <View style={styles.term}>
      <ThemedText type={strong ? "smallBold" : "small"}>{term}</ThemedText>
      {note ? <ThemedText type="small" themeColor="textSecondary">{note}</ThemedText> : null}
    </View>
    <ThemedText type={strong ? "smallBold" : "small"} style={styles.amount}>{value}</ThemedText>
  </View>;
}

const Empty = ({ children }: { children: string }) => <ThemedText type="small" themeColor="textSecondary">{children}</ThemedText>;

/**
 * The summary of a shift, the same for the open one and for a closed one, with the expected cash first. `closing` adds what was
 * counted; `onVoid` offers **Anular gasto** on each expense that is not voided, and without it `askAdmin` says whom to ask.
 */
export function ShiftSummaryView({ summary, closing, onVoid, voiding = false, askAdmin = false }: {
  summary: ShiftSummary; closing?: Readonly<{ countedAmount: Money; difference: Money }> | undefined;
  onVoid?: ((expense: Expense) => void) | undefined; voiding?: boolean; askAdmin?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const amount = (value: Money) => money(value, i18n.language);
  return <View style={styles.summary}>
    <Block title={t("cashRegister.summary.cash")}>
      <View accessible>
        <ThemedText type="small" themeColor="textSecondary">{t("cashRegister.summary.expected")}</ThemedText>
        <ThemedText type="title">{amount(summary.cash.expected)}</ThemedText>
      </View>
      <Line term={t("cashRegister.summary.opening")} value={amount(summary.cash.opening)} />
      <Line term={t("cashRegister.summary.received")} value={amount(summary.cash.received)} />
      <Line term={t("cashRegister.summary.expenses")} value={amount(summary.cash.expenses)} />
      {closing ? <>
        <Line term={t("cashRegister.summary.counted")} value={amount(closing.countedAmount)} />
        <Line strong term={t("cashRegister.summary.difference")} value={differenceText(t, closing.difference, i18n.language)} />
      </> : null}
    </Block>
    <Block title={t("cashRegister.summary.sales")}>
      <Line term={t("cashRegister.summary.salesCount")} value={String(summary.salesCount)} />
      <Line term={t("cashRegister.summary.sold")} value={amount(summary.soldAmount)} />
    </Block>
    <Block title={t("cashRegister.summary.byMethod")}>
      {summary.byMethod.length === 0 ? <Empty>{t("cashRegister.summary.noSales")}</Empty>
        : summary.byMethod.map((method) => <Line key={method.paymentMethodId ?? method.kind} term={method.name ?? t(`cashRegister.summary.methods.${method.kind}`)} value={amount(method.amount)} />)}
    </Block>
    <Block title={t("cashRegister.summary.expenses")}>
      {summary.expenses.length === 0 ? <Empty>{t("cashRegister.summary.noExpenses")}</Empty> : summary.expenses.map((expense) =>
        <View key={expense.id} style={[styles.expense, { borderTopColor: theme.border }]}>
          <View style={styles.line}>
            <View style={styles.term}>
              <ThemedText type="smallBold">{expense.motive}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">{t("cashRegister.summary.recordedBy", { date: momentOf(expense.recordedAt, i18n.language), name: personNameText(t, expense.recordedByName) })}</ThemedText>
              {expense.voided ? <>
                <ThemedText type="smallBold">{t("cashRegister.summary.voided")}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">{t("cashRegister.summary.voidedBy", { name: personNameText(t, expense.voided.byName), date: momentOf(expense.voided.at, i18n.language) })}</ThemedText>
              </> : null}
            </View>
            <ThemedText type="small" themeColor={expense.voided ? "textSecondary" : "text"} style={[styles.amount, expense.voided ? styles.struck : null]}>{amount(expense.amount)}</ThemedText>
          </View>
          {!expense.voided && onVoid ? <View style={styles.action}>
            <Button variant="outline" disabled={voiding} accessibilityLabel={t("cashRegister.expense.voidNamed", { motive: expense.motive })} onPress={() => onVoid(expense)}>{t("cashRegister.expense.void")}</Button>
          </View> : null}
        </View>)}
      {askAdmin && summary.expenses.length > 0 ? <Empty>{t("cashRegister.summary.askAdmin")}</Empty> : null}
    </Block>
    <Block title={t("cashRegister.summary.bySeller")}>
      {summary.bySeller.length === 0 ? <Empty>{t("cashRegister.summary.noSales")}</Empty> : summary.bySeller.map((seller) =>
        <Line key={seller.userId} term={personNameText(t, seller.name)} note={t("cashRegister.summary.sellerSales", { count: seller.salesCount })} value={amount(seller.amount)} />)}
    </Block>
  </View>;
}

const styles = StyleSheet.create({
  summary: { gap: tokens.spacing["3"] },
  block: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.control, padding: tokens.spacing["4"], gap: tokens.spacing["2"] },
  line: { flexDirection: "row", alignItems: "flex-start", gap: tokens.spacing["3"] },
  term: { flex: 1, minWidth: 0 },
  amount: { flexShrink: 0, textAlign: "right", fontVariant: ["tabular-nums"] },
  struck: { textDecorationLine: "line-through" },
  expense: { gap: tokens.spacing["2"], paddingTop: tokens.spacing["2"], borderTopWidth: StyleSheet.hairlineWidth },
  action: { alignSelf: "flex-start" },
});
