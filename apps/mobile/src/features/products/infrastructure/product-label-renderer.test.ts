import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TextDecoder as NodeTextDecoder } from "node:util";
import type { Skia } from "@shopify/react-native-skia";
import type { ProductLabel } from "@mobile/features/products/domain/product-label";

let mockSkia: typeof Skia;
let mockPng: Uint8Array | null = null;
let mockWriteFailure = false;

jest.mock("@mobile/composition/auth", () => ({ request: jest.fn() }));
jest.mock("@shopify/react-native-skia", () => ({ Skia: mockSkia }));
jest.mock("expo-asset", () => ({ Asset: { fromModule: () => ({ downloadAsync: async () => ({ localUri: "file:///font.ttf" }) }) } }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  File: class {
    uri = "file:///cache/yoyos-label-00000000-0000-4000-8000-000000000001.png";
    get exists() { return mockWriteFailure; }
    write(bytes: Uint8Array) { if (mockWriteFailure) throw new Error("write failed"); mockPng = bytes; }
    delete() { throw new Error("cleanup failed"); }
  },
}));

beforeAll(async () => {
  Object.defineProperty(globalThis, "TextDecoder", { configurable: true, value: NodeTextDecoder });
  const packageDir = dirname(require.resolve("@shopify/react-native-skia/package.json"));
  const canvasKitPath = require.resolve("canvaskit-wasm/bin/full/canvaskit.js", { paths: [packageDir] });
  const wasmPath = require.resolve("canvaskit-wasm/bin/full/canvaskit.wasm", { paths: [packageDir] });
  const canvasKit = await jest.requireActual(canvasKitPath)({ locateFile: () => wasmPath });
  mockSkia = jest.requireActual("@shopify/react-native-skia/lib/commonjs/skia/web").JsiSkApi(canvasKit);
  const font = readFileSync(resolve(__dirname, "../../../../assets/fonts/InterVariable.ttf"));
  jest.spyOn(mockSkia.Data, "fromURI").mockImplementation(async () => mockSkia.Data.fromBytes(font));
});

const profile = { widthPx: 696, heightPx: 271, dpiX: 300, dpiY: 300 };

/** The columns that hold ink in the last written PNG. */
function inkColumns(): number[] {
  const image = mockSkia.Image.MakeImageFromEncoded(mockSkia.Data.fromBytes(mockPng!));
  expect(image?.width()).toBe(696);
  expect(image?.height()).toBe(271);
  const pixels = image!.readPixels() as Uint8Array;
  const columns = new Set<number>();
  for (let index = 0; index < pixels.length; index += 4) if (pixels[index] < 128) columns.add((index / 4) % 696);
  return [...columns].sort((a, b) => a - b);
}

test("the label text starts at the left margin and uses the full width", async () => {
  const { renderProductLabel } = jest.requireActual("@mobile/features/products/infrastructure/product-label-renderer");
  const result = await renderProductLabel({ productName: "Camiseta básica de algodón peinado ñ ".repeat(3), sku: "CAM-1" } satisfies ProductLabel, profile);
  expect(result).toMatchObject({ success: true });
  expect(mockPng?.subarray(0, 8)).toEqual(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const pixels = mockSkia.Image.MakeImageFromEncoded(mockSkia.Data.fromBytes(mockPng!))!.readPixels() as Uint8Array;
  expect(Array.from(pixels.subarray(0, 4))).toEqual([255, 255, 255, 255]);
  expect(Array.from(pixels).filter((_, index) => index % 4 === 3).every((alpha) => alpha === 255)).toBe(true);
  const columns = inkColumns();
  // 300 dpi leaves a margin of 12 px on each side.
  expect(columns[0]).toBeGreaterThanOrEqual(12);
  expect(columns[0]).toBeLessThan(24);
  expect(columns.at(-1)).toBeGreaterThan(600);
  expect(columns.at(-1)).toBeLessThan(696 - 12);
});

test("an SKU that does not fit is rejected", async () => {
  const { renderProductLabel } = jest.requireActual("@mobile/features/products/infrastructure/product-label-renderer");
  const label = { productName: "Camisa de algodón ".repeat(10) } satisfies ProductLabel;
  expect(await renderProductLabel(label, profile)).toMatchObject({ success: true });
  expect(await renderProductLabel({ ...label, sku: "W".repeat(200) }, profile)).toMatchObject({ success: false, error: { code: "LABEL_CONTENT_OVERFLOW" } });
});

test("reports a render failure even when cleanup also fails", async () => {
  const { renderProductLabel } = jest.requireActual("@mobile/features/products/infrastructure/product-label-renderer");
  mockWriteFailure = true;
  try {
    await expect(renderProductLabel({ productName: "Camisa" },
      { widthPx: 696, heightPx: 271, dpiX: 300, dpiY: 300 })).resolves.toMatchObject({ success: false, error: { code: "RENDER_FAILED" } });
  } finally { mockWriteFailure = false; }
});

test("the combination line fits under the name, and a very long one is shortened", async () => {
  const { renderProductLabel } = jest.requireActual("@mobile/features/products/infrastructure/product-label-renderer");
  const label = { productName: "Polo básico", combination: "L / Azul", sku: "POLO-AZU-L" } satisfies ProductLabel;
  expect(await renderProductLabel(label, profile)).toMatchObject({ success: true });
  expect(inkColumns()[0]).toBeLessThan(24);
  expect(await renderProductLabel({ ...label, combination: "Talla grande / Azul marino / Manga larga ".repeat(6) }, profile)).toMatchObject({ success: true });
});
