import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TextDecoder as NodeTextDecoder } from "node:util";
import type { Skia } from "@shopify/react-native-skia";
import { createDispatchLabelFit, renderDispatchLabel } from "@mobile/features/orders/infrastructure/dispatch-label-renderer";
import { temporaryDocuments } from "@mobile/features/printing/infrastructure/temporary-documents";
import type { DispatchLabel } from "@shared/dispatch-label/types";

let mockSkia: typeof Skia;
let mockPng: Uint8Array | null = null;
const mockDeleted: string[] = [];
jest.mock("@mobile/composition/auth", () => ({ request: jest.fn() }));
jest.mock("@shopify/react-native-skia", () => ({ get Skia() { return mockSkia; } }));
// Jest gives every asset the same module; name the bold one so both weights load their own file.
jest.mock("../../../../assets/fonts/Inter-Bold.ttf", () => "bold");
jest.mock("expo-asset", () => ({ Asset: { fromModule: (module: unknown) => ({ downloadAsync: async () => ({ localUri: module === "bold" ? "bold" : "regular" }) }) } }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
jest.mock("expo-file-system", () => {
  class MockFile {
    uri: string;
    name: string;
    exists = true;
    constructor(base: string | { uri: string }, name?: string) {
      this.uri = name ? `${(base as { uri: string }).uri}${name}` : (base as string);
      this.name = this.uri.split("/").pop() ?? "";
    }
    write(bytes: Uint8Array) { mockPng = bytes; }
    delete() { mockDeleted.push(this.uri); }
  }
  return { File: MockFile, Paths: { cache: { uri: "file:///cache/", list: () => [] } } };
});

beforeAll(async () => {
  Object.defineProperty(globalThis, "TextDecoder", { configurable: true, value: NodeTextDecoder });
  const packageDir = dirname(require.resolve("@shopify/react-native-skia/package.json"));
  const canvasKitPath = require.resolve("canvaskit-wasm/bin/full/canvaskit.js", { paths: [packageDir] });
  const wasmPath = require.resolve("canvaskit-wasm/bin/full/canvaskit.wasm", { paths: [packageDir] });
  const canvasKit = await jest.requireActual(canvasKitPath)({ locateFile: () => wasmPath });
  mockSkia = jest.requireActual("@shopify/react-native-skia/lib/commonjs/skia/web").JsiSkApi(canvasKit);
  const font = (name: string) => readFileSync(resolve(__dirname, `../../../../assets/fonts/${name}.ttf`));
  const fonts = { regular: font("InterVariable"), bold: font("Inter-Bold") };
  jest.spyOn(mockSkia.Data, "fromURI").mockImplementation(async (uri) => mockSkia.Data.fromBytes(fonts[uri as keyof typeof fonts]));
});

const short: DispatchLabel = { sender: { name: "Yoyos", phone: null }, orderNumber: 1001, scheduledDate: null, method: "home", courier: null, recipient: { name: "Ana", phone: "999000111", document: null },
  destination: { address: "Calle 1", location: { department: "Lima", province: "Lima", district: "Miraflores" }, reference: null } };
const long: DispatchLabel = { sender: { name: "Tienda de Prueba Muy Larga", phone: "900000000" }, orderNumber: 1002, scheduledDate: "2026-12-20", method: "home", courier: null,
  recipient: { name: "María Fernanda de los Ángeles Quispe Huamán de la Torre", phone: "999000222", document: { type: "national_id", number: "00000000" } },
  destination: { address: "Avenida Los Ejemplos de Prueba 1234, manzana B, lote 15, interior 302, urbanización Las Muestras, segunda etapa",
    location: { department: "Lima", province: "Lima", district: "San Juan de Lurigancho" },
    reference: "Frente al parque inventado, casa de rejas negras con portón verde, tocar el timbre de abajo y preguntar en la bodega de la esquina si no hay nadie" } };

const paper = { format: { widthMm: 100, heightMm: 150 }, profile: { widthPx: 800, heightPx: 1200, dpiX: 203.2, dpiY: 203.2 } } as const;
const margin = 32; // 4 mm at 8 dots per mm

/** Bounds of the drawn pixels of the last rendered image. */
function inkBounds() {
  const image = mockSkia.Image.MakeImageFromEncoded(mockSkia.Data.fromBytes(mockPng!))!;
  expect([image.width(), image.height()]).toEqual([800, 1200]);
  const pixels = image.readPixels() as Uint8Array;
  const bounds = { left: 800, right: 0, top: 1200, bottom: 0 };
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] >= 128) continue;
    const x = (index / 4) % 800, y = Math.floor(index / 4 / 800);
    bounds.left = Math.min(bounds.left, x); bounds.right = Math.max(bounds.right, x + 1);
    bounds.top = Math.min(bounds.top, y); bounds.bottom = Math.max(bounds.bottom, y + 1);
  }
  return bounds;
}

test("short and long labels fill 800 x 1200 and stay inside the 4 mm margin", async () => {
  const fits = await createDispatchLabelFit(paper);
  for (const label of [short, long]) {
    expect(fits(label)).toBe(true);
    const rendered = await renderDispatchLabel(label, paper.profile, paper.format);
    expect(rendered).toMatchObject({ success: true, data: { widthPx: 800, heightPx: 1200 } });
    const bounds = inkBounds();
    expect(bounds.left).toBeGreaterThanOrEqual(margin);
    expect(bounds.right).toBeLessThanOrEqual(800 - margin);
    expect(bounds.top).toBeGreaterThanOrEqual(margin);
    expect(bounds.bottom).toBeLessThanOrEqual(1200 - margin);
    // The rules cross the whole printable width, and the content is not crowded into a corner.
    expect(bounds.right - bounds.left).toBeGreaterThanOrEqual(800 - 2 * margin - 2);
    expect(bounds.bottom - bounds.top).toBeGreaterThan(600);
  }
});

test("the dispatch image has a name that printing accepts and deletes", async () => {
  const rendered = await renderDispatchLabel(short, { widthPx: 696, heightPx: 1109, dpiX: 300, dpiY: 300 }, { widthMm: 62, heightMm: 100 });
  if (!rendered.success) throw new Error(rendered.error.message);
  expect(rendered.data.uri).toBe("file:///cache/yoyos-label-uuid.png");
  expect(await temporaryDocuments.remove(rendered.data)).toMatchObject({ success: true });
  expect(mockDeleted).toEqual([rendered.data.uri]);
});
