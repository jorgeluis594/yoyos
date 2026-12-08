import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RouterContextProvider, type LoaderFunctionArgs } from "react-router";
import { err, ok } from "@shared/functional";
import { handle, loader, meta } from "@core/app/routes/catalog-home";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { storefrontContext, type StorefrontState } from "@core/app/storefront-context";

vi.mock("@core/src/shared/infrastructure/logger", async (importOriginal) => ({
  ...await importOriginal<typeof import("@core/src/shared/infrastructure/logger")>(), bindRequestOperation: vi.fn(),
}));

const companyId = "00000000-0000-4000-8000-000000000001";
const store = { name: "Moda Lucía", currency: "PEN" as const };
const published: StorefrontState = { kind: "published", companyId: companyId as never, subdomain: "fantasio" as never, store };
const args = (search = "", state: StorefrontState | null = published) => {
  const context = new RouterContextProvider();
  if (state) context.set(storefrontContext, state);
  return { params: {}, context, request: new Request(`http://fantasio.localhost:3000/${search}`) } as unknown as LoaderFunctionArgs;
};
const rosa = { logoUrl: null, theme: "rosa" } as const;
const noche = { logoUrl: null, theme: "noche" } as const;
const content = { announcement: "Envíos gratis", hero: { url: "https://cdn.example/hero.webp", alt: "Colección" }, chatPhone: "51987654321", homeSections: true };
const card = (n: number) => ({ id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`, name: `Polo ${n}`, imageUrl: null, price: { kind: "single" as const, amount: { amount: 45, currency: "PEN" as const } }, soldOut: false });
const newest = Array.from({ length: 8 }, (_, index) => card(index));
const sections = [{ category: { id: "00000000-0000-4000-8000-0000000000a1", name: "Vestidos", count: 6 }, items: newest.slice(0, 4) }];
const home = { storeName: "Moda Lucía", newest, sections, more: [] };

let look: ReturnType<typeof vi.spyOn>;
let read: ReturnType<typeof vi.spyOn>;
let storeHome: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.mocked(bindRequestOperation).mockClear();
  look = vi.spyOn(catalogBrowse, "storeAppearance").mockResolvedValue({ kind: "custom", appearance: rosa });
  read = vi.spyOn(storefrontContent, "read").mockResolvedValue({ kind: "loaded", content });
  storeHome = vi.spyOn(catalogBrowse, "storeHome").mockResolvedValue(ok(home) as never);
});
afterEach(() => vi.restoreAllMocks());

const redirected = (search = "") => loader(args(search)).then(() => null, (thrown: Response) => thrown);
/** The request log's fields are bound in several calls and merged by the logger: check their union. */
const bound = (values: object) => expect(Object.assign({}, ...vi.mocked(bindRequestOperation).mock.calls.map(([fields]) => fields))).toMatchObject(values);

test("passes the content, the hero, the 8 Nuevo ingreso cards and the sections to the rosa store home", async () => {
  const loaded = await loader(args());
  expect(loaded).toMatchObject({ data: { storeName: "Moda Lucía", companyId, appearance: rosa,
    content: { announcement: "Envíos gratis", hero: content.hero, chat: { phone: "51987654321", storeUrl: "http://fantasio.localhost:3000/" } },
    sections: { newest, sections } }, init: { headers: { "Referrer-Policy": "no-referrer" } } });
  expect(loaded).not.toMatchObject({ data: { items: expect.anything() } });
  expect(storeHome).toHaveBeenCalledWith(published);
  bound({ homeView: "sections", storefrontContent: "loaded", storeAppearance: "custom", storeTheme: "rosa" });
});

test("shows the home at /?fbclid=abc and ignores the parameter", async () => {
  expect(await loader(args("?fbclid=abc"))).toMatchObject({ data: { storeName: "Moda Lucía" } });
  expect(read).toHaveBeenCalledOnce();
});

test("redirects / with q, categoria or page permanently to /productos with the same filters before any read", async () => {
  const response = await redirected("?fbclid=abc&q=polo&page=2");
  expect(response).toMatchObject({ status: 301 });
  expect(response!.headers.get("Location")).toBe("/productos?q=polo&page=2");
  expect(response!.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(response!.headers.get("Cache-Control")).toBeNull();
  expect((await redirected("?categoria=polos"))!.headers.get("Location")).toBe("/productos?categoria=polos");
  expect(look).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(storeHome).not.toHaveBeenCalled();
  bound({ homeView: "legacy_address", storefrontContent: "unused" });
});

test("redirects / temporarily to /productos without query for a public theme and never reads the content or starts the browse", async () => {
  look.mockResolvedValue({ kind: "custom", appearance: noche });
  const response = await redirected();
  expect(response).toMatchObject({ status: 302 });
  expect(response!.headers.get("Location")).toBe("/productos");
  expect(response!.headers.get("Cache-Control")).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(storeHome).not.toHaveBeenCalled();
  bound({ homeView: "no_home", storefrontContent: "unused", storeTheme: "noche" });
});

test("shows the home without announcement, banner image or chat when the store has no content, the content read fails or the sections switch is off", async () => {
  for (const [answer, logged] of [[{ kind: "none" }, "none"], [{ kind: "failed" }, "failed"], [{ kind: "loaded", content: { ...content, homeSections: false } }, "loaded"]] as const) {
    vi.mocked(bindRequestOperation).mockClear();
    read.mockResolvedValue(answer);
    const expected = answer.kind === "loaded" ? { announcement: "Envíos gratis", hero: content.hero } : { announcement: null, hero: null, chat: null };
    expect(await loader(args()), logged).toMatchObject({ data: { storeName: "Moda Lucía", content: expected, sections: { newest, sections } } });
    bound({ homeView: "sections", storefrontContent: logged });
  }
});

test("shows the home with no products, never a redirect, when the store offers nothing", async () => {
  storeHome.mockResolvedValue(ok({ storeName: "Moda Lucía", newest: [], sections: [], more: [] }) as never);
  expect(await loader(args())).toMatchObject({ data: { storeName: "Moda Lucía", sections: { newest: [], sections: [], more: [] } } });
  bound({ homeView: "empty", storefrontContent: "loaded" });
});

test("answers Catálogo no disponible for an unpublished store and the load error when the browse fails", async () => {
  await expect(loader(args("", { kind: "unavailable" }))).rejects.toMatchObject({ init: { status: 404 } });
  await expect(loader(args("", null))).rejects.toMatchObject({ init: { status: 404 } });
  storeHome.mockResolvedValue(err({ code: "CATALOG_UNAVAILABLE", message: "hidden" }) as never);
  await expect(loader(args())).rejects.toMatchObject({ init: { status: 404 } });
  storeHome.mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) as never);
  await expect(loader(args())).rejects.toMatchObject({ init: { status: 503, headers: { "Referrer-Policy": "no-referrer" } } });
  bound({ outcome: "technical_failure" });
});

test("reads the appearance first, then the content and the browse together", async () => {
  const order: string[] = [];
  look.mockImplementation(async () => { order.push("appearance"); return { kind: "custom", appearance: rosa }; });
  read.mockImplementation(async () => { order.push("content"); return { kind: "loaded", content }; });
  storeHome.mockImplementation(async () => { order.push("browse"); return ok(home) as never; });
  await loader(args());
  expect(order).toEqual(["appearance", "content", "browse"]);
  expect(read).toHaveBeenCalledOnce();
  expect(storeHome).toHaveBeenCalledOnce();
});

test("preloads the hero image with high priority only when the home has a hero", () => {
  const hero = { url: "https://cdn.example/hero.webp", alt: "Colección" };
  const preload = [{ tagName: "link", rel: "preload", as: "image", href: hero.url, fetchPriority: "high" }];
  expect(meta({ data: { storeName: "Moda", content: { hero } } } as never)).toEqual(expect.arrayContaining([...preload, { name: "robots", content: "noindex, nofollow" }]));
  expect(meta({ data: { storeName: "Moda", content: { hero: null } } } as never)).toHaveLength(2);
  expect(meta({ data: undefined } as never)).toEqual([{ name: "robots", content: "noindex, nofollow" }]);
  expect(handle.colorScheme({ storeName: "Moda" })).toBe("fixed");
  expect(handle.colorScheme(undefined)).toBe("system");
});
