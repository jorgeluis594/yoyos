import { Asset } from "expo-asset";
import * as Crypto from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { Skia } from "@shopify/react-native-skia";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { defaultDispatchLabelTypography, layoutDispatchLabel, type DispatchLabelGeometry, type DispatchLabelLayout, type DispatchLabelWeight, type MeasureText } from "@shared/dispatch-label/layout";
import type { RenderError } from "@mobile/features/printing/application/contracts";
import type { LabelFormat, LabelPaper, RenderProfile, RenderedDocument } from "@mobile/features/printing/domain/printing";
import { labelImageName } from "@mobile/features/printing/composition";
import type { DispatchLabel } from "@shared/dispatch-label/types";
import { typeface } from "@mobile/features/products/infrastructure/product-label-renderer";

const boldAsset = require("../../../../assets/fonts/Inter-Bold.ttf");
let boldData: Promise<Awaited<ReturnType<typeof Skia.Data.fromURI>>> | null = null;
// The 62 x 100 mm roll has the padding and typography of the web PDF; the 100 x 150 mm label has more room.
const styleFor = (format: LabelFormat) => format.widthMm === 100
  ? { paddingMm: 4, typography: { basePt: 18, minPt: 9, stepPt: 0.5 } }
  : { paddingMm: 2, typography: defaultDispatchLabelTypography };

async function boldTypeface() {
  boldData ??= Asset.fromModule(boldAsset).downloadAsync().then((asset) => Skia.Data.fromURI(asset.localUri!)).catch((error) => { boldData = null; throw error; });
  const face = Skia.Typeface.MakeFreeTypeFaceFromData(await boldData);
  if (!face) throw new Error("Could not load bold label font");
  return face;
}

async function typefaces(): Promise<Record<DispatchLabelWeight, NonNullable<ReturnType<typeof Skia.Typeface.MakeFreeTypeFaceFromData>>>> {
  const [regular, bold] = await Promise.all([typeface(), boldTypeface()]);
  return { regular, bold };
}

const geometryOf = (profile: RenderProfile, format: LabelFormat): DispatchLabelGeometry => ({ ...profile, paddingMm: styleFor(format).paddingMm });

/** One `Skia.Font` per size and weight: fitting one label measures and draws with the same few fonts many times. */
function fontsFor(faces: Awaited<ReturnType<typeof typefaces>>, dpiY: number) {
  const fonts = new Map<string, ReturnType<typeof Skia.Font>>();
  return (sizePt: number, weight: DispatchLabelWeight) => {
    const key = `${weight}:${sizePt}`;
    let font = fonts.get(key);
    if (!font) fonts.set(key, (font = Skia.Font(faces[weight], sizePt * dpiY / 72)));
    return font;
  };
}

async function measurer(profile: RenderProfile): Promise<MeasureText> {
  const font = fontsFor(await typefaces(), profile.dpiY);
  return (text, sizePt, weight) => font(sizePt, weight).getTextWidth(text);
}

/** Preflight: tells whether the label fits before anything is sent to the printer. */
export async function measureDispatchLabel(label: DispatchLabel, { format, profile }: LabelPaper): Promise<Result<DispatchLabelLayout, RenderError>> {
  try {
    return layoutDispatchLabel(label, geometryOf(profile, format), await measurer(profile), styleFor(format).typography);
  } catch {
    return err({ code: "RENDER_FAILED", message: "Could not measure dispatch label" });
  }
}

/** Loads the font once and returns a synchronous "does it fit" check for the preflight of a whole selection. */
export async function createDispatchLabelFit({ format, profile }: LabelPaper): Promise<(label: DispatchLabel) => boolean> {
  const measure = await measurer(profile);
  return (label) => layoutDispatchLabel(label, geometryOf(profile, format), measure, styleFor(format).typography).success;
}

export async function renderDispatchLabel(label: DispatchLabel, profile: RenderProfile, format: LabelFormat): Promise<Result<RenderedDocument, RenderError>> {
  const { widthPx, heightPx, dpiX, dpiY } = profile;
  if (![widthPx, heightPx].every((value) => Number.isSafeInteger(value) && value > 0) || ![dpiX, dpiY].every((value) => Number.isFinite(value) && value > 0)) {
    return err({ code: "UNSUPPORTED_FORMAT", message: "Invalid label profile" });
  }
  let file: File | null = null;
  try {
    const font = fontsFor(await typefaces(), dpiY);
    const layout = layoutDispatchLabel(label, geometryOf(profile, format), (text, sizePt, weight) => font(sizePt, weight).getTextWidth(text), styleFor(format).typography);
    if (!layout.success) return layout;
    const surface = Skia.Surface.MakeOffscreen(widthPx, heightPx);
    if (!surface) return err({ code: "RENDER_FAILED", message: "Could not create label image" });
    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color("white"));
    const paint = Skia.Paint();
    paint.setColor(Skia.Color("black"));
    paint.setAntiAlias(true);
    for (const rule of layout.data.rules) canvas.drawRect(Skia.XYWHRect(rule.x1, rule.y - rule.thickness / 2, rule.x2 - rule.x1, Math.max(1, rule.thickness)), paint);
    for (const line of layout.data.lines) canvas.drawText(line.text, line.x, line.y, paint, font(line.sizePt, line.weight));
    surface.flush();
    file = new File(Paths.cache, labelImageName(Crypto.randomUUID()));
    file.write(surface.makeImageSnapshot().encodeToBytes());
    return ok({ uri: file.uri, widthPx, heightPx });
  } catch {
    try { if (file?.exists) file.delete(); } catch { /* Preserve the render failure. */ }
    return err({ code: "RENDER_FAILED", message: "Could not render dispatch label" });
  }
}
