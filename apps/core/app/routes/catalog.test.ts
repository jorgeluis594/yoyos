import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RouterContextProvider, type LoaderFunctionArgs } from "react-router";
import { err, ok } from "@shared/functional";
import { handle, loader, meta } from "@core/app/routes/catalog";
import { handle as productHandle, loader as productLoader } from "@core/app/routes/catalog-product";
import { colorSchemeOf } from "@core/app/color-scheme";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { catalogLegacy } from "@core/src/features/catalog/composition";
import { middleware as layoutMiddleware } from "@core/app/routes/catalog-layout";
import { loader as legacyLoader } from "@core/app/routes/legacy-catalog-redirect";
import { action as legacyCartAction, loader as legacyCartLoader } from "@core/app/routes/legacy-catalog-cart";
import { storefrontContext, type StorefrontState } from "@core/app/storefront-context";

vi.mock("@core/src/shared/infrastructure/logger", async (importOriginal) => ({
  ...await importOriginal<typeof import("@core/src/shared/infrastructure/logger")>(), bindRequestOperation: vi.fn(),
}));

const companyId = "00000000-0000-4000-8000-000000000001";
const productId = "00000000-0000-4000-8000-000000000002";
const store = { name: "Moda Lucía", currency: "PEN" as const };
const published: StorefrontState = { kind: "published", companyId: companyId as never, subdomain: "fantasio" as never, store };
const args = (params: Record<string, string>, search = "", state: StorefrontState | null = published) => {
  const context = new RouterContextProvider();
  if (state) context.set(storefrontContext, state);
  return { params, context, request: new Request(`http://fantasio.localhost:3000/${search}`) } as unknown as LoaderFunctionArgs;
};
afterEach(() => vi.restoreAllMocks());
/** The page the browse use case answers, with no categories unless the test gives them. */
const page = (extra: object = {}) => ({ kind: "page" as const, storeName: "Moda Lucía", items: [] as never, hasMore: false, categories: [], total: 0, active: null, sections: null, ...extra });
const noche = { logoUrl: null, theme: "noche" } as const;
beforeEach(() => {
  vi.mocked(bindRequestOperation).mockClear();
  vi.spyOn(catalogBrowse, "storeAppearance").mockResolvedValue({ kind: "custom", appearance: noche });
  vi.spyOn(storefrontContent, "read").mockResolvedValue({ kind: "none" });
  vi.spyOn(storefrontContent, "paymentMethodNames").mockResolvedValue(null);
});

test("the grid on fantasio.localhost shows Fantasio products and sends noindex and no-referrer", async () => {
  const item = { id: "00000000-0000-4000-8000-000000000009", name: "Polo", imageUrl: null, price: { kind: "single" as const, amount: { amount: 45, currency: "PEN" as const } }, soldOut: false };
  const browse = vi.spyOn(catalogBrowse, "browse").mockResolvedValue(ok(page({ items: [item] })));
  const loaded = await loader(args({}, "?q=%20polo%20&page=2"));
  expect(loaded).toMatchObject({ data: { storeName: "Moda Lucía", companyId, q: "polo", page: 2 }, init: { headers: { "Referrer-Policy": "no-referrer" } } });
  expect(browse).toHaveBeenLastCalledWith({ search: "polo", page: 2, categoryId: null, all: false }, published, expect.any(Function));
  await loader(args({}, "?q=p&page=-1"));
  expect(browse).toHaveBeenLastCalledWith({ search: null, page: 1, categoryId: null, all: false }, published, expect.any(Function));
  await loader(args({}, "?page=21"));
  expect(browse).toHaveBeenLastCalledWith({ search: null, page: 20, categoryId: null, all: false }, published, expect.any(Function));
  expect(meta({ data: { storeName: "Moda Lucía", front: { kind: "listing" }, content: null } } as never)).toContainEqual({ name: "robots", content: "noindex, nofollow" });
});

test("a page past the last one goes back to the first page of the same search", async () => {
  vi.spyOn(catalogBrowse, "browse").mockResolvedValue(ok(page()));
  const location = (search: string) => loader(args({}, search)).then(() => null, (thrown: Response) => thrown.headers.get("Location"));
  expect(await location("?q=polo&page=4")).toBe("/?q=polo");
  expect(await location("?page=4")).toBe("/");
  // An empty first page is the empty store, not a redirect.
  expect(await location("")).toBeNull();
});

const polos = "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a11";
const redirectsTo = (search: string) => loader(args({}, search)).then(() => null, (thrown: Response) => thrown.headers.get("Location"));

