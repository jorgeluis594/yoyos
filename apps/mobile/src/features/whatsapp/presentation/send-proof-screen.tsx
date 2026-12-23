import { useEffect, useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { sendProof } from "@mobile/composition/send-proof";
import { sendProofPhone } from "@mobile/composition/send-proof-phone";
import { useAccess } from "@mobile/features/users/ui-composition";
import type { ProofEntry, SendProof, StoredSend } from "@mobile/features/whatsapp/application/send-proof";
import { parseChatId, type CompanyId } from "@mobile/features/whatsapp/domain/ids";
import { ChatHeader } from "@mobile/features/whatsapp/presentation/chat-header";
import { useWhatsApp } from "@mobile/features/whatsapp/presentation/whatsapp-provider";
import tokens from "../../../../../../docs/design-tokens.json";

export default function SendProofScreen() {
  return sendProof === null ? null : <Proof proof={sendProof} />;
}

function Proof({ proof }: Readonly<{ proof: SendProof }>) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { chatId: rawChatId } = useLocalSearchParams<{ chatId: string }>();
  const { state } = useAccess();
  const { runtime } = useWhatsApp();
  const companyId = state.status === "ready" ? state.company.id : null;
  const chat = parseChatId(String(rawChatId ?? ""));
  const chatId = chat.success ? chat.data : null;
  const [found, setContact] = useState<Readonly<{ chatId: string; accountId: string; phone: string | null }> | null>(null);
  // A screen that is given another chat keeps its state: only the contact read for this chat counts.
  const contact = found !== null && found.chatId === chatId ? found : null;
  const [last, setLast] = useState<StoredSend | null>(null);
  const [sending, setSending] = useState(false);
  const entries = useSyncExternalStore(proof.subscribe, proof.entries);
  const supported = proof.supportsSending();

  useEffect(() => {
    if (!runtime || !companyId || chatId === null) return;
    let cancelled = false;
    void runtime.store.findConversationContact(companyId as CompanyId, chatId).then((result) => {
      if (!cancelled && result.success && result.data !== null) setContact({ chatId, accountId: result.data.accountId, phone: result.data.contact.phone });
    });
    return () => { cancelled = true; };
  }, [runtime, companyId, chatId]);

  useEffect(() => { void proof.last().then(setLast); }, [proof]);

  const allowed = chatId !== null && contact !== null && contact.phone !== null && contact.phone.replace(/\D/g, "") === sendProofPhone;
  const canSend = allowed && supported && !sending;
  const run = async (action: () => Promise<void>) => {
    setSending(true);
    try {
      await action();
      setLast(await proof.last());
    } finally {
      setSending(false);
    }
  };

  const describe = (entry: ProofEntry): string => {
    if (entry.type === "delivery") return `${t("whatsappProofDelivery")}: ${entry.whatsappMessageIds.join(", ")}`;
    if (entry.type === "failed") return t("whatsappProofFailed");
    const outcome = entry.outcome.kind === "accepted" ? t("whatsappProofAccepted")
      : entry.outcome.kind === "not_sent" ? t("whatsappProofNotSent")
      : entry.outcome.kind === "refused" ? t("whatsappProofRefused", { code: entry.outcome.code })
      : t("whatsappProofUnconfirmed");
    return `${outcome}: ${entry.text} (${entry.whatsappMessageId})`;
  };

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.root} edges={["top", "left", "right"]}>
        <ChatHeader title={t("whatsappProofTitle")} subtitle={contact?.phone ?? null} onBack={() => router.canGoBack() ? router.back() : router.replace("/whatsapp/chats")} />
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText accessibilityLiveRegion="polite">{t(!supported ? "whatsappProofUnsupported" : allowed ? "whatsappProofReady" : "whatsappProofBlocked")}</ThemedText>
          <Button disabled={!canSend} loading={sending} onPress={() => {
            if (chatId !== null && contact !== null) void run(() => proof.sendNew({ accountId: contact.accountId, chatId, text: (number) => t("whatsappProofText", { number }) }));
          }}>{t("whatsappProofSendNew")}</Button>
          <Button variant="outline" disabled={!canSend || last?.chatId !== chatId} onPress={() => { if (chatId !== null) void run(() => proof.resend(chatId)); }}>{t("whatsappProofResend")}</Button>
          {entries.length === 0 ? <ThemedText themeColor="textSecondary">{t("whatsappProofEmpty")}</ThemedText> : entries.map((entry) => (
            <View key={entry.key}>
              <ThemedText type="small" themeColor="textSecondary">{entry.at.toLocaleTimeString(i18n.language)}</ThemedText>
              <ThemedText type="small" selectable>{describe(entry)}</ThemedText>
            </View>
          ))}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: tokens.spacing["4"], gap: tokens.spacing["3"] },
});
