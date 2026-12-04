import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A scripted Factpro HTTP server for integration and E2E tests only; CI makes no real network call.
 * It serves both API versions at once, each in its own shape and path: v3 `/api/v3/{documentos,consulta,empresas}` (`data.numero` is the full «SERIE-NÚMERO» id,
 * `mensaje` can be `null`) and v2 `/api/v2/{documentos,consulta}` (`success`, `data.number`, `links`, `response`). `version` only picks which one `url` points at.
 * The script's behaviors are version-neutral: the server renders them in the shape of the path that was called.
 */
export type FakeRequest = Readonly<{ method: string; path: string; authorization: string | null; body: unknown }>;
type V3Body = Readonly<{ serie: string; numero: number; items: ReadonlyArray<{ cantidad: number; precio: number }>; condicion_de_pago: ReadonlyArray<{ monto: number }> }>;
type V2Body = Readonly<{ serie: string; numero: string; items: ReadonlyArray<{ cantidad: number; precio_unitario: number }>; totales: Readonly<{ total_venta: number }> }>;
/** What the fake registered, in either version's shape. */
export type DocumentBody = V3Body | V2Body;
const priceOf = (item: DocumentBody["items"][number]) => "precio" in item ? item.precio : item.precio_unitario;

/** What an endpoint does with a request: answer, answer with a status, never answer, or cut the connection. */
export type Behavior =
  | Readonly<{ kind: "success"; numero?: string; tipoEstado?: string; descripcionEstado?: string }>
  | Readonly<{ kind: "failure"; mensaje: string | null; status?: number }>
  | Readonly<{ kind: "status"; status: number; body?: string }>
  | Readonly<{ kind: "hang" }>
  | Readonly<{ kind: "cut" }>;
export type FileBehavior = "ok" | "missing" | "hang" | "hang_after_first_byte" | Readonly<{ kind: "xml"; taxableDelta?: number; id?: string; ruc?: string }>;

export type FakeFactpro = Readonly<{
  /** `http://127.0.0.1:<port>/api/v2` (or `/api/v3`, per `version`): the value of FACTPRO_API_URL. */
  url: string;
  /** Always the v3 base: the v2 adapter never calls it, the v3 adapter tests do. */
  v3Url: string;
  requests: FakeRequest[];
  /** The documents it registered, by `SERIE-NÚMERO`. */
  documents: Map<string, DocumentBody>;
  script: {
    token: string | null;
    documentos: (body: DocumentBody) => Behavior | Promise<Behavior>;
    consulta: (serie: string, numero: number) => Behavior | null;
    /** Waits this long before answering `/consulta`. */
    consultaDelayMs: number;
    empresas: "ok" | "unauthorized" | "down";
    xml: FileBehavior;
    pdf: FileBehavior;
  };
  /** Drops what the server registered and every recorded request, and restores the default script. */
  reset: () => void;
  close: () => Promise<void>;
}>;

const centsOf = (amount: number) => BigInt(Math.round(amount * 100));
/** The provider's own 18 % split, computed here so the fake does not borrow the module's rules. */
const splitIncluded = (cents: bigint) => { const baseCents = (200n * cents + 118n) / 236n; return { baseCents, taxCents: cents - baseCents }; };
const money = (cents: bigint) => (Number(cents) / 100).toFixed(2);

