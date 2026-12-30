import { useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import type { CompanyId } from "@mobile/features/whatsapp/domain/ids";
import type { ConversationSummary } from "@mobile/features/whatsapp/domain/stored-message";
import { useFeature } from "@mobile/features/users/presentation/use-can";
import { useChatReplies } from "@mobile/features/whatsapp/presentation/use-chat-replies";
import { ConversationRow } from "@mobile/features/whatsapp/presentation/conversation-row";
import { useWhatsApp } from "@mobile/features/whatsapp/presentation/whatsapp-provider";

type Load = { kind: "loading" } | { kind: "error" } | { kind: "ready"; items: readonly ConversationSummary[] };

export default function ConversationsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { noticeChatMissing } = useLocalSearchParams<{ noticeChatMissing?: string }>();
  const { state } = useAccess();
  const { runtime, status, messagesVersion } = useWhatsApp();
  const companyId = state.status === "ready" ? state.company.id : null;
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  const [version, setVersion] = useState(0);

  // Reloads when messages are stored or synced (messagesVersion) and when the connection changes.
  useEffect(() => {
    if (!runtime || !companyId) return;
    let cancelled = false;
    void runtime.store.listConversations(companyId as CompanyId).then((result) => {
      if (!cancelled) setLoad(result.success ? { kind: "ready", items: result.data } : { kind: "error" });
    });
    return () => { cancelled = true; };
  }, [runtime, companyId, messagesVersion, status.connection, version]);

  // The names refresh when the list is first shown and each time it regains focus, not on every reload: the list reloads after
  // every stored batch and every sync, and a history sync would otherwise ask core once per message.
  const focused = useIsFocused();
  const items = useRef<readonly ConversationSummary[]>([]);
  const listed = load.kind === "ready";
  useEffect(() => { items.current = load.kind === "ready" ? load.items : []; }, [load]);
  useEffect(() => {
    if (!runtime || !companyId || !focused || !listed || items.current.length === 0) return;
    void runtime.refreshContactNames(items.current.map(({ accountId, chatId }) => ({ accountId, chatId })));
  }, [runtime, companyId, focused, listed]);

  // Asked on focus and every 30 s, not on every stored batch: a history sync would ask core once per message.
  const answers = useFeature("automatic_replies");
  const incomingIds = load.kind === "ready" ? load.items.flatMap((item) => item.lastIncomingCoreId ?? []) : [];
  const replies = useChatReplies(answers ? runtime?.loadChatReplies ?? null : null, companyId as CompanyId | null, incomingIds, focused, { onNewIds: false });
  const replyOf = new Map(replies.map((reply) => [reply.messageId, reply]));

  if (load.kind === "loading") return <ScreenState status="loading" title={t("whatsappChats")} />;
  if (load.kind === "error") return <ScreenState status="error" title={t("whatsappLoadError")} onRetry={() => { setLoad({ kind: "loading" }); setVersion((value) => value + 1); }} />;
  const now = new Date();

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.root}>
        <FlatList
          data={load.items}
          extraData={replies}
          keyExtractor={(item) => item.chatId}
          ListHeaderComponent={<>
            <ThemedText type="title" accessibilityRole="header" style={styles.title}>{t("whatsappChats")}</ThemedText>
            {noticeChatMissing === "1" ? <ThemedText themeColor="textSecondary" accessibilityRole="alert" style={styles.gone}>{t("whatsappNoticeChatGone")}</ThemedText> : null}
          </>}
          ListEmptyComponent={<ScreenState status="empty" title={t("whatsappNoChats")} description={t("whatsappNoChatsDescription")} />}
          renderItem={({ item }) => (
            <ConversationRow conversation={item} reply={replyOf.get(item.lastIncomingCoreId ?? "")} now={now}
              onPress={() => router.push({ pathname: "/whatsapp/chats/[chatId]", params: { chatId: item.chatId } })} />
          )}
        />
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 }, title: { padding: 16 }, gone: { paddingHorizontal: 16, paddingBottom: 8 } });