test("an address with a deleted or another company's category redirects to the same search on page 1", async () => {
  const browse = vi.spyOn(catalogBrowse, "browse").mockResolvedValue(ok({ kind: "unknown_category" }));
  expect(await redirectsTo(`?categoria=${polos}&q=polo&page=3`)).toBe("/?q=polo");
  expect(await redirectsTo(`?categoria=${polos}`)).toBe("/");
  expect(browse).toHaveBeenLastCalledWith({ search: null, page: 1, categoryId: polos, all: false }, published, expect.any(Function));
  expect(bindRequestOperation).toHaveBeenCalledWith({ categoryFilter: true });
  expect(bindRequestOperation).toHaveBeenCalledWith({ outcome: "unknown_category" });
  // A malformed id never reaches the use case.
  browse.mockClear();
  vi.mocked(bindRequestOperation).mockClear();
  expect(await redirectsTo("?categoria=polos&q=polo&page=2")).toBe("/?q=polo");
  expect(browse).not.toHaveBeenCalled();
  expect(bindRequestOperation).toHaveBeenCalledWith({ outcome: "unknown_category" });
});

test("an old «Polos» page 3 link with one page left redirects to «Polos» page 1", async () => {
  vi.spyOn(catalogBrowse, "browse").mockResolvedValue(ok(page()));
  expect(await redirectsTo(`?categoria=${polos}&page=3`)).toBe(`/?categoria=${polos}`);
  expect(await redirectsTo(`?categoria=${polos}&q=polo&page=3`)).toBe(`/?categoria=${polos}&q=polo`);
  // An empty first page of an existing category is the empty category, not a redirect.
  expect(await redirectsTo(`?categoria=${polos}`)).toBeNull();
});

test("an unavailable storefront and a failed read are never an empty catalog", async () => {
  const browse = vi.spyOn(catalogBrowse, "browse").mockResolvedValue(err({ code: "CATALOG_UNAVAILABLE", message: "hidden" }));
  await expect(loader(args({}, "", { kind: "unavailable" }))).rejects.toMatchObject({ init: { status: 404 } });
  await expect(loader(args({}, "", null))).rejects.toMatchObject({ init: { status: 404 } });
  expect(browse).not.toHaveBeenCalled();
  await expect(loader(args({}))).rejects.toMatchObject({ init: { status: 404 } });
  browse.mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
  await expect(loader(args({}))).rejects.toMatchObject({ init: { status: 503 } });
});

test("a product of another company on Fantasio's host shows the product no longer available with 404", async () => {
  vi.spyOn(catalogBrowse, "getProduct").mockResolvedValue(ok({ kind: "unavailable", storeName: "Moda Lucía" }));
  expect(await productLoader(args({ productId }))).toMatchObject({ data: { kind: "unavailable", storeName: "Moda Lucía", companyId }, init: { status: 404 } });
});

test("/ on the app host keeps redirecting to /es-PE/ and /productos/:id answers the generic 404", async () => {
  const [layout] = layoutMiddleware;
  const run = (path: string) => {
    const context = new RouterContextProvider();
    const next = vi.fn(async () => new Response());
    const request = new Request(`http://localhost:3000${path}`);
    return { next, outcome: Promise.resolve().then(() => layout({ request, params: {}, context, url: new URL(request.url), pattern: path } as never, next)).then(() => null, (thrown: unknown) => thrown as Response) };
  };
  for (const path of ["/?a=1", "/_root.data?a=1"]) {
    const { next, outcome } = run(path);
    const redirect = await outcome;
    expect(redirect).toMatchObject({ status: 308 });
    expect(redirect?.headers.get("Location")).toBe("/es-PE/?a=1");
    expect(next).not.toHaveBeenCalled();
  }
  for (const path of ["/productos/abc", "/productos/abc.data", "/carrito"]) {
    const { next, outcome } = run(path);
    expect(await outcome).toMatchObject({ status: 404 });
    expect(next).not.toHaveBeenCalled();
  }
  const context = new RouterContextProvider();
  context.set(storefrontContext, published);
  const next = vi.fn(async () => new Response("page"));
  await layout({ request: new Request("http://fantasio.localhost:3000/"), params: {}, context } as never, next);
  expect(next).toHaveBeenCalledOnce();
});