/** A trimmed UBL invoice with the document-level amounts Factpro would sign; `taxableDelta` moves the base by that many cents (the IGV compensates). */
export function signedXmlFor(document: DocumentBody, options: Readonly<{ taxableDelta?: number; id?: string; ruc?: string }> = {}): string {
  const total = document.items.reduce((sum, item) => sum + centsOf(priceOf(item)) * BigInt(item.cantidad), 0n);
  const split = document.items.reduce((sum, item) => { const part = splitIncluded(centsOf(priceOf(item)) * BigInt(item.cantidad)); return { base: sum.base + part.baseCents, tax: sum.tax + part.taxCents }; }, { base: 0n, tax: 0n });
  const base = split.base + BigInt(options.taxableDelta ?? 0);
  const tax = total - base;
  return `<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:ID>${options.id ?? `${document.serie}-${document.numero}`}</cbc:ID>
<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="6">${options.ruc ?? "20601234567"}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
<cac:TaxTotal><cbc:TaxAmount currencyID="PEN">${money(tax)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="PEN">${money(base)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="PEN">${money(tax)}</cbc:TaxAmount><cac:TaxCategory><cac:TaxScheme><cbc:ID>1000</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
<cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="PEN">${money(total)}</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>`;
}

const defaultScript = (): FakeFactpro["script"] => ({
  token: null, documentos: () => ({ kind: "success" }), consulta: () => null, consultaDelayMs: 0, empresas: "ok", xml: "ok", pdf: "ok",
});

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  try { return text ? JSON.parse(text) : null; } catch { return text; }
}

