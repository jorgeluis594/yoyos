import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View, type LayoutRectangle } from "react-native";
import { CameraView, type BarcodeScanningResult, type BarcodeSettings } from "expo-camera";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { codeOf, emptyFrame, frameStep, insideFrame, type Box, type FrameEvent } from "@mobile/features/in-store-sales/domain/frame-reads";
import type { ScannedCode } from "@mobile/features/in-store-sales/application/look-up-scanned-code";
import tokens from "../../../../../../docs/design-tokens.json";

const barcodes: BarcodeSettings = { barcodeTypes: ["qr", "ean13", "ean8", "upc_a", "upc_e", "code128", "code39", "code93", "itf14"] };
const tickMs = 100;

/** The frame drawn in the middle of the camera. */
function frameIn({ width, height }: LayoutRectangle): Box {
  const size = { width: width * 0.8, height: Math.min(height * 0.7, width * 0.6) };
  return { origin: { x: (width - size.width) / 2, y: (height - size.height) / 2 }, size };
}

/**
 * The camera with its frame. It reports each code that counts, once for each time it comes into the frame, and once more, as `held`,
 * one that stays. While `covered` it reports nothing.
 */
export function ScanCamera({ covered, onRead, onFail }: Readonly<{ covered: boolean; onRead: (scanned: ScannedCode, held: boolean) => void; onFail: () => void }>) {
  const { t } = useTranslation();
  const [area, setArea] = useState<LayoutRectangle | null>(null);
  const frame = area ? frameIn(area) : null;
  const [several, setSeveral] = useState(false);
  // The camera reports a code on almost every image: what it sees is kept here, and only its outcome draws again.
  const seen = useRef(emptyFrame);
  const types = useRef(new Map<string, string>());
  const ticking = useRef<ReturnType<typeof setInterval> | null>(null);
  const latest = useRef({ onRead, frame, covered });
  useEffect(() => { latest.current = { onRead, frame, covered }; });

  const stop = useCallback(() => {
    if (ticking.current !== null) clearInterval(ticking.current);
    ticking.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const step = useCallback(function step(event: FrameEvent): void {
    const { state, read, held } = frameStep(seen.current, event);
    seen.current = state;
    setSeveral(state.several);
    if (state.seen.length === 0) stop();
    else if (ticking.current === null) {
      ticking.current = setInterval(() => step(latest.current.covered ? { type: "covered", code: null, at: Date.now() } : { type: "tick", at: Date.now() }), tickMs);
    }
    if (read !== null) latest.current.onRead({ code: read, type: types.current.get(read)! }, false);
    if (held !== null) latest.current.onRead({ code: held, type: types.current.get(held)! }, true);
  }, [stop]);

  const scanned = useCallback(({ data, raw, type, bounds }: Omit<BarcodeScanningResult, "bounds"> & Readonly<{ data: string; raw?: string; type: string; bounds?: Box }>) => {
    const { frame: shown } = latest.current;
    // iPhone reports Code 39 without its place: it counts wherever it is, or it could never be read there.
    if (!shown || (bounds && !insideFrame(bounds, shown))) return;
    const code = codeOf({ data, raw });
    types.current.set(code, type);
    step({ type: latest.current.covered ? "covered" : "seen", code, at: Date.now() });
  }, [step]);

  return <View testID="scan-area" style={styles.area} onLayout={(event) => setArea(event.nativeEvent.layout)}>
    <CameraView testID="scan-camera" style={StyleSheet.absoluteFill} barcodeScannerSettings={barcodes} onBarcodeScanned={scanned} onMountError={onFail} />
    {frame ? <View pointerEvents="none" style={[styles.frame, { left: frame.origin.x, top: frame.origin.y, width: frame.size.width, height: frame.size.height }]} /> : null}
    <View pointerEvents="none" style={styles.hint} accessibilityLiveRegion="polite">
      <ThemedText type="smallBold" style={styles.hintText}>{t(several ? "inStoreScan.several" : "inStoreScan.aim")}</ThemedText>
    </View>
  </View>;
}

// Over the image of the camera the colors are the same in light and dark.
const styles = StyleSheet.create({
  area: { flex: 1, overflow: "hidden", backgroundColor: "#000" },
  frame: { position: "absolute", borderWidth: 2, borderColor: "#fff", borderRadius: tokens.radius.control },
  hint: { position: "absolute", top: tokens.spacing["3"], alignSelf: "center", paddingHorizontal: tokens.spacing["3"], paddingVertical: tokens.spacing["2"], borderRadius: tokens.radius.control, backgroundColor: "rgba(0,0,0,0.55)" },
  hintText: { color: "#fff", textAlign: "center" },
});
