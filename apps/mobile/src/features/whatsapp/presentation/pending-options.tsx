/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { ThemedText } from "@mobile/components/themed-text";
import { DiscountPrice, productInitials, promotedProduct, variantPrice, type PickerProduct } from "@mobile/features/orders/chat-action-composition";
import type { WhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { CompanyId, CoreMessageId, NativeMessageId } from "@mobile/features/whatsapp/domain/ids";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** The price a card shows: the lowest one now, struck through when a promotion lowers it. */
const cardPrice = (product: PickerProduct) => promotedProduct(product)
  ?? product.variants.map((variant) => variantPrice(product, variant)).sort((a, b) => a.reduced.amount - b.reduced.amount)[0];

/** The products of a doubtful request. Two fit side by side; with more they slide and the cut card says there are more. */
export function PendingOptions({ products, disabled, format, onSelect }: Readonly<{
  products: readonly PickerProduct[]; disabled: boolean; format: (value: Money) => string; onSelect: (product: PickerProduct) => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const sliding = products.length > 2;
  // Three cards and, past the third gap, a slice of the fourth up to the edge of the screen.
  const cardWidth = sliding ? Math.floor((width - tokens.spacing["4"] - tokens.spacing["2"] * 3 - tokens.spacing["3"]) / 3) : undefined;
  const cards = products.map((product) => {
    const price = cardPrice(product);
    const stock = product.variants.reduce((total, variant) => total + variant.stock, 0);
    return <Pressable key={product.id} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }}
      accessibilityLabel={price ? t("pending.optionSpoken", { name: product.name, price: format(price.reduced),
        stock: stock > 0 ? t("productSearch.inStock", { count: stock }) : t("productSearch.outOfStock") }) : product.name} onPress={() => onSelect(product)}
      style={({ pressed }) => [styles.card, cardWidth === undefined ? styles.half : { width: cardWidth },
        { borderColor: theme.border, backgroundColor: pressed ? theme.backgroundSelected : theme.background, opacity: disabled ? 0.5 : 1 }]}>
      <View style={[styles.photo, sliding ? styles.narrowPhoto : null, { backgroundColor: theme.secondary }]}>
        {product.photoUrl ? <Image source={{ uri: product.photoUrl }} style={styles.fill} contentFit="cover" accessibilityIgnoresInvertColors />
          : <ThemedText type="subtitle" themeColor="textSecondary">{productInitials(product.name)}</ThemedText>}
      </View>
      <View style={styles.text}>
        <ThemedText type="small">{product.name}</ThemedText>
        {price ? <DiscountPrice before={price.regular} after={price.reduced} format={format} plainColor="textSecondary" /> : null}
      </View>
    </Pressable>;
  });
  return sliding
    ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={[styles.row, styles.bled]}>{cards}</ScrollView>
    : <View style={styles.row}>{cards}</View>;
}

type Request = Readonly<{ message: StoredMessage; uri: string | null }>;

/** «Lucía pidió», with the buyer's text or photo, read from this phone. The buyer's words never come from core. */
export function BuyerRequest({ runtime, companyId, messageId, buyer, onDownloaded }: Readonly<{
  runtime: WhatsAppRuntime; companyId: CompanyId; messageId: CoreMessageId; buyer: string | null;
  /** The photo was downloaded: whoever outlives the chat's bubbles deletes it. */
  onDownloaded: (id: NativeMessageId) => void }>) {
  const keep = useRef(onDownloaded);
  useEffect(() => { keep.current = onDownloaded; });
  const { t } = useTranslation();
  const theme = useTheme();
  const [request, setRequest] = useState<Request | null>(null);
  useEffect(() => {
    let mounted = true;
    void (async () => {
      const found = await runtime.store.findByCoreMessageId(companyId, messageId);
      if (!mounted || !found.success || found.data === null) return;
      const message = found.data;
      setRequest({ message, uri: null });
      if (message.content.type !== "image") return;
      const image = await runtime.viewImage(companyId, message.id);
      if (!image.success) return;
      keep.current(message.id);
      if (mounted) setRequest({ message, uri: image.data.uri });
    })();
    return () => { mounted = false; };
  }, [runtime, companyId, messageId]);

  if (request === null) return null;
  const { content } = request.message;
  const text = content.type === "text" ? content.text : content.caption;
  return <View style={[styles.request, { backgroundColor: theme.background }]}>
    {request.uri ? <Image source={{ uri: request.uri }} style={styles.thumbnail} contentFit="cover" accessibilityLabel={t("pending.photo")} /> : null}
    <View style={styles.flex}>
      <ThemedText type="smallBold">{buyer ? t("pending.asked", { name: buyer }) : t("pending.askedUnnamed")}</ThemedText>
      {text ? <ThemedText type="small" numberOfLines={3}>{text}</ThemedText> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: tokens.spacing["2"] },
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.control, overflow: "hidden" },
  half: { flex: 1, minWidth: 0 },
  photo: { width: "100%", aspectRatio: 1.4, alignItems: "center", justifyContent: "center" },
  narrowPhoto: { aspectRatio: 1.07 },
  // The row reaches both edges of the action, so the cut card shows there are more.
  bleed: { marginHorizontal: -tokens.spacing["4"] },
  bled: { paddingHorizontal: tokens.spacing["4"] },
  fill: { width: "100%", height: "100%" },
  text: { padding: tokens.spacing["2"] },
  request: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"], paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"] },
  thumbnail: { width: 72, height: 72, borderRadius: tokens.radius.control },
  flex: { flex: 1 },
});