test("legacy /catalogo/:id/productos/:pid?x=1 redirects 308 with no-store to the brand product URL with the query", async () => {
  const resolve = vi.spyOn(catalogLegacy, "resolve").mockResolvedValue(ok({ kind: "redirect", subdomain: "fantasio" as never }));
  const response = await legacyLoader({ params: { companyId, productId }, request: new Request(`http://localhost:3000/catalogo/${companyId}/productos/${productId}?x=1`) } as unknown as LoaderFunctionArgs) as Response;
  expect(response.status).toBe(308);
  expect(response.headers.get("Location")).toBe(`http://fantasio.localhost:3000/productos/${productId}?x=1`);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(resolve).toHaveBeenCalledWith(companyId);
  const root = await legacyLoader({ params: { companyId }, request: new Request(`http://localhost:3000/catalogo/${companyId}`) } as unknown as LoaderFunctionArgs) as Response;
  expect(root.headers.get("Location")).toBe("http://fantasio.localhost:3000/");
});

test("legacy product link of another company's product still redirects, and the brand host answers no longer available", async () => {
  const resolve = vi.spyOn(catalogLegacy, "resolve").mockResolvedValue(ok({ kind: "redirect", subdomain: "fantasio" as never }));
  const response = await legacyLoader({ params: { companyId, productId: crypto.randomUUID() }, request: new Request("http://localhost:3000/x") } as unknown as LoaderFunctionArgs) as Response;
  expect(response.status).toBe(308);
  expect(resolve).toHaveBeenCalledTimes(1);
});

test("legacy /catalogo/:id shows Catálogo no disponible when hidden or without subdomain", async () => {
  const resolve = vi.spyOn(catalogLegacy, "resolve").mockResolvedValue(ok({ kind: "unavailable" }));
  const call = (id: string) => legacyLoader({ params: { companyId: id }, request: new Request("http://localhost:3000/catalogo/x") } as unknown as LoaderFunctionArgs);
  await expect(call(companyId)).rejects.toMatchObject({ data: { kind: "catalog_unavailable" }, init: { status: 404 } });
  await expect(call("not-a-uuid")).rejects.toMatchObject({ data: { kind: "catalog_unavailable" }, init: { status: 404 } });
  expect(resolve).toHaveBeenCalledTimes(1);
  resolve.mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
  await expect(call(companyId)).rejects.toMatchObject({ data: { kind: "catalog_load_error" }, init: { status: 503 } });
});

test("legacy cart POST answers CATALOG_UNAVAILABLE", () => {
  expect(legacyCartAction()).toMatchObject({ data: { code: "CATALOG_UNAVAILABLE" }, init: { status: 409, headers: { "Cache-Control": "no-store" } } });
  expect(legacyCartLoader()).toMatchObject({ data: { code: "CATALOG_UNAVAILABLE" }, init: { status: 404 } });
});

test("the catalog loader returns the store appearance and binds how it was resolved on the request log", async () => {
  vi.spyOn(catalogBrowse, "browse").mockResolvedValue(ok(page()));
  expect(await loader(args({}))).toMatchObject({ data: { storeName: "Moda Lucía", appearance: noche } });
  expect(bindRequestOperation).toHaveBeenCalledWith(expect.objectContaining({ storeAppearance: "custom", storeTheme: "noche", storefrontContent: "unused", homeView: "grid" }));
  expect(bindRequestOperation).toHaveBeenCalledWith({ categoryFilter: false });
});

test("the catalog page declares the fixed color scheme when the store loaded and the system scheme when unavailable", () => {
  for (const route of [handle, productHandle]) {
    expect(route.colorScheme({ storeName: "Moda Lucía", appearance: noche })).toBe("fixed");
    expect(route.colorScheme(undefined)).toBe("system");
  }
  expect(colorSchemeOf([{ handle, data: { storeName: "Moda Lucía" } }])).toBe("fixed");
  expect(colorSchemeOf([{ handle: productHandle, data: undefined }])).toBe("system");
});

test("a missing product keeps the store inside a 404, while a hidden catalog shows the catalog message", async () => {
  const getProduct = vi.spyOn(catalogBrowse, "getProduct").mockResolvedValue(ok({ kind: "unavailable", storeName: "Moda Lucía" }));
  const unavailable = { data: { kind: "unavailable", storeName: "Moda Lucía", appearance: noche }, init: { status: 404 } };
  expect(await productLoader(args({ productId }))).toMatchObject(unavailable);
  expect(bindRequestOperation).toHaveBeenCalledWith({ outcome: "unavailable" });
  expect(await productLoader(args({ productId: "bad" }))).toMatchObject(unavailable);
  expect(getProduct).toHaveBeenLastCalledWith(null, published);
  expect(await productLoader(args({ productId }))).toMatchObject({ init: { headers: { "Referrer-Policy": "no-referrer" } } });
  getProduct.mockResolvedValue(err({ code: "CATALOG_UNAVAILABLE", message: "hidden" }));
  await expect(productLoader(args({ productId }))).rejects.toMatchObject({ data: null, init: { status: 404 } });
  await expect(productLoader(args({ productId: "bad" }, "", { kind: "unavailable" }))).rejects.toMatchObject({ data: null, init: { status: 404 } });
});

