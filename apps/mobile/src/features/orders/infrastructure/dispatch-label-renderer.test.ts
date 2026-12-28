import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TextDecoder as NodeTextDecoder } from "node:util";
import type { Skia } from "@shopify/react-native-skia";
import { renderDispatchLabel } from "@mobile/features/orders/infrastructure/dispatch-label-renderer";
import { temporaryDocuments } from "@mobile/features/printing/infrastructure/temporary-documents";
import type { DispatchLabel } from "@shared/dispatch-label/types";

let mockSkia: typeof Skia;
const mockDeleted: string[] = [];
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
    write() {}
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

test("the dispatch image has a name that printing accepts and deletes", async () => {
  const rendered = await renderDispatchLabel(short, { widthPx: 696, heightPx: 1109, dpiX: 300, dpiY: 300 });
  if (!rendered.success) throw new Error(rendered.error.message);
  expect(rendered.data.uri).toBe("file:///cache/yoyos-label-uuid.png");
  expect(await temporaryDocuments.remove(rendered.data)).toMatchObject({ success: true });
  expect(mockDeleted).toEqual([rendered.data.uri]);
});
