import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, ActivityIndicator, FlatList, KeyboardAvoidingView, StyleSheet, View, type CellRendererProps, type TextInput, type ViewToken } from "react-native";
import * as Clipboard from "expo-clipboard";
import { SafeAreaView } from "react-native-safe-area-context";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useFeature } from "@mobile/features/users/ui-composition";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useNoticeArrivals } from "@mobile/features/notifications/composition";
import { locateNoticeMessage, type NoticeSearchProgress } from "@mobile/features/whatsapp/application/locate-notice-message";
import { parseChatId, parseCoreMessageId, type CompanyId } from "@mobile/features/whatsapp/domain/ids";
import { contactLabelOf } from "@mobile/features/whatsapp/domain/contact-label";
import { compareCursors, sortCursorOf, type ConversationContact, type StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";
import { dayKey, daySeparatorLabel, daySeparatorSpokenLabel, timeLabel } from "@mobile/features/whatsapp/presentation/chat-dates";
import { abbreviateLid, headerLabel } from "@mobile/features/whatsapp/presentation/chat-labels";
import { ChatHeader } from "@mobile/features/whatsapp/presentation/chat-header";
import { DaySeparator } from "@mobile/features/whatsapp/presentation/day-separator";
import { MessageBubble } from "@mobile/features/whatsapp/presentation/message-bubble";
import { OrderMark, orderMarkHeight } from "@mobile/features/whatsapp/presentation/order-mark";
import { OrderStrip } from "@mobile/features/whatsapp/presentation/order-strip";
import { LinkNotices, SendLinkRow, UnreadPendingsRow } from "@mobile/features/whatsapp/presentation/order-link";
import { useOrderLink } from "@mobile/features/whatsapp/presentation/use-order-link";
import { OrderReviewModal } from "@mobile/features/orders/ui-composition";
import type { PendingResolution } from "@mobile/features/whatsapp/domain/chat-pendings";
import { PendingAction } from "@mobile/features/whatsapp/presentation/pending-action";
import { ResolutionLine } from "@mobile/features/whatsapp/presentation/resolution-line";
import { useChatPendings } from "@mobile/features/whatsapp/presentation/use-chat-pendings";
import { chatCoreIdsOf, useChatOrders } from "@mobile/features/whatsapp/presentation/use-chat-orders";
import { placeReplies } from "@mobile/features/whatsapp/domain/chat-replies";
import { ReplyBubble } from "@mobile/features/whatsapp/presentation/reply-bubble";
import { useChatReplies } from "@mobile/features/whatsapp/presentation/use-chat-replies";
import { MessageImage } from "@mobile/features/whatsapp/presentation/message-image";
import { QuestionBox } from "@mobile/components/ui/question-box";
import { addQuestion } from "@mobile/features/whatsapp/domain/draft-text";
import { bandTexts, ConnectionBand } from "@mobile/features/whatsapp/presentation/connection-band";
import { MessageComposer } from "@mobile/features/whatsapp/presentation/message-composer";
import { SendFailureNotice } from "@mobile/features/whatsapp/presentation/message-status";
import { sendingAvailability } from "@mobile/features/whatsapp/presentation/whatsapp-status";
import { createReadingAnchor } from "@mobile/features/whatsapp/presentation/reading-anchor";
import { useOpenQuestions } from "@mobile/features/whatsapp/presentation/use-open-questions";
import { useWhatsApp } from "@mobile/features/whatsapp/presentation/whatsapp-provider";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

const pageSize = 30;

/** Messages are newest first by send time: the latest page replaces its copies by id (sync state may have changed) and keeps the older pages already loaded. */
export function mergeLatest(previous: readonly StoredMessage[], latest: readonly StoredMessage[]): readonly StoredMessage[] {
  const latestIds = new Set(latest.map((message) => message.id));
  return [...latest, ...previous.filter((message) => !latestIds.has(message.id))]
    .sort((a, b) => compareCursors(sortCursorOf(b), sortCursorOf(a)));
}

export default function ConversationScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const { chatId: rawChatId, noticeMessageId: rawNoticeMessageId } = useLocalSearchParams<{ chatId: string; noticeMessageId?: string }>();
  const noticeMessageId = typeof rawNoticeMessageId === "string" && rawNoticeMessageId !== "" ? rawNoticeMessageId : null;
  const { state } = useAccess();
  const { runtime, status: connectionStatus, messagesVersion, connection, reloadConnection } = useWhatsApp();
  const companyId = state.status === "ready" ? state.company.id : null;
  const chat = parseChatId(String(rawChatId ?? ""));
  const [messages, setMessages] = useState<readonly StoredMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<"loading" | "searching" | "ready" | "error" | "notice_error" | "chat_missing">(noticeMessageId === null ? "loading" : "searching");
  const [noticeGone, setNoticeGone] = useState(false);
  // Messages carrying the «Aviso» label; they keep it until the seller leaves the chat.
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<FlatList<StoredMessage>>(null);
  // Holds the message being read in place when marks and question boxes add height (the native prop only covers new messages).
  const [anchor] = useState(createReadingAnchor);
  // Reports each cell's position; it must keep its identity, or the list would remount every cell.
  const [Cell] = useState(() => function AnchoredCell({ onLayout, ...props }: CellRendererProps<StoredMessage>) {
    return <View {...props} onLayout={(event) => { anchor.cellLayout(props.item.id, event.nativeEvent.layout.y, event.nativeEvent.layout.height); onLayout?.(event); }} />;
  });
  // The message to bring into view once, right after the notice's range is first laid out.
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);

  useEffect(() => { anchor.listed(new Set(messages.map((message) => message.id))); }, [anchor, messages]);

  const chatId = chat.success ? chat.data : null;
  // Null until it is read; the header shows the abbreviated identifier meanwhile.
  const [contact, setContact] = useState<ConversationContact | null>(null);
  const accountId = contact?.accountId ?? null;
  const [reloads, setReloads] = useState(0);
  // What a failed notice search had loaded, so Reintentar continues from there instead of starting over.
  const searchProgress = useRef<Readonly<{ coreMessageId: string; progress: NoticeSearchProgress }> | null>(null);
  // The announcement is for the seller looking at this chat, not for another tab with the chat still mounted.
  const focused = useIsFocused();
  // Bumped when a notice for this chat arrives, so the open questions load again.
  const [noticeArrivals, setNoticeArrivals] = useState(0);
  const questions = useOpenQuestions(runtime?.questions ?? null, companyId as CompanyId | null, messages, { focused, refresh: noticeArrivals });
  const orders = useChatOrders(runtime?.loadChatOrders ?? null, companyId as CompanyId | null, messages, contact?.accountId ?? null, focused);
  // A mark that appears while reading old history: hold the position in the same frame as the new content, not after the layout is reported.
  const shownMarks = useRef(orders.marks);
  useLayoutEffect(() => {
    const changes = new Map<string, number>();
    for (const id of orders.marks.keys()) if (!shownMarks.current.has(id)) changes.set(id, orderMarkHeight);
    for (const id of shownMarks.current.keys()) if (!orders.marks.has(id)) changes.set(id, -orderMarkHeight);
    shownMarks.current = orders.marks;
    const target = anchor.expectGrowth(changes);
    if (target !== null) list.current?.scrollToOffset({ offset: target, animated: false });
  }, [anchor, orders.marks]);
  const coreIds = useMemo(() => chatCoreIdsOf(messages, accountId), [messages, accountId]);
  const pendings = useChatPendings(runtime ? runtime.loadChatPendings ?? null : undefined, companyId as CompanyId | null, coreIds, focused);
  const answers = useFeature("automatic_replies");
  const replyIds = useMemo(() => [...chatCoreIdsOf(messages, accountId).keys()], [messages, accountId]);
  const replies = useChatReplies(answers ? runtime?.loadChatReplies ?? null : null, companyId as CompanyId | null, replyIds, focused);
  const placedReplies = useMemo(() => placeReplies(messages, replies, coreIds), [messages, replies, coreIds]);
  // Only what was read speaks for the chat: without it, or with a core without the feature, it works as before.
  const current = pendings.status === "known" ? pendings.current : null;
  // The loaded message of the shown pending, and those whose question the action replaces.
  const shownMessage = current ? coreIds.get(current.messageId) ?? null : null;
  const unresolvedMessages = useMemo(() => new Set(pendings.status === "known" ? pendings.pendings.flatMap((pending) => coreIds.get(pending.messageId) ?? []) : []),
    [pendings.status, pendings.pendings, coreIds]);
  const resolutionsByMessage = useMemo(() => {
    const byMessage = new Map<string, PendingResolution[]>();
    for (const resolution of pendings.status === "unsupported" ? [] : pendings.resolutions) {
      const id = coreIds.get(resolution.messageId);
      if (id !== undefined) byMessage.set(id, [...(byMessage.get(id) ?? []), resolution]);
    }
    return byMessage;
  }, [pendings.status, pendings.resolutions, coreIds]);
  const openOrder = (id: string) => router.push({ pathname: "/whatsapp/chats/order/[id]", params: { id } });
  // What the rows show besides the messages; a new object only when it changes, so rows are not rebuilt on every render.
  const listState = useMemo(() => ({ marked, questions, marks: orders.marks, shownMessage, unresolvedMessages, resolutionsByMessage, placedReplies }),
    [marked, questions, orders.marks, shownMessage, unresolvedMessages, resolutionsByMessage, placedReplies]);
  const announce = useRef(() => undefined as void);
  useEffect(() => { announce.current = () => { if (focused) AccessibilityInfo.announceForAccessibility(t("whatsappNoticeScreenReader")); }; });

  useEffect(() => {
    if (!runtime || !companyId || chatId === null) return;
    let cancelled = false;
    const loadLatest = async (onFailure: "error" | "notice_error") => {
      const result = await runtime.store.listMessages(companyId as CompanyId, chatId, { before: null, limit: pageSize });
      if (cancelled) return null;
      if (!result.success) { setStatus(onFailure); return null; }
      setMessages(result.data);
      setHasMore(result.data.length === pageSize);
      return result.data;
    };
    const openNotice = async (coreMessageId: string) => {
      setStatus("searching");
      setNoticeGone(false);
      const parsed = parseCoreMessageId(coreMessageId);
      const resume = searchProgress.current?.coreMessageId === coreMessageId ? searchProgress.current.progress : undefined;
      const located = parsed.success ? await locateNoticeMessage(runtime.store, companyId as CompanyId, chatId, parsed.data, {
        resume,
        onProgress: (progress) => {
          if (cancelled) return;
          searchProgress.current = { coreMessageId, progress };
          setMessages(progress.messages);
        },
      }) : null;
      if (cancelled) return;
      if (located === null || located.success || located.error.code === "MESSAGE_NOT_FOUND") searchProgress.current = null;
      if (located?.success) {
        setMessages(located.data.messages);
        setHasMore(true);
        setMarked((previous) => new Set(previous).add(located.data.target.id));
        setScrollTarget(located.data.target.id);
        setStatus("ready");
        announce.current();
        return;
      }
      if (located !== null && located.error.code !== "MESSAGE_NOT_FOUND") { setStatus("notice_error"); return; }
      // The message is gone: show the chat as it is, or say the chat is gone when nothing is left of it.
      const latest = await loadLatest("notice_error");
      if (latest === null) return;
      if (latest.length === 0) { setStatus("chat_missing"); return; }
      setNoticeGone(true);
      setStatus("ready");
    };
    if (noticeMessageId !== null) void openNotice(noticeMessageId);
    else void loadLatest("error").then((latest) => { if (latest !== null) setStatus("ready"); });
    return () => { cancelled = true; };
  }, [runtime, companyId, chatId, reloads, noticeMessageId]);

  useEffect(() => {
    if (!runtime || !companyId || chatId === null) return;
    let cancelled = false;
    void runtime.store.findConversationContact(companyId as CompanyId, chatId).then((found) => {
      if (!cancelled && found.success) setContact(found.data);
    });
    return () => { cancelled = true; };
  }, [runtime, companyId, chatId, messagesVersion]);

  // The customer name is asked once per opening of the chat; the answer reaches the header through the store change it notifies.
  useEffect(() => {
    if (!runtime || !companyId || chatId === null || accountId === null) return;
    void runtime.refreshContactNames([{ accountId, chatId }]);
  }, [runtime, companyId, chatId, accountId]);
  // The chat's own number, to know whether it now receives through the official connection.
  const [chatNumber, setChatNumber] = useState<string | null>(null);
  useEffect(() => {
    if (!runtime || accountId === null) return;
    let cancelled = false;
    void runtime.links.numberOfAccount(accountId).then((known) => { if (!cancelled && known.success) setChatNumber(known.data); });
    return () => { cancelled = true; };
  }, [runtime, accountId, connectionStatus]);
  useEffect(() => { if (focused) void reloadConnection(); }, [focused, reloadConnection]);

  // A notice for this chat marks its message in place: the list is neither reloaded nor scrolled.
  useNoticeArrivals((destination) => {
    if (destination.target !== "message" || !runtime || !companyId || chatId === null) return;
    const parsed = parseCoreMessageId(destination.messageId);
    if (!parsed.success) return;
    void runtime.store.findByCoreMessageId(companyId as CompanyId, parsed.data).then((found) => {
      if (!found.success || found.data === null || found.data.chatId !== chatId) return;
      const id = found.data.id;
      setMarked((previous) => (previous.has(id) ? previous : new Set(previous).add(id)));
      setNoticeArrivals((value) => value + 1);
      announce.current();
    });
  });

  const input = useRef<TextInput>(null);
  const [saving, setSaving] = useState(false);
  // Chats with a tap being stored; set before the next render, so a second tap in the same frame is ignored.
  const busy = useRef(new Set<string>());
  const [saveFailed, setSaveFailed] = useState(false);
  // A send or a retry brings the chat to its last message, also once the list shows the change.
  const latestWanted = useRef(false);
  const showLatest = () => { anchor.toBottom(); list.current?.scrollToOffset({ offset: 0, animated: false }); };
  useEffect(() => {
    if (!latestWanted.current) return;
    latestWanted.current = false;
    anchor.toBottom();
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [anchor, messages]);

  const send = async () => {
    if (!runtime || chatId === null || busy.current.has(chatId)) return;
    const text = runtime.drafts.get(chatId);
    busy.current.add(chatId);
    setSaving(true);
    setSaveFailed(false);
    runtime.drafts.set(chatId, "");
    showLatest();
    const result = await runtime.sendText({ chatId, text });
    busy.current.delete(chatId);
    setSaving(false);
    if (result.success) { latestWanted.current = true; return; }
    // The text comes back, above whatever was written meanwhile.
    const written = runtime.drafts.get(chatId);
    runtime.drafts.set(chatId, written === "" ? text : `${text}\n${written}`);
    setSaveFailed(true);
  };

  const link = useOrderLink({
    runtime, companyId: companyId as CompanyId | null, chatId, accountId, orderId: orders.orderInProgress?.id ?? null, messagesVersion,
    onStarted: () => { latestWanted.current = true; showLatest(); },
    onOrdersStale: () => void orders.reload(),
  });

  const placeQuestion = (question: string) => {
    if (!runtime || chatId === null) return;
    runtime.drafts.set(chatId, addQuestion(runtime.drafts.get(chatId), question));
    // A box that kept the focus after the keyboard was closed does not open it again by focusing.
    if (input.current?.isFocused()) input.current.blur();
    input.current?.focus();
  };

  // The messages the list shows now, to offer **Ver mensaje** for the one of the action.
  const visible = useRef<ReadonlySet<string> | null>(null);
  const highlighted = useRef<string | null>(null);
  const [offScreen, setOffScreen] = useState(false);
  const checkOnScreen = useRef(() => setOffScreen(visible.current !== null && highlighted.current !== null && !visible.current.has(highlighted.current)));
  const [onViewableItemsChanged] = useState(() => ({ viewableItems }: { viewableItems: readonly ViewToken[] }) => {
    visible.current = new Set(viewableItems.map((token) => String(token.key)));
    checkOnScreen.current();
  });
  useEffect(() => { highlighted.current = shownMessage; checkOnScreen.current(); }, [shownMessage]);

  // The pending whose message turned out not to be on this phone.
  const [missingFor, setMissingFor] = useState<string | null>(null);
  const showMessage = async () => {
    if (!runtime || !companyId || chatId === null || !current) return;
    const index = messages.findIndex((message) => message.id === shownMessage);
    if (index >= 0) {
      anchor.pin(messages[index]!.id);
      list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.3 });
      return;
    }
    // Older than what is loaded: load down to it, as a notice does.
    const located = await locateNoticeMessage(runtime.store, companyId as CompanyId, chatId, current.messageId, {});
    if (!located.success) {
      if (located.error.code === "MESSAGE_NOT_FOUND") setMissingFor(current.id);
      return;
    }
    setMessages(located.data.messages);
    setHasMore(true);
    setScrollTarget(located.data.target.id);
  };

  // The note about another phone goes as soon as the message reaches this one.
  const missingMessage = current !== null && missingFor === current.id ? current.messageId : null;
  useEffect(() => {
    if (!runtime || !companyId || missingMessage === null) return;
    let cancelled = false;
    void runtime.store.findByCoreMessageId(companyId as CompanyId, missingMessage).then((found) => {
      if (!cancelled && found.success && found.data?.chatId === chatId) setMissingFor(null);
    });
    return () => { cancelled = true; };
  }, [runtime, companyId, chatId, missingMessage, messagesVersion, messages]);

  const pendingsChanged = () => {
    void orders.reload();
    setNoticeArrivals((value) => value + 1);
    return pendings.reload();
  };
  const [writing, setWriting] = useState(false);
  const [actionOverKeyboard, setActionOverKeyboard] = useState(false);
  // Where the app cannot send, the question is copied, and the note names the pending it was copied for.
  const [copiedFor, setCopiedFor] = useState<string | null>(null);
  const askBuyer = (question: string) => {
    if (runtime?.supportsSending()) return placeQuestion(question);
    const pendingId = current?.id ?? null;
    void Clipboard.setStringAsync(question).then((copied) => {
      if (!copied) return;
      setCopiedFor(pendingId);
      AccessibilityInfo.announceForAccessibility(t("whatsappQuestionCopied"));
    }).catch(() => undefined);
  };

  // Loaded messages still being sent or failed can be older than the newest page; a change may settle them.
  const loaded = useRef<readonly StoredMessage[]>([]);
  useEffect(() => { loaded.current = messages; }, [messages]);

  // A change in any chat merges the newest page in place, so older pages the user loaded stay on screen.
  const handledVersion = useRef(messagesVersion);
  useEffect(() => {
    if (handledVersion.current === messagesVersion) return;
    handledVersion.current = messagesVersion;
    if (!runtime || !companyId || chatId === null) return;
    let cancelled = false;
    void runtime.store.listMessages(companyId as CompanyId, chatId, { before: null, limit: pageSize }).then(async (result) => {
      if (cancelled || !result.success) return;
      const newest = new Set(result.data.map((message) => message.id));
      const unsent = loaded.current.findLast((message) => message.send.kind !== "sent" && !newest.has(message.id));
      // Read from the oldest of them, but never further back than the pages already loaded.
      const range = unsent === undefined ? null
        : await runtime.store.listFrom(companyId as CompanyId, chatId, sortCursorOf(unsent), loaded.current.length + pageSize);
      if (cancelled) return;
      setMessages((previous) => mergeLatest(previous, range?.success ? range.data : result.data));
    });
    return () => { cancelled = true; };
  }, [runtime, companyId, chatId, messagesVersion]);

  const loadOlder = async (before: StoredMessage | undefined) => {
    if (!runtime || !companyId || chatId === null) return;
    const result = await runtime.store.listMessages(companyId as CompanyId, chatId, { before: before === undefined ? null : sortCursorOf(before), limit: pageSize });
    if (!result.success) { setStatus("error"); return; }
    setMessages((previous) => [...previous, ...result.data]);
    setHasMore(result.data.length === pageSize);
  };

  const retrySearch = () => { setStatus("searching"); setReloads((value) => value + 1); };

  const label = headerLabel(contactLabelOf({
    customerName: contact?.customerName ?? null, contact: contact?.contact ?? { phone: null, username: null },
    identifier: abbreviateLid(String(rawChatId ?? "")),
  }));
  const supported = runtime?.supportsSending() ?? false;
  const officialNumber = connection.status === "ready" && connection.connection.status === "connected" && connection.connection.phoneNumber === chatNumber;
  const availability = sendingAvailability(connectionStatus, accountId, supported, officialNumber);
  const blockedReason = availability.blocked && availability.band !== null ? t(bandTexts[availability.band]) : undefined;

  // Kept when the strip goes, as when its order was cancelled meanwhile.
  const stripNotices = <LinkNotices notice={link.notices.get("strip")} reviewNote={link.reviewNotes.get("strip")} />;

  const unresolved = pendings.status === "known" ? pendings.pendings.length : 0;
  // The link waits until it is known that nothing is to be resolved.
  const linkAllowed = pendings.status === "unsupported" || (pendings.status === "known" && unresolved === 0);
  const screen = (content: ReactNode) => (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.root} edges={["top", "left", "right", "bottom"]}>
        <KeyboardAvoidingView style={styles.root} behavior="padding">
          <ChatHeader title={label.title} subtitle={label.subtitle} onBack={() => router.canGoBack() ? router.back() : router.replace("/whatsapp/chats")} />
          {orders.orderInProgress !== null ? (
            <OrderStrip order={orders.orderInProgress} unresolved={unresolved} onPress={() => openOrder(orders.orderInProgress!.id)}>
              {pendings.status === "failed" ? <UnreadPendingsRow onRetry={() => void pendings.reload()} /> : null}
              {supported && linkAllowed ? <SendLinkRow number={orders.orderInProgress.number} phase={link.phase} blockedReason={blockedReason}
                onPress={() => void link.send(orders.orderInProgress!.id)} /> : null}
              {stripNotices}
            </OrderStrip>
          ) : stripNotices}
          {content}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </ThemedView>
  );

  if (!chat.success) return screen(<ScreenState status="empty" title={t("whatsappChatNotFound")} />);
  if (status === "loading") return screen(<ScreenState status="loading" title={label.title} />);
  if (status === "searching" && messages.length === 0) return screen(<ScreenState status="loading" title={t("whatsappNoticeSearching")} />);
  if (status === "chat_missing") return screen(<ScreenState status="empty" title={t("whatsappNoticeChatGone")} />);
  if (status === "notice_error" && messages.length === 0) return screen(<ScreenState status="error" title={t("whatsappNoticeLoadError")} onRetry={retrySearch} />);
  if (status === "error") return screen(<ScreenState status="error" title={t("whatsappLoadError")} onRetry={() => { setStatus("loading"); setReloads((value) => value + 1); }} />);
  if (messages.length === 0) return screen(<ScreenState status="empty" title={t("whatsappChatNotFound")} />);

  const now = new Date();
  const words = { today: t("whatsappToday"), yesterday: t("whatsappYesterday") };
  const oldest = messages[messages.length - 1];
  // Undated messages form one group at the end of the conversation.
  const dayOf = (message: StoredMessage | undefined) => message === undefined ? null : message.sentAt === null ? "unknown" : dayKey(message.sentAt);

  return screen(<>
        {noticeGone ? <ThemedText themeColor="textSecondary" accessibilityRole="alert" style={styles.gone}>{t("whatsappNoticeMessageGone")}</ThemedText> : null}
        <FlatList
          ref={list}
          // Newest first and inverted: the chat opens on its last message and older ones are above it.
          inverted
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 10 }}
          contentContainerStyle={styles.content}
          data={messages}
          extraData={listState}
          onViewableItemsChanged={onViewableItemsChanged}
          // The action shrinks before the messages disappear. On a short screen they give up their minimum while the seller writes, for the text box, or the action is over a keyboard.
          style={[styles.list, (writing || actionOverKeyboard) && styles.listYields]}
          // With the keyboard open, a tap on Reintentar or Usar pregunta acts at once.
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.id}
          // The notice's message can be far from the newest: render down to it so it can be scrolled to.
          initialNumToRender={Math.max(10, Math.min(messages.findIndex((message) => message.id === scrollTarget) + 3, 100))}
          CellRendererComponent={Cell}
          scrollEventThrottle={16}
          onLayout={(event) => anchor.viewportLayout(event.nativeEvent.layout.height)}
          onScroll={(event) => anchor.scrolled(event.nativeEvent.contentOffset.y)}
          onScrollBeginDrag={() => anchor.dragStarted()}
          onMomentumScrollBegin={() => anchor.dragStarted()}
          onScrollEndDrag={() => anchor.scrollEnded()}
          onMomentumScrollEnd={() => anchor.scrollEnded()}
          onContentSizeChange={() => {
            const index = scrollTarget === null ? -1 : messages.findIndex((message) => message.id === scrollTarget);
            if (index >= 0) {
              // The notice's message is placed once and then stays where it is until the seller drags.
              setScrollTarget(null);
              anchor.pin(messages[index]!.id);
              list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.3 });
              return;
            }
            // Height added by a mark or a box: one frame later the layout has caught up and the anchor can be put back.
            anchor.contentChanged();
            requestAnimationFrame(() => {
              const target = anchor.settle();
              if (target !== null) list.current?.scrollToOffset({ offset: target, animated: false });
            });
          }}
          onScrollToIndexFailed={(info) => {
            list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
            setTimeout(() => list.current?.scrollToIndex({ index: info.index, animated: false, viewPosition: 0.3 }), 100);
          }}
          // In an inverted list the footer is at the top of the screen.
          ListFooterComponent={status === "searching" ? (
            <View style={styles.searching} accessible accessibilityRole="progressbar" accessibilityLabel={t("whatsappNoticeSearching")} accessibilityState={{ busy: true }}>
              <ActivityIndicator color={theme.primary} />
              <ThemedText type="small" themeColor="textSecondary">{t("whatsappNoticeSearching")}</ThemedText>
            </View>
          ) : status === "notice_error" ? (
            <View style={styles.searching}>
              <ThemedText type="small" themeColor="textSecondary" accessibilityRole="alert">{t("whatsappNoticeLoadError")}</ThemedText>
              <Button variant="ghost" onPress={retrySearch}>{t("retry")}</Button>
            </View>
          ) : hasMore ? <Button variant="ghost" onPress={() => void loadOlder(oldest)}>{t("whatsappLoadMore")}</Button> : null}
          renderItem={({ item, index }) => {
            const isNotice = marked.has(item.id);
            const toResolve = item.id === shownMessage;
            const text = item.content.type === "text" ? item.content.text : item.content.caption;
            const incoming = item.direction === "incoming";
            const time = item.sentAt === null ? t("whatsappUnknownDate") : timeLabel(item.sentAt, i18n.language);
            // The side of the bubble says who wrote it; a screen reader needs it in words.
            // A message being sent is not «Enviado» yet, and a failed one says why under it.
            const spokenTime = item.send.kind === "sending" ? t("whatsappSending")
              : item.send.kind === "failed" ? time
              : `${incoming ? t("whatsappIncoming") : t("whatsappOutgoing")}, ${time}`;
            const older = messages[index + 1];
            // Yoyos' replies after the older message are part of what comes before this one.
            const olderReply = older === undefined ? undefined : placedReplies.get(older.id)?.at(-1);
            const newDay = dayOf(item) !== (olderReply === undefined ? dayOf(older) : dayKey(olderReply.at));
            const ownReplies = placedReplies.get(item.id) ?? [];
            return (
              <View>
                {newDay ? (item.sentAt === null
                  ? <DaySeparator text={t("whatsappUnknownDate")} spoken={t("whatsappUnknownDate")} />
                  : <DaySeparator text={daySeparatorLabel(item.sentAt, now, i18n.language, words)} spoken={daySeparatorSpokenLabel(item.sentAt, now, i18n.language, words)} />) : null}
                <MessageBubble incoming={incoming} text={text} time={time} spokenTime={spokenTime}
                  testID={isNotice ? "notice-message" : undefined}
                  notice={toResolve ? { label: t("pending.highlight"), spoken: t("pending.highlight") }
                    : isNotice ? { label: t("whatsappNoticeLabel"), spoken: t("whatsappNoticeScreenReader") } : null}
                  turn={!newDay && older !== undefined && (olderReply === undefined ? older.direction : "outgoing") !== item.direction}
                  send={incoming ? null : item.send}
                  media={item.content.type === "image" && runtime && companyId ? <MessageImage runtime={runtime} companyId={companyId} messageId={item.id} /> : undefined} />
                <View collapsable={false} onLayout={(event) => anchor.underLayout(item.id, event.nativeEvent.layout.height)}>
                  {item.send.kind === "failed" ? <SendFailureNotice failure={item.send.failure} text={text ?? ""} blockedReason={blockedReason}
                    onRetry={() => void link.retry(item.id)} /> : null}
                  {link.notices.has(item.id) || link.reviewNotes.has(item.id)
                    ? <LinkNotices notice={link.notices.get(item.id)} reviewNote={link.reviewNotes.get(item.id)} /> : null}
                  {incoming && orders.marks.get(item.id) !== undefined ? <OrderMark mark={orders.marks.get(item.id)!} onPress={() => openOrder(orders.marks.get(item.id)!.orderId)} /> : null}
                  {(resolutionsByMessage.get(item.id) ?? []).map((resolution) => <View key={resolution.id}>
                    {resolution.added?.createdOrder && orders.marks.get(item.id) === undefined
                      ? <OrderMark mark={{ kind: "created", orderId: resolution.added.createdOrder.id, number: resolution.added.createdOrder.number }} onPress={() => openOrder(resolution.added!.createdOrder!.id)} /> : null}
                    {runtime ? <ResolutionLine resolution={resolution} send={runtime.resolvePending} onChanged={pendingsChanged} /> : null}
                  </View>)}
                  {(unresolvedMessages.has(item.id) ? [] : questions.get(item.id) ?? []).map((point) => <QuestionBox key={point.id} point={point} onUse={supported ? placeQuestion : undefined} />)}
                  {ownReplies.map((reply, position) => {
                    const before = position === 0 ? item.sentAt : ownReplies[position - 1]!.at;
                    return <View key={reply.id}>
                      {before === null || dayKey(before) !== dayKey(reply.at)
                        ? <DaySeparator text={daySeparatorLabel(reply.at, now, i18n.language, words)} spoken={daySeparatorSpokenLabel(reply.at, now, i18n.language, words)} /> : null}
                      <ReplyBubble reply={reply} time={timeLabel(reply.at, i18n.language)} />
                    </View>;
                  })}
                </View>
              </View>
            );
          }}
        />
        {current !== null && copiedFor === current.id ? <ThemedText type="small" accessibilityLiveRegion="polite" style={styles.gone}>{t("whatsappQuestionCopied")}</ThemedText> : null}
        {current !== null && missingFor === current.id ? <ThemedText type="small" accessibilityRole="alert" style={styles.gone}>{t("orderReview.points.otherPhone")}</ThemedText> : null}
        {runtime && companyId && chatId !== null ? <PendingAction runtime={runtime} companyId={companyId as CompanyId} current={pendings.current} unread={pendings.status !== "known"}
          writing={writing} onOverKeyboard={setActionOverKeyboard} buyer={contact?.customerName?.trim().split(/\s+/)[0] ?? null} onResolved={pendings.markResolved} onChanged={pendingsChanged} onQuestion={askBuyer}
          onShowMessage={current && (shownMessage === null || offScreen) ? () => void showMessage() : undefined} /> : null}
        {availability.band !== null ? <ConnectionBand band={availability.band} onReconnect={() => void runtime?.reception.connect()} onLink={() => router.push("/whatsapp")} /> : null}
        {supported && runtime && chatId !== null ? <MessageComposer inputRef={input} drafts={runtime.drafts} chatId={chatId} onSend={() => void send()} saving={saving}
          blockedReason={blockedReason} saveFailed={saveFailed} onWritingChange={setWriting} oneLine={actionOverKeyboard} /> : null}
        {link.review ? <OrderReviewModal origin="link" order={link.review.order} review={link.review.review} format={link.review.format}
          onClose={link.review.close} onConfirmed={link.review.confirmed} onReload={link.review.reload} onUndo={link.review.undo} /> : null}
  </>);
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { flex: 1, minHeight: tokens.sizing.touchTargetMinSize },
  listYields: { minHeight: 0 },
  content: { paddingVertical: 12 },
  searching: { alignItems: "center", gap: 8, padding: 16 },
  gone: { paddingHorizontal: 16, paddingVertical: 8 },
});
