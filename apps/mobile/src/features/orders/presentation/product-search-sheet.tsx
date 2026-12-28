import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Modal } from "@mobile/components/ui/modal";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { catalogResultLimit } from "@shared/catalog-search";
import type { Money } from "@shared/money";
import type { AppError, Result } from "@shared/result";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Input } from "@mobile/components/ui/input";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { attributeNames, attributeValues, initialValues, variantPrice, type ChosenValues, type PickerPlace, type PickerProduct, type PickerVariant } from "@mobile/features/orders/domain/variant-choice";
import { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
import { ProductResults } from "@mobile/features/orders/presentation/product-results";
import { ProductTile } from "@mobile/features/orders/presentation/product-tile";
import { VariantChoice } from "@mobile/features/orders/presentation/variant-choice";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** A pause in typing before each search. */
export const searchDelayMs = 300;
/** The longest search core takes. */
const searchMaxLength = 100;

type Props = Readonly<{
  place: PickerPlace;
  search: (text: string, place: PickerPlace) => Promise<Result<readonly PickerProduct[], AppError>>;
  format: (value: Money) => string;
  /** What the buyer asked for, above the search field. */
  request?: ReactNode;
  /** What the buyer said, to arrive marked. */
  said?: ChosenValues;
  initialQuantity?: number;
  unavailable?: ReadonlySet<string>;
  blocked: boolean;
  saving: boolean;
  /** How the last press ended. */
  status?: ReactNode;
  onAdd: (product: PickerProduct, variant: PickerVariant, quantity: number) => void;
  onClose: () => void;
  /** Takes the chosen product somewhere else, as the action of a chat does: the sheet then makes no choice of values itself. */
  onPick?: (product: PickerProduct) => void;
}>;

type Found = Readonly<{ kind: "loading" }> | Readonly<{ kind: "failed" }> | Readonly<{ kind: "ready"; text: string; products: readonly PickerProduct[] }>;

const noneUnavailable: ReadonlySet<string> = new Set();

/** «Buscar producto»: the search of the offered catalog and the choice of one product's values and quantity. */
export function ProductSearchSheet({ place, search, format, request, said, initialQuantity = 1, unavailable = noneUnavailable, blocked, saving, status, onAdd, onClose, onPick }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found>({ kind: "loading" });
  const [selected, setSelected] = useState<PickerProduct | null>(null);
  const [choice, setChoice] = useState<Readonly<{ values: ChosenValues; quantity: string }>>({ values: {}, quantity: String(initialQuantity) });
  // Only the answer of the last search is shown.
  const asked = useRef(0);
  const placeKey = "orderId" in place ? place.orderId : "";
  const run = useCallback(async (query: string) => {
    const request = ++asked.current;
    setFound({ kind: "loading" });
    const result = await search(query, placeKey ? { orderId: placeKey } : { newChatOrder: true });
    if (request !== asked.current) return;
    setFound(result.success ? { kind: "ready", text: query, products: result.data } : { kind: "failed" });
  }, [search, placeKey]);
  useEffect(() => {
    const query = text.trim();
    const timer = setTimeout(() => void run(query), query ? searchDelayMs : 0);
    return () => clearTimeout(timer);
  }, [text, run]);
  const select = (product: PickerProduct) => { if (onPick) return onPick(product); setSelected(product); setChoice({ values: initialValues(product, said), quantity: String(initialQuantity) }); };

  const describe = (product: PickerProduct) => {
    const names = attributeNames(product);
    if (names.length === 0) return undefined;
    return names.map(name => {
      const count = attributeValues(product, name).length;
      const kind = name.toLocaleLowerCase();
      return kind === "color" || kind === "cor" ? t("productSearch.colors", { count }) : kind === "talla" || kind === "tamanho" ? t("productSearch.sizes", { count }) : `${name}: ${count}`;
    }).join(" · ");
  };
  const priceOf = (product: PickerProduct) => {
    const prices = product.variants.map(variant => variantPrice(product, variant)).sort((a, b) => a.reduced.amount - b.reduced.amount);
    const [lowest] = prices;
    if (!lowest) return undefined;
    const differs = prices.some(price => price.reduced.amount !== lowest.reduced.amount);
    return <View style={styles.price}>
      {differs ? <ThemedText type="small" themeColor="textSecondary">{t("productSearch.from")}</ThemedText> : null}
      <DiscountPrice before={lowest.regular} after={lowest.reduced} format={format} />
    </View>;
  };

  return <Modal visible transparent animationType="slide" onRequestClose={() => { if (!saving) onClose(); }}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Pressable style={styles.scrim} accessible={false} importantForAccessibility="no" accessibilityElementsHidden onPress={() => { if (!saving) onClose(); }} />
      <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <View style={[styles.grab, { backgroundColor: theme.input }]} />
        <View style={styles.header}>
          <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t("productSearch.title")}</ThemedText>
          <Button variant="ghost" disabled={saving} onPress={onClose}>{t("detailClose")}</Button>
        </View>
        {request}
        {selected ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
          <Button variant="ghost" disabled={blocked} onPress={() => setSelected(null)}>{t("backToProducts")}</Button>
          <VariantChoice product={selected} values={choice.values} quantity={choice.quantity} onChange={setChoice} unavailable={unavailable} blocked={blocked} saving={saving} format={format}
            onAdd={(variant, quantity) => onAdd(selected, variant, quantity)}>{status}</VariantChoice>
        </ScrollView> : <>
          <View style={styles.search}>
            <Input value={text} onChangeText={setText} maxLength={searchMaxLength} accessibilityLabel={t("searchProductsByName")} placeholder={t("searchProductsByName")} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
            {found.kind === "loading" ? <ScreenState status="loading" title={t("productSearch.searching")} />
              : found.kind === "failed" ? <ScreenState status="error" title={t("productSearch.failed")} onRetry={() => void run(text.trim())} />
              : found.products.length === 0 ? <ScreenState status={found.text ? "no-results" : "empty"} title={found.text ? t("productSearch.notFound", { text: found.text }) : t("productSearch.empty")}
                description={found.text ? t("productSearch.hiddenNote") : undefined} />
              : <>
                <ProductResults products={found.products} onSelect={select} row={product => ({ description: describe(product), leading: <ProductTile name={product.name} url={product.photoUrl} />, trailing: priceOf(product) })} />
                {found.products.length >= catalogResultLimit ? <ThemedText type="small" themeColor="textSecondary" style={styles.more}>{t("productSearch.more", { count: catalogResultLimit })}</ThemedText> : null}
              </>}
          </ScrollView>
        </>}
      </SafeAreaView>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { height: "85%", borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay, borderTopWidth: tokens.sizing.borderWidth },
  grab: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginTop: 8 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  search: { paddingHorizontal: 16, paddingVertical: 8 },
  list: { paddingHorizontal: 8, paddingBottom: 16, gap: 8 },
  price: { alignItems: "flex-end" },
  more: { paddingHorizontal: 16 },
});
