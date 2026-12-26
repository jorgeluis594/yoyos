import { useRef, useState } from "react";
import { Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import type { PendingResolution } from "@mobile/features/whatsapp/domain/chat-pendings";
import type { PendingSender } from "@mobile/features/whatsapp/presentation/use-pending-action";
import { useTheme } from "@mobile/hooks/use-theme";
import { isOnline } from "@mobile/shared/infrastructure/is-online";
import tokens from "../../../../../../docs/design-tokens.json";

type Undo = Readonly<{ kind: "idle" } | { kind: "saving" } | { kind: "verifying" } | { kind: "doubt" } | { kind: "not_sent" } | { kind: "failed" }>;

/** What a person decided about a product of this message, with **Deshacer** or why it cannot be undone. */
export function ResolutionLine({ resolution, send, onChanged }: Readonly<{ resolution: PendingResolution; send: PendingSender; onChanged: () => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  // Under the text of the line, past its icon, which on Android grows with the text.
  const indent = { marginLeft: (tokens.sizing.iconInline + 2) * (Platform.OS === "android" ? fontScale : 1) + tokens.spacing["2"] };
  const [undo, setUndo] = useState<Undo>({ kind: "idle" });
  const busy = useRef(false);
  const { added } = resolution;
  const line = added ? [added.productName, ...added.values, ...(added.quantity > 1 ? [`×${added.quantity}`] : [])].join(" · ") : "";
  const text = added ? t(resolution.byMe ? "pending.addedByMe" : "pending.added", { line }) : t("pending.declined");

  const run = async (wasInDoubt: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setUndo({ kind: wasInDoubt ? "verifying" : "saving" });
    try {
      if (!wasInDoubt && !await isOnline()) { setUndo({ kind: "not_sent" }); return; }
      const outcome = await send({ kind: "undo", resolutionId: resolution.id }, wasInDoubt, () => setUndo({ kind: "verifying" }));
      if (outcome.kind === "in_doubt") { setUndo({ kind: "doubt" }); return; }
      if (outcome.kind === "not_sent") { setUndo({ kind: "not_sent" }); return; }
      // A refusal of core says its reason in the next read.
      setUndo({ kind: outcome.kind === "refused" && outcome.error.code !== "UNDO_REFUSED" ? "failed" : "idle" });
      onChanged();
    } finally { busy.current = false; }
  };

  const message = undo.kind === "verifying" ? t("orderReview.undoInDoubt") : undo.kind === "doubt" ? t("pending.undoInDoubt")
    : undo.kind === "not_sent" || undo.kind === "failed" ? t("orderReview.undoFailed") : null;

  return (
    <View style={styles.box}>
      <View style={styles.row}>
        <ScaledSymbol name={added ? { ios: "checkmark.circle", android: "check_circle" } : { ios: "minus.circle", android: "do_not_disturb_on" }}
          size={tokens.sizing.iconInline + 2} tintColor={added ? theme.success : theme.textSecondary} />
        <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>{text}</ThemedText>
      </View>
      {message ? <ThemedText type="small" accessibilityRole="alert" accessibilityLiveRegion="polite" style={indent}>{message}</ThemedText> : null}
      {resolution.undo.kind === "refused" ? <ThemedText type="small" themeColor="textSecondary" style={indent}>{t(`orderReview.undoRefused.${resolution.undo.reason}`)}</ThemedText> : null}
      {resolution.undo.kind === "available" ? <View style={[styles.action, indent]}>
        {undo.kind === "doubt" ? <Button variant="link" onPress={() => void run(true)}>{t("pending.checkAgain")}</Button>
          : <Button variant="link" loading={undo.kind === "saving" || undo.kind === "verifying"} accessibilityLabel={t("pending.undoSpoken", { line: text })}
            onPress={() => void run(false)}>{t("orderReview.undo")}</Button>}
      </View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginHorizontal: tokens.spacing["4"], paddingHorizontal: tokens.spacing["3"], paddingTop: tokens.spacing["2"], gap: tokens.spacing["1"] },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"] },
  flex: { flex: 1 },
  action: { alignSelf: "flex-start" },
});
