import { packRows, readLabelPixels, type LabelBitmap } from "@mobile/features/printing/infrastructure/tspl/label-pixels";
import { encodeLabelJob, modelIn, parseModel, parseStatus } from "@mobile/features/printing/infrastructure/tspl/tspl-protocol";

const mockImage = { width: () => 16, height: () => 101, readPixels: jest.fn(), dispose: jest.fn() };
jest.mock("@shopify/react-native-skia", () => ({ AlphaType: {}, ColorType: {}, Skia: {
  Data: { fromURI: async () => ({ dispose: () => {} }) }, Image: { MakeImageFromEncoded: () => mockImage },
} }));

const paper = { format: { widthMm: 100, heightMm: 150 }, profile: { widthPx: 800, heightPx: 1200, dpiX: 203.2, dpiY: 203.2 } } as const;
const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const header = "\r\nSIZE 100 mm,150 mm\r\nGAP 3 mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\nBITMAP 0,0,100,1200,0,";
const bitmapOf = (bytes: Uint8Array): LabelBitmap => ({ widthPx: 800, heightPx: 1200, bytes });

test("encodes a 100 x 150 mm label as an 800 x 1200 bitmap with black as zero bits", () => {
  const rgba = new Uint8Array(800 * 2 * 4).fill(255);
  // Black, dark gray (127) and light gray (128) dots on the first row, and the last dot of the second.
  rgba.set([0, 0, 0, 255, 127, 127, 127, 255, 128, 128, 128, 255], 0);
  rgba.set([0, 0, 0, 255], (800 * 2 - 1) * 4);
  const bytes = new Uint8Array(100 * 1200).fill(0xff);
  packRows(rgba, 800, 100, bytes);
  const job = encodeLabelJob(bitmapOf(bytes), paper);
  expect(text(job.subarray(0, header.length))).toBe(header);
  expect(text(job.subarray(header.length + 120_000))).toBe("\r\nPRINT 1,1\r\n");
  const drawn = job.subarray(header.length, header.length + 120_000);
  expect(drawn[100 * 100]).toBe(0b00111111);
  expect(drawn[100 * 101 + 99]).toBe(0b11111110);
  expect(drawn.filter((byte) => byte !== 0xff)).toHaveLength(2);
});

test("no bitmap contains the bytes of an immediate printer command", () => {
  const bytes = new Uint8Array(100 * 1200).fill(0xff);
  bytes.set([0x1b, 0x21, 0x3f, 0x7e, 0x21, 0x54, 0x1b, 0x1b, 0x21], 0);
  const job = encodeLabelJob(bitmapOf(bytes), paper);
  const sent = text(job);
  expect(sent).not.toContain("\x1b!");
  expect(sent).not.toContain("~!");
  expect([...job.subarray(header.length, header.length + 9)]).toEqual([0x1b, 0x23, 0x3f, 0x7e, 0x23, 0x54, 0x1b, 0x1b, 0x23]);
  expect(bytes[1]).toBe(0x21);
});

test("reads cover open before no labels when the printer reports both", () => {
  expect(parseStatus(new Uint8Array([0x05]))).toEqual({ coverOpen: true, noLabels: true });
  expect(parseStatus(new Uint8Array([0x04]))).toEqual({ coverOpen: false, noLabels: true });
  expect(parseStatus(new Uint8Array([0x00]))).toEqual({ coverOpen: false, noLabels: false });
});

test("treats an empty or long status reply as not reported", () => {
  expect(parseStatus(new Uint8Array())).toBeNull();
  expect(parseStatus(new Uint8Array([0x00, 0x00]))).toBeNull();
});

test("recognizes both models regardless of case and separators and leaves any other name unidentified", () => {
  expect(modelIn("xp-420b")).toBe("XP-420B");
  expect(modelIn("Xprinter XP 420B")).toBe("XP-420B");
  expect(modelIn("td402s-1A2B")).toBe("TD402S");
  expect(parseModel(new Uint8Array([..."TD-402S\r\n"].map((c) => c.charCodeAt(0))))).toBe("TD402S");
  expect(modelIn("XP-365B")).toBeNull();
  expect(modelIn("")).toBeNull();
});

test("reads the image in bands and refuses one of another size", async () => {
  mockImage.readPixels.mockImplementation((_x, _y, { width, height }) => new Uint8Array(width * height * 4));
  const pixels = await readLabelPixels("file:///cache/yoyos-label-1.png", { widthPx: 16, heightPx: 101 });
  expect(pixels?.bytes).toEqual(new Uint8Array(2 * 101));
  expect(mockImage.readPixels.mock.calls.map(([, top, info]) => [top, info.height])).toEqual([[0, 100], [100, 1]]);
  expect(await readLabelPixels("file:///cache/yoyos-label-1.png", { widthPx: 800, heightPx: 1200 })).toBeNull();
  mockImage.readPixels.mockReturnValue(null);
  expect(await readLabelPixels("file:///cache/yoyos-label-1.png", { widthPx: 16, heightPx: 101 })).toBeNull();
  expect(mockImage.dispose).toHaveBeenCalledTimes(3);
});
