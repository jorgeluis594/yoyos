/** One bit per dot, rows padded to whole bytes; 1 is white and 0 is black. */
export type LabelBitmap = Readonly<{ widthPx: number; heightPx: number; bytes: Uint8Array }>;

// Rows read at a time: the whole label as RGBA would take almost 4 MB.
const bandRows = 100;

/** Clears the bit of every dark pixel of a band of RGBA rows that starts at row `top` of an all white bitmap. */
export function packRows(rgba: Uint8Array | Float32Array, widthPx: number, top: number, bitmap: Uint8Array): void {
  const rowBytes = Math.ceil(widthPx / 8);
  for (let pixel = 0; pixel < rgba.length / 4; pixel++) {
    const at = pixel * 4;
    if (rgba[at] * 299 + rgba[at + 1] * 587 + rgba[at + 2] * 114 >= 128_000) continue;
    const x = pixel % widthPx;
    bitmap[(top + Math.floor(pixel / widthPx)) * rowBytes + (x >> 3)] &= ~(0x80 >> (x % 8));
  }
}

/** Reads the label image as a printer bitmap; null when it cannot be read or has another size. */
export async function readLabelPixels(uri: string, { widthPx, heightPx }: Readonly<{ widthPx: number; heightPx: number }>): Promise<LabelBitmap | null> {
  let release = () => {};
  try {
    // Loaded on use: every screen that can print imports this adapter, and only sending needs Skia.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { AlphaType, ColorType, Skia } = require("@shopify/react-native-skia") as typeof import("@shopify/react-native-skia");
    const data = await Skia.Data.fromURI(uri);
    release = () => data.dispose();
    const image = Skia.Image.MakeImageFromEncoded(data);
    if (!image) return null;
    release = () => { image.dispose(); data.dispose(); };
    if (image.width() !== widthPx || image.height() !== heightPx) return null;
    const bytes = new Uint8Array(Math.ceil(widthPx / 8) * heightPx).fill(0xff);
    for (let top = 0; top < heightPx; top += bandRows) {
      const rows = Math.min(bandRows, heightPx - top);
      const rgba = image.readPixels(0, top, { width: widthPx, height: rows, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
      if (!rgba) return null;
      packRows(rgba, widthPx, top, bytes);
      // Lets the screen breathe between bands.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return { widthPx, heightPx, bytes };
  } catch {
    return null;
  } finally {
    release();
  }
}
