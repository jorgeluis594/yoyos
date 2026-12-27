import { renderDispatchLabel } from "@mobile/features/orders/infrastructure/dispatch-label-renderer";
import { temporaryDocuments } from "@mobile/features/printing/infrastructure/temporary-documents";
import type { DispatchLabel } from "@shared/dispatch-label/types";

const mockDeleted: string[] = [];
jest.mock("expo-asset", () => ({ Asset: { fromModule: () => ({ downloadAsync: async () => ({ localUri: "file:///font.ttf" }) }) } }));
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
jest.mock("@shopify/react-native-skia", () => {
  const canvas = { clear: () => {}, drawRect: () => {}, drawText: () => {} };
  return { Skia: {
    Data: { fromURI: async () => ({}) },
    Typeface: { MakeFreeTypeFaceFromData: () => ({}) },
    Font: () => ({ getTextWidth: (text: string) => text.length }),
    Surface: { MakeOffscreen: () => ({ getCanvas: () => canvas, flush: () => {}, makeImageSnapshot: () => ({ encodeToBytes: () => new Uint8Array() }) }) },
    Color: () => 0, Paint: () => ({ setColor: () => {}, setAntiAlias: () => {} }), XYWHRect: () => ({}),
  } };
});

const label: DispatchLabel = { sender: { name: "Yoyos", phone: null }, orderNumber: 1001, scheduledDate: null, method: "home", courier: null, recipient: { name: "Ana", phone: "999", document: null },
  destination: { address: "Calle 1", location: { department: "Lima", province: "Lima", district: "Miraflores" }, reference: null } };

test("the dispatch image has a name that printing accepts and deletes", async () => {
  const rendered = await renderDispatchLabel(label, { widthPx: 696, heightPx: 1109, dpiX: 300, dpiY: 300 }, { widthMm: 62, heightMm: 100 });
  if (!rendered.success) throw new Error(rendered.error.message);
  expect(rendered.data.uri).toBe("file:///cache/yoyos-label-uuid.png");
  expect(await temporaryDocuments.remove(rendered.data)).toMatchObject({ success: true });
  expect(mockDeleted).toEqual([rendered.data.uri]);
});
