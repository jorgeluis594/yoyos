import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { cashRegister } from "@mobile/features/cash-register/composition";
import { amountOf } from "../domain/amount";
import { money, personNameText, timeOf } from "./format";
import { Notice } from "./notice";
import tokens from "../../../../../../docs/design-tokens.json";

type Said = Readonly<{ kind: "invalid_amount" | "not_sent" | "in_doubt" | "unverified" | "shift_closed" }> | Readonly<{ kind: "already_open"; text: string }> | null;

/**
 * «La caja está cerrada» with **Abrir caja**. One shift id lives as long as the form, so repeating a lost opening never creates a
 * second shift. The caller hears of the opened shift, of someone else's and of a branch the person no longer sells in.
 */
export function OpenRegisterForm({ branch = null, onOpened, onAlreadyOpen, onBranchRefused }: {
  /** The branch whose register is opened; `null` while the business has no branches. */
  branch?: Readonly<{ id: string; name: string | null }> | null;
  onOpened: () => void;
  /** Read the register again: someone else opened it. `text` says who. */
  onAlreadyOpen?: ((text: string) => void) | undefined;
  onBranchRefused?: (() => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState("");
  const [said, setSaid] = useState<Said>(null);
  const [saving, setSaving] = useState(false);
  const shiftId = useRef<string | null>(null);
  const sending = useRef(false);

  async function submit() {
    if (sending.current) return;
    const openingAmount = amountOf(typed);
    if (openingAmount === null) { setSaid({ kind: "invalid_amount" }); return; }
    sending.current = true;
    setSaid(null);
    setSaving(true);
    const outcome = await cashRegister.openRegister({ shiftId: shiftId.current ??= cashRegister.newShiftId(), openingAmount, branchId: branch?.id ?? null },
      () => setSaid({ kind: "in_doubt" }));
    sending.current = false;
    setSaving(false);
    switch (outcome.status) {
      case "opened": onOpened(); return;
      case "already_open": {
        const text = t("cashRegister.open.alreadyOpen", { name: personNameText(t, outcome.openedByName), time: timeOf(outcome.openedAt, i18n.language), amount: money(outcome.openingAmount, i18n.language) });
        setSaid({ kind: "already_open", text });
        onAlreadyOpen?.(text);
        return;
      }
      case "branch_lost":
        if (onBranchRefused) { setSaid(null); onBranchRefused(); } else setSaid({ kind: "not_sent" });
        return;
      // A shift that was already closed never opens again: the next attempt is a new shift.
      case "shift_closed": shiftId.current = null; setSaid({ kind: "shift_closed" }); return;
      default: setSaid({ kind: outcome.status });
    }
  }

  const invalid = said?.kind === "invalid_amount";
  return <View style={styles.form}>
    <ThemedText type="subtitle" accessibilityRole="header">{t("cashRegister.open.title")}</ThemedText>
    {said?.kind === "already_open" ? <Notice>{said.text}</Notice> : null}
    {said && said.kind !== "already_open" && !invalid ? <Notice error>{t(said.kind === "not_sent" ? "cashRegister.open.notSent" : said.kind === "in_doubt" ? "cashRegister.open.inDoubt"
      : said.kind === "unverified" ? "cashRegister.open.unverified" : "cashRegister.open.shiftClosed")}</Notice> : null}
    <Field invalid={invalid} disabled={saving}>
      <FieldLabel>{t("cashRegister.open.amount")}</FieldLabel>
      <Input value={typed} keyboardType="decimal-pad" onChangeText={(value) => { setTyped(value); setSaid(null); }} />
      {invalid ? <FieldError>{t("cashRegister.open.invalidAmount")}</FieldError> : null}
    </Field>
    <Button loading={saving} onPress={() => void submit()}>{t(saving ? "cashRegister.open.submitting" : "cashRegister.open.submit")}</Button>
  </View>;
}

const styles = StyleSheet.create({ form: { gap: tokens.spacing["4"] } });
