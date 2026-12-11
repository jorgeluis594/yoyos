import { ScrollView, StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { SafeAreaView } from "react-native-safe-area-context";
import { ThemedView } from "@mobile/components/themed-view";
import { ProductTopBar } from "./product-top-bar";
import { ProductPhotosStrip } from "./product-photos-strip";
import { formEdges } from "./form-edges";
import { useProductEditor } from "./product-editor-state";
import tokens from "../../../../../../docs/design-tokens.json";

/**
 * «Fotos de Rojo»: a view of one value's photos inside «Opciones», over the option editor's working copy. It has no Listo and no Cancelar:
 * going back applies and discards nothing, and the uploads keep running.
 */
export default function ValuePhotosScreen() {
  const { valueId, name } = useLocalSearchParams<{ valueId: string; name?: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const editor = useProductEditor();
  const shown = name?.trim() || t("thisValue");
  return <ThemedView style={styles.page}><SafeAreaView edges={formEdges} style={styles.safe}>
    <ProductTopBar title={t("valuePhotosTitle", { name: shown })} back onClose={() => router.back()} />
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <ProductPhotosStrip photos={editor.photos.value(valueId)} valueName={shown} />
    </ScrollView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 }, safe: { flex: 1 }, scroll: { flex: 1 },
  content: { padding: tokens.spacing["4"], gap: tokens.spacing["3"] },
});
