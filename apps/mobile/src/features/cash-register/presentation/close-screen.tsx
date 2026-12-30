import { useEffect, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { isCurrency, type Money } from "@shared/money";
import { useLeaveGuard } from "@mobile/components/leave-guard";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { cashRegister } from "@mobile/features/cash-register/composition";
import type { CloseOutcome } from "../application/register-operations";
import { amountOf, differenceOf } from "../domain/amount";
import { differenceText, money, personNameText } from "./format";
import { Notice } from "./notice";
import { useRegisterFlow } from "./register-flow";
import { RegisterTopBar } from "./top-bar";
import tokens from "../../../../../../docs/design-tokens.json";

type Said = Readonly<{ kind: "not_sent" | "in_doubt" | "unverified" }> | Readonly<{ kind: "changed"; expected: Money }> | null;

/**
 * **Cerrar caja**. The counted amount stays when closing is refused; after a lost answer the shift is read before anything else is
 * offered.
 */
export default function CloseScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ shiftId: string; expected: string; currency: string; registerBranchId?: string }>();
  const branchId = params.registerBranchId ?? null;
  const shiftId = params.shiftId;
  const flow = useRegisterFlow();
  const [typed, setTyped] = useState("");
  const [expected, setExpected] = useState<Money>(() => ({ amount: Number(params.expected), currency: isCurrency(params.currency) ? params.currency : "PEN" }));
  const [invalid, setInvalid] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const sending = useRef(false);
  const counted = amountOf(typed);

  useLeaveGuard(typed !== "" && !done ? {
    title: t("discardChanges"), description: t("discardDescription"), confirmLabel: t("discard"), cancelLabel: t("keepEditing"),
    onLeave: async () => { setTyped(""); return "leave"; },
  } : null);

  // Back to «Caja» once there is nothing left to lose; not when the person is already elsewhere.
  useEffect(() => { if (done && navigation.isFocused()) router.back(); }, [done, navigation, router]);

  // Cash may have moved while the app was away.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      void cashRegister.readRegister(branchId).then((state) => {
        if (state.success && state.data.status === "open" && state.data.shift.id === shiftId) setExpected(state.data.summary.cash.expected);
      });
    });
    return () => subscription.remove();
  }, [branchId, shiftId]);

  function settle(outcome: CloseOutcome) {
    switch (outcome.status) {
      case "closed":
        flow.setNotice(null);
        flow.setFinal({ branchId, shift: outcome.shift });
        setDone(true);
        return;
      case "closed_by_other":
        flow.setNotice(outcome.name === null ? t("cashRegister.closedMeanwhile") : t("cashRegister.closedByOther", { name: personNameText(t, outcome.name) }));
        setDone(true);
        return;
      case "branch_lost":
        flow.setNotice(t("saleBranch.noLongerThere"));
        setDone(true);
        return;
      case "changed": setExpected(outcome.expectedCash); setSaid({ kind: "changed", expected: outcome.expectedCash }); return;
      case "invalid_amount": setSaid(null); setInvalid(true); return;
      default: setSaid({ kind: outcome.status });
    }
  }

  async function submit() {
    if (sending.current) return;
    const unverified = said?.kind === "unverified";
    if (!unverified && counted === null) { setInvalid(true); return; }
    sending.current = true;
    setBusy(true);
    if (!unverified) setSaid(null);
    const outcome = unverified ? await cashRegister.verifyClose(branchId, shiftId)
      : await cashRegister.closeRegister(branchId, { shiftId, countedAmount: counted!, expectedCash: expected.amount }, () => setSaid({ kind: "in_doubt" }));
    sending.current = false;
    setBusy(false);
    settle(outcome);
  }

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <RegisterTopBar title={t("cashRegister.close.title")} onBack={() => router.back()} />
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {said ? <Notice error>{said.kind === "changed" ? t("cashRegister.close.changed", { amount: money(said.expected, i18n.language) })
          : t(said.kind === "not_sent" ? "cashRegister.notSent" : said.kind === "in_doubt" ? "cashRegister.inDoubt" : "cashRegister.unverified")}</Notice> : null}
        <View accessible>
          <ThemedText type="small" themeColor="textSecondary">{t("cashRegister.close.expected")}</ThemedText>
          <ThemedText type="title">{money(expected, i18n.language)}</ThemedText>
        </View>
        <Field invalid={invalid} disabled={busy}>
          <FieldLabel>{t("cashRegister.close.counted")}</FieldLabel>
          <Input value={typed} keyboardType="decimal-pad" onChangeText={(value) => { setTyped(value); setInvalid(false); }} />
          {invalid ? <FieldError>{t("cashRegister.invalidAmount")}</FieldError> : null}
        </Field>
        {counted !== null ? <ThemedText type="subtitle" accessibilityLiveRegion="polite">{differenceText(t, differenceOf(counted, expected), i18n.language)}</ThemedText> : null}
        <ThemedText type="small" themeColor="textSecondary">{t("cashRegister.close.hint")}</ThemedText>
      </ScrollView>
      <View style={styles.bar}>
        <Button loading={busy} onPress={() => void submit()}>{t(said?.kind === "unverified" ? "cashRegister.verify" : busy ? "cashRegister.close.submitting" : "cashRegister.close.submit")}</Button>
        <Button variant="outline" disabled={busy} onPress={() => router.back()}>{t("cashRegister.close.keep")}</Button>
      </View>
    </KeyboardAvoidingView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: tokens.spacing["4"], gap: tokens.spacing["4"], width: "100%", maxWidth: 640, alignSelf: "center" },
  bar: { gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["3"], width: "100%", maxWidth: 640, alignSelf: "center" },
});