// --- Private design wiring: content, sections, hero preload, payment names ---
const rosa = { logoUrl: null, theme: "rosa" } as const;
const card = (n: number) => ({ id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`, name: `Polo ${n}`, imageUrl: null, price: { kind: "single" as const, amount: { amount: 45, currency: "PEN" as const } }, soldOut: false });
const cards = (count: number) => Array.from({ length: count }, (_, index) => card(index));
const vestidos = { id: "00000000-0000-4000-8000-0000000000a1", name: "Vestidos", count: 6 };
const blusas = { id: "00000000-0000-4000-8000-0000000000a2", name: "Blusas", count: 5 };
const content = { announcement: "Envíos gratis", hero: { url: "https://cdn.example/hero.webp", alt: "Colección" }, chatPhone: "51987654321", homeSections: true };
const useRosa = (read: Awaited<ReturnType<typeof storefrontContent.read>> | Promise<never> = { kind: "loaded", content }) => {
  vi.spyOn(catalogBrowse, "storeAppearance").mockResolvedValue({ kind: "custom", appearance: rosa });
  return vi.spyOn(storefrontContent, "read").mockReturnValue(Promise.resolve(read) as never);
};
/** The browse stub asks the loader's capability once, as the use case does, and answers with `sections` only when it said yes. */
const browsing = (extra: object, sections: object | null = null) => {
  const wanted: boolean[] = [];
  const browse = vi.spyOn(catalogBrowse, "browse").mockImplementation(async (_input, _store, wants) => {
    const yes = await wants?.();
    wanted.push(yes === true);
    return ok(page({ categories: [vestidos, blusas], ...extra, sections: yes ? sections : null }) as never);
  });
  return { browse, wanted };
};
type Loaded = { data: { items: unknown[]; all: boolean; content: unknown; front: { kind: string; sectionsHome?: boolean; sections: { newest: unknown[] } | null } } };
const sectionsOf = () => [{ category: vestidos, items: cards(4) }, { category: blusas, items: cards(4) }];

test("passes content and sections to a layout that renders content on the bare address and sends only the 8 Nuevo ingreso cards", async () => {
  useRosa();
  const { wanted } = browsing({ items: cards(24) }, sectionsOf());
  const loaded = await loader(args({})) as unknown as Loaded;
  expect(wanted).toEqual([true]);
  expect(loaded.data.items).toHaveLength(8);
  expect(loaded.data.front).toMatchObject({ kind: "front", sections: { sections: [{ category: vestidos }, { category: blusas }] } });
  expect(loaded.data.front.sections?.newest).toHaveLength(8);
  expect(loaded.data.content).toEqual({ announcement: "Envíos gratis", hero: content.hero, chat: { phone: "51987654321", storeUrl: "http://fantasio.localhost:3000/" } });
  expect(bindRequestOperation).toHaveBeenCalledWith(expect.objectContaining({ storefrontContent: "loaded", homeView: "sections" }));
});

test("passes no content to a public theme's layout even when the store has content, and never waits for the content read", async () => {
  const read = useRosa(new Promise<never>(() => undefined));
  vi.spyOn(catalogBrowse, "storeAppearance").mockResolvedValue({ kind: "custom", appearance: noche });
  const { wanted } = browsing({ items: cards(24) }, sectionsOf());
  const loaded = await loader(args({})) as unknown as Loaded;
  expect(read).toHaveBeenCalledOnce();
  expect(wanted).toEqual([false]);
  expect(loaded.data.content).toBeNull();
  expect(loaded.data.items).toHaveLength(24);
});

test("asks for no sections on a search, a category, a page or vista=todos and passes vista=todos to the browse", async () => {
  useRosa();
  const { browse, wanted } = browsing({ items: cards(24) }, sectionsOf());
  for (const search of ["?q=polo", `?categoria=${polos}`, "?page=2", "?vista=todos"]) await loader(args({}, search));
  expect(wanted).toEqual([false, false, false, false]);
  expect(browse.mock.calls[3][0]).toMatchObject({ all: true });
  // A search or a category replaces `vista`, as their addresses drop it.
  await loader(args({}, `?vista=todos&categoria=${polos}`));
  await loader(args({}, "?vista=todos&q=polo"));
  expect(browse.mock.calls[4][0]).toMatchObject({ all: false });
  expect(browse.mock.calls[5][0]).toMatchObject({ all: false });
  const view = await loader(args({}, "?vista=todos")) as unknown as Loaded;
  expect(view.data).toMatchObject({ all: true, front: { kind: "listing", sectionsHome: true } });
  expect(view.data.items).toHaveLength(24);
  const search = await loader(args({}, "?vista=todos&q=polo")) as unknown as Loaded;
  expect(search.data.all).toBe(false);
  // A search keeps today's row; a category page and a later page keep the sections target.
  for (const address of ["?q=polo", `?categoria=${polos}&q=polo`]) expect(((await loader(args({}, address))) as unknown as Loaded).data.front, address).toEqual({ kind: "listing", sectionsHome: false });
  for (const address of [`?categoria=${polos}`, "?page=2"]) expect(((await loader(args({}, address))) as unknown as Loaded).data.front, address).toEqual({ kind: "listing", sectionsHome: true });
});

test("renders the grid when the sections read fails and the store without content when the content read fails", async () => {
  useRosa();
  browsing({ items: cards(24) }, null);
  const grid = await loader(args({})) as unknown as Loaded;
  expect(grid.data.front).toEqual({ kind: "front", sections: null });
  expect(grid.data.items).toHaveLength(24);
  expect(bindRequestOperation).toHaveBeenCalledWith(expect.objectContaining({ homeView: "grid" }));
  useRosa({ kind: "failed" });
  const bare = await loader(args({})) as unknown as Loaded;
  expect(bare.data).toMatchObject({ content: null, front: { kind: "front", sections: null } });
  expect(bindRequestOperation).toHaveBeenCalledWith(expect.objectContaining({ storefrontContent: "failed" }));
});

test("reports storefrontContent none when the store has no content", async () => {
  useRosa({ kind: "none" });
  browsing({ items: cards(3) });
  expect(await loader(args({}))).toMatchObject({ data: { content: null } });
  expect(bindRequestOperation).toHaveBeenCalledWith(expect.objectContaining({ storefrontContent: "none" }));
});

test("preloads the hero image with high priority only on the front with a hero", () => {
  const hero = { url: "https://cdn.example/hero.webp", alt: "Colección" };
  const preload = [{ tagName: "link", rel: "preload", as: "image", href: hero.url, fetchPriority: "high" }];
  const front = { kind: "front", sections: null };
  expect(meta({ data: { storeName: "Moda", front, content: { hero } } } as never)).toEqual(expect.arrayContaining(preload));
  expect(meta({ data: { storeName: "Moda", front: { kind: "listing" }, content: { hero } } } as never)).not.toEqual(expect.arrayContaining(preload));
  expect(meta({ data: { storeName: "Moda", front, content: { hero: null } } } as never)).toHaveLength(2);
  expect(meta({ data: { storeName: "Moda", front, content: null } } as never)).toHaveLength(2);
});

test("a product page shows payment names only for a found product of a layout that shows them", async () => {
  const names = [{ kind: "wallet" as const, provider: "Yape" }];
  useRosa();
  const read = vi.spyOn(storefrontContent, "paymentMethodNames").mockResolvedValue(names);
  const getProduct = vi.spyOn(catalogBrowse, "getProduct").mockResolvedValue(ok({ kind: "found", storeName: "Moda Lucía", product: { id: productId, name: "Polo" } as never }));
  expect(await productLoader(args({ productId }))).toMatchObject({ data: { paymentMethods: names, content: { chat: { phone: "51987654321" } } } });
  // Not found: the line never appears, and the announcement and chat still do.
  getProduct.mockResolvedValue(ok({ kind: "unavailable", storeName: "Moda Lucía" }));
  expect(await productLoader(args({ productId }))).toMatchObject({ data: { paymentMethods: null, content: { announcement: "Envíos gratis" } }, init: { status: 404 } });
  // A public theme reads no names and shows no content.
  read.mockClear();
  vi.spyOn(catalogBrowse, "storeAppearance").mockResolvedValue({ kind: "custom", appearance: noche });
  getProduct.mockResolvedValue(ok({ kind: "found", storeName: "Moda Lucía", product: { id: productId, name: "Polo" } as never }));
  expect(await productLoader(args({ productId }))).toMatchObject({ data: { paymentMethods: null, content: null } });
  expect(read).not.toHaveBeenCalled();
});

test("the unavailable product page never waits for the payment names", async () => {
  useRosa();
  vi.spyOn(storefrontContent, "paymentMethodNames").mockReturnValue(new Promise(() => undefined));
  vi.spyOn(catalogBrowse, "getProduct").mockResolvedValue(ok({ kind: "unavailable", storeName: "Moda Lucía" }));
  expect(await productLoader(args({ productId }))).toMatchObject({ data: { paymentMethods: null }, init: { status: 404 } });
});
