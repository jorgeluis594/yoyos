import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import type { OrderReviewResponse } from "@shared/contracts/order-review";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { QuestionBox } from "@mobile/components/ui/question-box";
import { useFindChatOfMessage } from "@mobile/features/orders/presentation/chat-of-message";
import { useAccess } from "@mobile/features/users/ui-composition";
import { attributeText, pointDoubtText } from "@mobile/features/orders/presentation/order-review-model";
import { useTheme } from "@mobile/hooks/use-theme";

type Point = OrderReviewResponse["points"][number];

/** «Falta la variante: Polo básico ×2 — falta la talla. Pregúntale al cliente o agrégalo desde la web.» */
export function usePointText(money: (amount: number) => string) {
  const { t } = useTranslation();
  return (point: Point, todo = t("orderReview.points.todo")) => {
    const head = point.product ? t(`orderReview.points.named.${point.kind}`, { product: point.product, quantity: point.quantity }) : t(`orderReview.points.unnamed.${point.kind}`, { quantity: point.quantity });
    const missing = point.product && point.missing.length ? ` — ${t("orderReview.points.missing", { missing: point.missing.map((name) => attributeText(name, t)).join(` ${t("orderReview.points.or")} `) })}` : "";
    return { text: `${head}${missing}. ${todo}`, doubt: point.doubt ? pointDoubtText(point.doubt, { t, money: (amount) => money(amount) }) : null };
  };
}

/** Where the points are read: the order detail, or the review, which may ask before it is left. */
export type PointPlace = Readonly<{ kind: "detail" }> | Readonly<{ kind: "review"; disabled: boolean; leave: (open: () => void) => void }>;

/**
 * The «Por resolver» points of an order, each with the suggested question and **Copiar pregunta**. They are informative: they never block a review.
 * A point that says which message it comes from also leads to it, on the phone that has that chat.
 */
export function ReviewPoints({ points, money, place }: Readonly<{ points: readonly Point[]; money: (amount: number) => string; place: PointPlace }>) {
  const { t } = useTranslation();
  if (points.length === 0) return null;
  return <View style={styles.list}>
    <ThemedText type="subtitle" accessibilityRole="header">{t("orderReview.sectionPoints")}</ThemedText>
    {points.map((point) => point.messageId
      ? <ChatPoint key={`${point.pendingId}:${point.since}`} point={point} messageId={point.messageId} money={money} place={place} />
      : <PointCard key={`${point.pendingId}:${point.since}`} point={point} money={money} />)}
  </View>;
}

function ChatPoint({ point, messageId, money, place }: Readonly<{ point: Point; messageId: string; money: (amount: number) => string; place: PointPlace }>) {
  const { t } = useTranslation();
  const router = useRouter();
  const findChatOfMessage = useFindChatOfMessage();
  const { state } = useAccess();
  const companyId = state.status === "ready" ? state.company.id : null;
  /** `undefined` while the phone looks for the message. */
  const [chatId, setChatId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!companyId) return;
    let current = true;
    void findChatOfMessage(companyId, messageId).then((found) => { if (current) setChatId(found); });
    return () => { current = false; };
  }, [companyId, messageId, findChatOfMessage]);
  const open = (chat: string) => () => router.navigate({ pathname: "/whatsapp/chats/[chatId]", params: { chatId: chat, noticeMessageId: messageId } });
  const todo = chatId === null ? t("orderReview.points.otherPhone") : t(place.kind === "detail" ? "orderReview.points.inChatDetail" : "orderReview.points.inChat");
  return <PointCard point={point} money={money} todo={todo}>
    {chatId ? <Button variant="ghost" disabled={place.kind === "review" && place.disabled}
      onPress={() => place.kind === "review" ? place.leave(open(chatId)) : open(chatId)()}>{t("orderReview.points.goToChat")}</Button> : null}
  </PointCard>;
}

function PointCard({ point, money, todo, children }: Readonly<{ point: Point; money: (amount: number) => string; todo?: string; children?: ReactNode }>) {
  const theme = useTheme();
  const describe = usePointText(money);
  const { text, doubt } = describe(point, todo);
  return <View style={[styles.point, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <View accessible accessibilityLabel={[text, doubt].filter(Boolean).join(". ")} style={styles.text}>
      <ThemedText>{text}</ThemedText>
      {doubt ? <ThemedText type="small" style={{ color: theme.warning }}>{doubt}</ThemedText> : null}
    </View>
    {children}
    <QuestionBox point={{ id: point.pendingId, text: point.question, about: point.product ?? "", askedByYoyos: point.askedByYoyos }} />
  </View>;
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  point: { gap: 8, paddingVertical: 12, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  text: { gap: 4, paddingHorizontal: 12 },
});
