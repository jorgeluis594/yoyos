import { describe, expect, test } from "vitest";
import { checkSignedXml, decodeSignedXml, maxSignedXmlBytes } from "@core/src/features/invoicing/domain/signed-xml";
import type { DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

const expected = { series: "B001" as Series, number: 124 as DocumentNumber };
const facts = (overrides: Partial<{ xml: string; documentId: string; byteSize: number }> = {}) =>
  ({ xml: "<Invoice/>", documentId: "B001-124", byteSize: 10, ...overrides });

describe("signed XML identity check", () => {
  test("accepts the signed XML whose document id is the submission's series and number", () => {
    expect(checkSignedXml(facts({ documentId: " b001-124 " }), expected)).toMatchObject({ success: true, data: "<Invoice/>" });
  });
  test("rejects an empty body, an HTML error page and an XML of another series and number", () => {
    expect(checkSignedXml(facts({ xml: "", byteSize: 0 }), expected)).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
    expect(checkSignedXml(facts({ documentId: "" }), expected)).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
    expect(checkSignedXml(facts({ documentId: "B001-125" }), expected)).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
    expect(checkSignedXml(facts({ documentId: "124" }), expected)).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
  });
  test("rejects an XML larger than the limit", () => {
    expect(checkSignedXml(facts({ byteSize: maxSignedXmlBytes + 1 }), expected)).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
    expect(checkSignedXml(facts({ byteSize: maxSignedXmlBytes }), expected)).toMatchObject({ success: true });
  });
  test("rejects bytes that are not UTF-8 as XML_INVALID", () => {
    expect(decodeSignedXml(Uint8Array.from([0x3c, 0x61, 0x3e, 0xf1, 0x3c, 0x2f, 0x61, 0x3e]))).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
  });
  test("decodes a UTF-8 body with ñ unchanged", () => {
    expect(decodeSignedXml(new TextEncoder().encode("<a>niño</a>"))).toEqual({ success: true, data: "<a>niño</a>" });
  });
});
