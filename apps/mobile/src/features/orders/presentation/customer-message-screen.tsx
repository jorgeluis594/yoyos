import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import { useTranslation } from "react-i18next";
import type { Result } from "@shared/result";
import type { CustomerMessageResponse } from "@shared/contracts/seller-notices";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useToast } from "@mobile/components/ui/toast";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import type { TransportError } from "@mobile/shared/application/transport-error";
import tokens from "../../../../../../docs/design-tokens.json";

type Props = Readonly<{
  load: () => Promise<Result<CustomerMessageResponse, TransportError>>;
  onBack: () => void;
  onOpenOrder: (orderId: string) => void;
}>;
type View = Readonly<{ status: "loading" | "failed" | "gone" }> | Readonly<{ status: "ready"; message: CustomerMessageResponse }>;

/** «Mensaje de un cliente»: whom to look for in WhatsApp Business. It is not a chat: it never shows what was written. */
export function CustomerMessageScreen({ load, onBack, onOpenOrder }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void load().then((found) => {
      if (!current) return;
      if (found.success) setView({ status: "ready", message: found.data });
      else setView({ status: found.error.code === "NOT_FOUND" ? "gone" : "failed" });
    });
    return () => { current = false; };
  }, [load, attempt]);
  const retry = useCallback(() => { setView({ status: "loading" }); setAttempt((value) => value + 1); }, []);

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page}>
    <ScrollView contentContainerStyle={styles.content}>
      <Button variant="ghost" onPress={onBack}>{t("customerMessage.back")}</Button>
      <ThemedText type="subtitle" accessibilityRole="header">{t("customerMessage.title")}</ThemedText>
      {view.status === "loading" ? <ScreenState status="loading" title={t("customerMessage.loading")} /> : null}
      {view.status === "failed" ? <ScreenState status="error" title={t("customerMessage.failed")} onRetry={retry} /> : null}
      {view.status === "gone" ? <ScreenState status="empty" title={t("customerMessage.gone")} /> : null}
      {view.status === "ready" ? <Message message={view.message} onOpenOrder={onOpenOrder} /> : null}
    </ScrollView>
  </SafeAreaView></ThemedView>;
}

/** The calendar day in the phone's time zone, as a day count. */
const calendarDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

function Message({ message, onOpenOrder }: Readonly<{ message: CustomerMessageResponse; onOpenOrder: (orderId: string) => void }>) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { buyer, latestOrder } = message;
  const locale = i18n.language === "pt-BR" ? "pt-BR" : "es-PE";
  const sentAt = new Date(message.sentAt);
  const daysAgo = calendarDay(new Date()) - calendarDay(sentAt);
  const day = daysAgo <= 0 ? t("customerMessage.today") : daysAgo === 1 ? t("customerMessage.yesterday")
    : new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(sentAt);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(sentAt);
  const phone = buyer.phone ? formatPhone(buyer.phone) : null;
  const who = [buyer.name, phone ?? (buyer.username ? `@${buyer.username}` : null)].filter(Boolean).join(" · ");
  const copy = async (value: string) => {
    try {
      if (await Clipboard.setStringAsync(value)) toast({ message: t("customerMessage.copied"), tone: "success" });
    } catch { /* The number stays on screen, to be typed. */ }
  };

  return <>
    {who ? <ThemedText type="smallBold" selectable>{who}</ThemedText> : null}
    <ThemedText themeColor="textSecondary">{`${day}, ${time} · ${t(`customerMessage.content.${message.content}`)}`}</ThemedText>
    <ThemedText>{t("customerMessage.answer")}</ThemedText>
    {latestOrder ? <Button onPress={() => onOpenOrder(latestOrder.id)}>{t("customerMessage.order", { number: latestOrder.number })}</Button> : null}
    {buyer.phone ? <Button variant="outline" onPress={() => void copy(buyer.phone!)}>{t("customerMessage.copy")}</Button> : null}
  </>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: tokens.spacing["6"], gap: tokens.spacing["4"], maxWidth: 560, width: "100%", alignSelf: "center" },
});
