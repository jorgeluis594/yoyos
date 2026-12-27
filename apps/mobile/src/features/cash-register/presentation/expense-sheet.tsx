/** @jsxImportSource react */
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useConfirmLeave, useLeaveGuard } from "@mobile/components/leave-guard";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";
import { cashRegister } from "@mobile/features/cash-register/composition";
import type { ExpenseOutcome } from "../application/register-operations";
import { amountOf } from "../domain/amount";
import { Notice } from "./notice";
import tokens from "../../../../../../docs/design-tokens.json";

/** The longest motive the server accepts. */
const maxMotiveLength = 100;

type Said = "not_sent" | "in_doubt" | "unverified" | null;

/** **Registrar gasto**. `expenseId` stays the same until an expense with it is known, so repeating never records two. */
export function ExpenseSheet({ scope, branchId, shiftId, expenseId, unverified = false, onRecorded, onShiftClosed, onConflict, onBranchRefused, onClose }: {
  scope: string; branchId: string | null; shiftId: string; expenseId: string;
  /** An earlier sending of this id has no answer and the register could not be read. */
  unverified?: boolean;
  onRecorded: () => void; onConflict: () => void; onClose: () => void; onBranchRefused: () => void;
  /** `true` when the unanswered expense may be in the closed shift. */
  onShiftClosed: (maybeRecorded: boolean) => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [amount, setAmount] = useState("");
  const [motive, setMotive] = useState("");
  const [errors, setErrors] = useState<Readonly<{ amount?: boolean; motive?: boolean }>>({});
  const [said, setSaid] = useState<Said>(unverified ? "unverified" : null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const confirmLeave = useConfirmLeave();
  const dirty = amount !== "" || motive !== "";

  useLeaveGuard(dirty ? {
    title: t("discardChanges"), description: t("discardDescription"), confirmLabel: t("discard"), cancelLabel: t("keepEditing"),
    onLeave: async () => { onClose(); return "leave"; },
  } : null);

  const settle = (outcome: ExpenseOutcome) => {
    switch (outcome.status) {
      case "recorded": onRecorded(); return;
      case "shift_closed": onShiftClosed(outcome.maybeRecorded); return;
      case "conflict": onConflict(); return;
      case "branch_lost": onBranchRefused(); return;
      case "invalid": setSaid(null); setErrors({ amount: true }); return;
      default: setSaid(outcome.status);
    }
  };

  async function submit() {
    if (sending.current) return;
    const value = amountOf(amount);
    const invalid = { amount: value === null || value === 0, motive: motive.trim() === "" };
    if (said !== "unverified") {
      setErrors(invalid);
      if (value === null || invalid.amount || invalid.motive) return;
      setSaid(null);
    }
    sending.current = true;
    setBusy(true);
    const outcome = said === "unverified"
      ? await cashRegister.verifyExpense(scope, branchId, { expenseId, shiftId })
      : await cashRegister.recordExpense(scope, branchId, { expenseId, shiftId, amount: value!, motive: motive.trim() }, () => setSaid("in_doubt"));
    sending.current = false;
    setBusy(false);
    settle(outcome);
  }

  /** Closing with something typed asks first; the guard itself closes. */
  const close = () => {
    if (busy) return;
    if (!dirty) { onClose(); return; }
    void confirmLeave();
  };

  return <Modal visible transparent animationType="slide" onRequestClose={close}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Pressable style={styles.scrim} accessible={false} importantForAccessibility="no" accessibilityElementsHidden onPress={close} />
      <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <ThemedText type="subtitle" accessibilityRole="header">{t("cashRegister.expense.record")}</ThemedText>
          {said ? <Notice error>{t(said === "not_sent" ? "cashRegister.notSent" : said === "in_doubt" ? "cashRegister.inDoubt" : "cashRegister.unverified")}</Notice> : null}
          <Field invalid={errors.amount === true} disabled={busy}>
            <FieldLabel>{t("cashRegister.expense.amount")}</FieldLabel>
            <Input value={amount} keyboardType="decimal-pad" onChangeText={(value) => { setAmount(value); setErrors({}); }} />
            {errors.amount ? <FieldError>{t("cashRegister.expense.invalidAmount")}</FieldError> : null}
          </Field>
          <Field invalid={errors.motive === true} disabled={busy}>
            <FieldLabel>{t("cashRegister.expense.motive")}</FieldLabel>
            <Input value={motive} maxLength={maxMotiveLength} onChangeText={(value) => { setMotive(value); setErrors({}); }} />
            {errors.motive ? <FieldError>{t("cashRegister.expense.missingMotive")}</FieldError> : null}
          </Field>
          <View style={styles.actions}>
            <Button loading={busy} onPress={() => void submit()}>{t(said === "unverified" ? "cashRegister.verify" : busy ? "cashRegister.expense.recording" : "cashRegister.expense.record")}</Button>
            <Button variant="outline" disabled={busy} onPress={close}>{t("cashRegister.expense.cancel")}</Button>
          </View>
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { maxHeight: "85%", borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay, borderTopWidth: tokens.sizing.borderWidth },
  body: { padding: tokens.spacing["4"], gap: tokens.spacing["4"] },
  actions: { gap: tokens.spacing["2"] },
});
