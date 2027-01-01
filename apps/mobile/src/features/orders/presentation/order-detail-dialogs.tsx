/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Modal } from "@mobile/components/ui/modal";
import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { WalletProvider } from "@shared/wallet-providers";
import { offersPartialStockDeduction } from "@shared/orders-payment";
import type { PaymentSelection } from "@mobile/features/orders/domain/order-draft";
import { paymentChoiceReady } from "@mobile/features/orders/domain/payment-method-choice";
import { presetSelection, selectionInList } from "@mobile/features/orders/domain/payment-selection";
import type { PaymentMethodChoices } from "@mobile/features/orders/presentation/use-payment-methods";
import { PaymentFields, type PaymentFieldsValue } from "@mobile/features/orders/presentation/payment-fields";
import { paymentAmountMessage, paymentAmountProblem } from "@mobile/features/orders/presentation/order-payment-parts";
import { approvalPrefill } from "@mobile/features/orders/presentation/approval-prefill";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";
import { normalizeDecimalInput } from "@mobile/shared/decimal-input";

/** The receipt photo full screen, over the order detail. */
export function ReceiptViewer({ url, closeLabel, onClose, onError }: { url: string; closeLabel: string; onClose: () => void; onError: () => void }) {
  const window = useWindowDimensions();
  const [ratio, setRatio] = useState<number | null>(null);
  const maxWidth = window.width - 32, maxHeight = window.height * 0.8;
  const width = ratio === null ? maxWidth : Math.min(maxWidth, maxHeight * ratio);
  const height = ratio === null ? maxHeight : width / ratio;
  return <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
    <View style={styles.receiptBackdrop}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.receiptFrame, { width, height }]}>
        <Image source={{ uri: url }} contentFit="contain" transition={150} style={styles.page}
          onLoad={event => { if (event.source.width > 0 && event.source.height > 0) setRatio(event.source.width / event.source.height); }}
          onError={onError} />
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} hitSlop={8} onPress={onClose}
        style={({ pressed }) => [styles.receiptClose, { top: Math.max(48, window.height * 0.04), opacity: pressed ? 0.7 : 1 }]}>
        <SymbolView name={{ ios: "xmark", android: "close" }} size={24} tintColor="#FFFFFF" />
      </Pressable>
    </View>
  </Modal>;
}

export function PaymentEditor({ order, busy, format, received, noticeProvider, amountUnknown = false, choices, onConfirm }: { /** Products came in from the chat after the receipt. */ amountUnknown?: boolean; order: OrderAggregateResponse; busy: boolean; received: Money | null; noticeProvider: WalletProvider | null;
  choices: PaymentMethodChoices; format: (value: { amount: number; currency: string }) => string;
  onConfirm: (amount: string, method: PaymentSelection, deductStockIfPartial: boolean) => void }) {
  const { t } = useTranslation();
  const balance = order.balanceDue.amount;
  const prefill = received ? approvalPrefill(order.balanceDue, received).amount : balance;
  // What the payment reader received is suggested; without it, a receipt older than an addition opens without an amount.
  const unknown = amountUnknown && !received;
  const [typed, setTyped] = useState<Pick<PaymentFieldsValue, "amount" | "deductStockIfPartial" | "selection">>({ amount: balance > 0 && !unknown ? prefill.toFixed(2) : "", deductStockIfPartial: false, selection: null });
  // The preset follows the list: it may arrive after the form opens; once the seller chooses, her choice stays.
  const selection = selectionInList(choices.state, typed.selection) ?? presetSelection(choices.state, { kind: "approve", noticeProvider });
  const value: PaymentFieldsValue = { ...typed, selection };
  const amountNumber = Number(normalizeDecimalInput(value.amount));
  const showStock = offersPartialStockDeduction(order, value.amount.trim() && Number.isFinite(amountNumber) ? { amount: amountNumber, currency: order.total.currency } : null);
  const paid = balance <= 0;
  const problem = paid ? null : paymentAmountProblem(value.amount, balance, order.total.currency);
  // An amount left empty on purpose is not an error until something is typed.
  const amountError = unknown && value.amount === "" ? "" : paymentAmountMessage(t, problem, format(order.balanceDue));
  const needsChoice = paymentChoiceReady(choices.state) && selection === null;
  return <View style={styles.section}>
    {paid ? <ThemedText accessibilityRole="alert">{t('paymentZeroBalance')}</ThemedText>
      : <PaymentFields value={value} onChange={setTyped} currency={order.total.currency} busy={busy} choices={choices} showStockOption={showStock} amountError={amountError} amountNote={unknown ? t('amountAfterChatAdditions') : ""}
        selectionError={needsChoice ? t('choosePaymentMethod') : ""} />}
    <Button disabled={busy || paid || problem !== null || selection === null} loading={busy} accessibilityHint={amountError || undefined}
      onPress={() => { if (selection) onConfirm(value.amount, selection, showStock && value.deductStockIfPartial); }}>{t('confirmPayment')}</Button>
  </View>;
}