/** `version` is the API the returned `url` points at; v2 is the default because it is the one Yoyos issues through. */
export async function startFakeFactpro(port = 0, version: "v2" | "v3" = "v2"): Promise<FakeFactpro> {
  const requests: FakeRequest[] = [];
  const documents = new Map<string, DocumentBody>();
  const script = defaultScript();
  const sockets = new Set<import("node:net").Socket>();
  let origin = "";
  const json = (response: ServerResponse, status: number, body: unknown) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
  const answer = (document: DocumentBody, behavior: Extract<Behavior, { kind: "success" }>) => {
    const id = `${document.serie}-${document.numero}`;
    return { exito: true, mensaje: "Documento registrado", data: { numero: behavior.numero ?? id, archivo: `20601234567-03-${id}`, letras: "SON: CON 00/100 SOLES", hash: `hash-${id}`, qr: `qr-${id}`,
      tipo_estado: behavior.tipoEstado ?? "01", descripcion_estado: behavior.descripcionEstado ?? "REGISTRADO" },
      archivos: { pdf: `${origin}/files/${id}.pdf`, xml: `${origin}/files/${id}.xml`, cdr: null }, eventos: [] };
  };
  /** `tipoEstado` as v2 says it: no `response` while registrado, the CDR's code once SUNAT answered. */
  const answerV2 = (document: DocumentBody, behavior: Extract<Behavior, { kind: "success" }>, lookup: boolean) => {
    const id = `${document.serie}-${document.numero}`;
    const state = behavior.tipoEstado ?? "01";
    const links = { pdf: `${origin}/files/${id}.pdf`, xml: `${origin}/files/${id}.xml`, cdr: "" };
    if (lookup) return { success: true, message: null, data: { number: behavior.numero ?? id, state_type_id: state, state_description: behavior.descripcionEstado ?? "REGISTRADO", hash: `hash-${id}`, qr: `qr-${id}` }, links, sunat_information: { description: "", notes: null } };
    const response = state === "05" ? { code: "0", description: `La factura ${id}, ha sido aceptada`, notes: [] } : state === "09" ? { code: "2335", description: "Rechazado", notes: [] } : state === "01" ? [] : { code: state, description: "" };
    return { success: true, data: { number: behavior.numero ?? id, filename: `20601234567-03-${id}`, external_id: `ext-${id}`, number_to_letter: "SON: CON 00/100 SOLES", hash: `hash-${id}`, qr: `qr-${id}` }, links, response };
  };
  const respondV2 = (response: ServerResponse, behavior: Behavior, document: DocumentBody | null, lookup: boolean) => {
    switch (behavior.kind) {
      case "success": return document ? json(response, 200, answerV2(document, behavior, lookup)) : json(response, 404, { success: false, message: "Documento no encontrado" });
      case "failure": return json(response, behavior.status ?? 200, { success: false, ...behavior.mensaje === null ? {} : { message: behavior.mensaje } });
      default: return respond(response, behavior, document);
    }
  };
  const respond = (response: ServerResponse, behavior: Behavior, document: DocumentBody | null) => {
    switch (behavior.kind) {
      case "success": return document ? json(response, 200, answer(document, behavior)) : json(response, 404, { exito: false, mensaje: null });
      case "failure": return json(response, behavior.status ?? 200, { exito: false, mensaje: behavior.mensaje });
      case "status": response.writeHead(behavior.status, { "content-type": "text/html" }); return response.end(behavior.body ?? "<html>error</html>");
      case "hang": return undefined;
      case "cut": return response.destroy();
    }
  };

  const server: Server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://fake").pathname;
    const body = request.method === "POST" ? await readBody(request) : null;
    const authorization = request.headers.authorization ?? null;
    requests.push({ method: request.method ?? "GET", path, authorization, body });
    const authorized = script.token === null || authorization === `Bearer ${script.token}`;
    if (path.startsWith("/files/")) {
      const id = path.slice("/files/".length).replace(/\.(pdf|xml)$/, "");
      const kind = path.endsWith(".xml") ? script.xml : script.pdf;
      if (kind === "hang") return undefined;
      if (kind === "missing") { response.writeHead(404); return response.end("gone"); }
      if (kind === "hang_after_first_byte") { response.writeHead(200, { "content-type": "application/pdf" }); response.write("%PDF-1.4 "); return undefined; }
      const document = documents.get(id);
      if (path.endsWith(".xml")) {
        response.writeHead(200, { "content-type": "application/xml" });
        return response.end(document ? signedXmlFor(document, typeof kind === "object" ? kind : {}) : "<html>not found</html>");
      }
      response.writeHead(200, { "content-type": "application/pdf" });
      return response.end(`%PDF-1.4 fake ${id}`);
    }
    if (!path.startsWith("/api/v3/") && !path.startsWith("/api/v2/")) { response.writeHead(404); return response.end(); }
    const v2 = path.startsWith("/api/v2/");
    if (!authorized) return json(response, 401, v2 ? { success: false, message: "Unauthenticated." } : { exito: false, mensaje: "Unauthenticated." });
    switch (`${request.method} ${path.slice("/api/v3".length)}`) {
      case "POST /documentos": {
        const document = body as DocumentBody;
        const behavior = await script.documentos(document);
        if (behavior.kind === "success") documents.set(`${document.serie}-${document.numero}`, document);
        return v2 ? respondV2(response, behavior, document, false) : respond(response, behavior, document);
      }
      case "POST /consulta": {
        const { serie, numero } = body as { serie: string; numero: number };
        if (script.consultaDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, script.consultaDelayMs));
        const override = script.consulta(serie, numero);
        const render = (behavior: Behavior, document: DocumentBody | null) => v2 ? respondV2(response, behavior, document, true) : respond(response, behavior, document);
        if (override) return render(override, documents.get(`${serie}-${numero}`) ?? null);
        const found = documents.get(`${serie}-${numero}`);
        return found ? render({ kind: "success" }, found) : json(response, 200, v2 ? { success: false, message: "No se encontró el documento" } : { exito: false, mensaje: "No se encontró el documento" });
      }
      case "GET /empresas":
        if (script.empresas === "down") { response.writeHead(503); return response.end(); }
        return script.empresas === "unauthorized" ? json(response, 401, { exito: false, mensaje: "Unauthenticated." }) : json(response, 200, { exito: true, mensaje: "Autenticacion exitosa" });
      default: response.writeHead(404); return response.end();
    }
  });
  server.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${origin}/api/${version}`, v3Url: `${origin}/api/v3`, requests, documents, script,
    reset: () => { requests.length = 0; documents.clear(); Object.assign(script, defaultScript()); },
    close: () => new Promise<void>((resolve) => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
}