/** Buyer-reported payment review: the receipt, the editable amount and method, and both decisions in one centered dialog. */
export function ReceiptReviewModal({ title, closeLabel, summary, rejectLabel, unavailableLabel, busy, error, rejection, notice, candidates, editor, loadUrl, onClose, onReject }: {
  title: string; closeLabel: string; summary: string; rejectLabel: string; unavailableLabel: string; busy: boolean; error: string;
  rejection: React.ReactNode; notice: React.ReactNode; candidates: React.ReactNode; editor: React.ReactNode; loadUrl: () => Promise<string | null>; onClose: () => void; onReject: () => void }) {
  const theme = useTheme();
  const window = useWindowDimensions();
  const [image, setImage] = useState<{ url: string | null } | null>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const load = useRef(loadUrl);
  useEffect(() => { let active = true; void load.current().then(url => { if (active) setImage({ url }); }); return () => { active = false; }; }, []);
  const width = Math.min(window.width, 640) - 72, maxHeight = window.height * 0.36;
  const height = ratio === null ? Math.min(width * 1.6, maxHeight) : Math.min(width / ratio, maxHeight);
  return <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
    <KeyboardAvoidingView style={[styles.reviewBackdrop, rejection ? { justifyContent: "flex-start", paddingTop: window.height * 0.1 } : null]} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.reviewCard, { backgroundColor: theme.backgroundElement, maxHeight: window.height * 0.88 }]}>
        <View style={styles.reviewHeader}>
          <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{title}</ThemedText>
          <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} disabled={busy} hitSlop={8} onPress={onClose}
            style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.6 : 1 }]}>
            <SymbolView name={{ ios: "xmark", android: "close" }} size={24} tintColor={theme.text} />
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.reviewBody}>
        {rejection ? <>{notice}{rejection}</> : <>
          <View style={[styles.reviewImage, { height, backgroundColor: theme.backgroundSelected }]}>
            {image?.url ? <Image source={{ uri: image.url }} contentFit="contain" transition={150} style={StyleSheet.absoluteFill}
              onLoad={event => { if (event.source.width > 0 && event.source.height > 0) setRatio(event.source.width / event.source.height); }}
              onError={() => setImage({ url: null })} /> : null}
            {image === null || (image.url && ratio === null) ? <ActivityIndicator color={theme.textSecondary} /> : null}
            {image && !image.url ? <ThemedText type="small" themeColor="textSecondary">{unavailableLabel}</ThemedText> : null}
          </View>
          <ThemedText style={styles.semibold}>{summary}</ThemedText>
          {notice}
          {candidates}
          {editor}
          <Button variant="secondary" disabled={busy} onPress={onReject}>{rejectLabel}</Button>
        </>}
        {error ? <ThemedText style={{ color: theme.error }} accessibilityRole="alert">{error}</ThemedText> : null}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

export function RejectionForm({ reason, busy, onChange, onBack, onConfirm }: { reason: string; busy: boolean;
  onChange: (reason: string) => void; onBack: () => void; onConfirm: () => void }) {
  const { t } = useTranslation();
  return <View style={styles.section}>
    <ThemedText type="subtitle" accessibilityRole="header">{t('rejectTitle')}</ThemedText>
    <ThemedText>{t('rejectHelp')}</ThemedText>
    <Field disabled={busy}><FieldLabel>{t('rejectReason')}</FieldLabel>
      <Input value={reason} onChangeText={onChange} maxLength={200} multiline accessibilityLabel={t('rejectReason')} /></Field>
    <Button disabled={busy} loading={busy} onPress={onConfirm}>{t('rejectConfirm')}</Button>
    <Button variant="ghost" disabled={busy} onPress={onBack}>{t('rejectBack')}</Button>
  </View>;
}

const styles = StyleSheet.create({
  reviewBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.6)" },
  reviewCard: { alignSelf: "stretch", maxWidth: 600, marginHorizontal: 20, padding: 16, gap: 12, borderRadius: 20, overflow: "hidden" },
  reviewBody: { gap: 12 },
  reviewHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  reviewImage: { alignSelf: "stretch", borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  receiptBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.85)" },
  receiptFrame: { borderRadius: 12, overflow: "hidden" },
  receiptClose: { position: "absolute", right: 16, width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.18)" },
  iconButton: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  page: { flex: 1 }, flex: { flex: 1 }, section: { gap: 10 }, semibold: { fontWeight: "600" },
});
