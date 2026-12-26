# Light product photos: technical design

**Status:** design closed, pending implementation. Based on `docs/drafts/fotos-de-productos-livianas-en-todas-las.md`. Base: `9aec1acef`, which includes the full-screen in-store sale.

## 1. Technical goal

Core answers, for every product photo, an address that asks Cloudflare for the photo at one of two sizes, instead of the address of the original. The addresses are built from the storage key already saved, with no new data, process or library. The web falls back to the original when a sized photo fails, and opens the original when a photo is enlarged. Everything that reads the bytes of a photo keeps reading the original from storage.

```text
Image.storageKey ─ core ─┬─ small    /cdn-cgi/image/width=400,…/<key>   lists, cart, checkout, orders, sale, app
                         ├─ large    /cdn-cgi/image/width=1200,…/<key>  main photo of the public product page
                         └─ original /<key>                             enlarged photo, assistants, image API, everything else
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Sizes | `small` = `width=400`, `large` = `width=1200`. Exact options, always in this order: `width=<n>,fit=scale-down,format=auto,onerror=redirect`. There is one place that writes them, because each photo and size pair counts against the monthly limit. |
| What «up to 400 px» limits | The width. A tall photo keeps its proportion and may be higher than 400 px. Nothing is cropped and nothing is enlarged. |
| Who builds the address | The storage adapter in core decides and answers it, with the pure function of section 6. Use cases ask for `small` or `large` and never see the address syntax. |
| Activation | None: no variable and nothing to set in Coolify (founder, 2026-12-26). Merging and deploying activates the sizes, because Cloudflare already resizes. |
| Development and tests | One condition, inside the adapter's `getSizedUrl`: when `NODE_ENV` is not `production` it returns the original address. There is no other environment or host check in core, web or mobile. |
| Resize error or monthly limit reached | `onerror=redirect` makes Cloudflare send the client to the original. It covers the web and the installed app. |
| Cloudflare option turned off | It has to stay on. While it is off, Cloudflare answers 404: the web retries once with the original and the installed app shows no product photos until it is turned on again. `docs/images.md` carries this warning. |
| How the web gets the original | A pure function, `originalPhotoUrl(url)`, removes the resize segment from an address core built and returns any other address unchanged. No response gains a field, so the shared contracts do not change. |
| Public product page | Its loader is only read by the web, so each photo becomes `{ smallUrl, largeUrl }` in place of one address. |
| Seller's product page (web) and product screens (app) | Small. The biggest web tile is a 2×2 cell of a narrow grid and the biggest app photo is 144 dp. The web viewer opens the original. «Ficha del producto» in the definition is read as the public product page. |
| Photo just uploaded in a form | Shows the original until the product is read again: `POST /api/images` also serves logos, receipts and QR codes, so its answer stays as it is. |
| Payment QR, receipts, logo, store hero | Unchanged: they keep the original address. |
| Assistants (MCP) | They keep receiving the original address, since a model reads the photo. When one creates or edits a product and sends a sized address copied from the store page, it is taken back to the original first, so the full photo is imported and recorded, and the photo a product already has is recognized instead of imported again. |
| Existing carts | A cart saved in the browser keeps its old address, which still works, until the cart is refreshed from core. No migration. |
| Mobile app | No code change and no new APK. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `ImageStorage` port, `getImage`, `getImages` | `apps/core/src/shared/images/application/images.ts` | `getUrl(key)` gives the original; `getImages` resolves many ids with one query |
| Storage adapter | `apps/core/src/shared/images/infrastructure/r2-image-storage.ts` | Joins `R2_PUBLIC_BASE_URL` (path prefix allowed) and the key |
| Adapter construction | `shared/images/index.ts`, `features/products/composition.ts`, `app.ts` | Three copies of the same environment reading |
| Photos of products | `features/products/composition.ts` `resolveListImages`, `listImages` | Single source for the product list and detail, catalog cards, public product page, cart, checkout, order lines, app picker and in-store sale |
| Public product | `features/products/domain/catalog-product.ts` `photoUrls`, `application/catalog-products.ts` `findCatalogProduct` | One address per photo |
| Gallery and lightbox | `apps/core/app/components/catalog-gallery.tsx` | The same address for the large photo, the thumbnail and the lightbox |
| Web components that draw product photos | `catalog-sections.tsx` `CatalogProductImage`, `rosa-blocks.tsx`, `store-appearance/presentation/product-thumbnail.tsx`, and in `products/presentation/`: `product-photos-field.tsx`, `price-stock-card.tsx`, `variant-panel.tsx`, `variant-photo-chooser.tsx`, `product-read-view.tsx` | Some show the initial when the address fails; others show a broken image |
| Seller's viewer | `products/presentation/product-photo-viewer.tsx` with `RetryableImage` | Draws the address of the detail |
| App | `apps/mobile/src/features/products`, `apps/mobile/src/features/orders` | Draws the addresses core sends; there is no enlarged product photo |
| In-store sale | `app/routes/in-store-sale-variants.ts` `photosOf`, `in-store-sales/presentation/product-photo.tsx` | The route takes the catalog's and the scanned variant's photos from `products.resolveListImages`; `ProductPhoto` draws them in `sale-catalog.tsx` (cards) and `sale-lines.tsx` (48×56 px), with the initial when the address fails |
| Photos an assistant sends in an edit | `assistants/application/edit-product-by-assistant.ts`, `assistants/domain/photo-entries.ts` `resolvePhotoEntries` | A link is a photo of the product when it equals its source link or its original address, exactly |
| AI reading | `readImageBytes` in products, tagging and orders | Reads the object from storage, not the public address |

Measured on 2026-12-26 with three Kira Store photos (originals 1.09, 1.32 and 1.67 MB, not cached by Cloudflare):

| Request | Result |
| --- | --- |
| 400 px | 8 to 14 KB, as AVIF, WebP or, for a client that announces neither, JPEG |
| 1200 px, client with AVIF | 55 to 143 KB |
| 1200 px, WebP only | 631 to 994 KB; with neither format, the original PNG |
| 400 px of a key that does not exist | 307 to the original address (`cf-resized: err=9404`) |
| Same path on the development bucket (`r2.dev`) | 404, the answer of a host that does not resize |

Cloudflare's free plan allows 5,000 unique transformations a month. Each photo and size pair counts once a month, whatever its format. Past the limit, those already cached keep being served and new ones fail with error 9422, which `onerror` turns into the original ([pricing](https://developers.cloudflare.com/images/pricing/)).

## 4. Gaps this design closes

1. The adapter knows only the original address.
2. Products resolve a single address per photo, used for both cards and the large photo.
3. The lightbox and the seller's viewer draw the address they receive, which would now be a reduced photo.
4. No web component tries another address when a photo fails.
5. A sized address copied from the store page does not equal the original, so an assistant's edit would import it as a new photo.

## 5. Use cases

No new use case. Changes:

**`getImages` (shared/images).** Same input, errors and single query. Each resolved image carries its three addresses. `url` stays the original, so receipts and QR codes do not change.

```ts
export type PhotoSize = "small" | "large";
export type ImageUrl = Readonly<{ id: string; url: string; smallUrl: string; largeUrl: string }>;

export interface ImageStorage {
  getUrl(key: string): Promise<Result<string>>;                        // the original, unchanged
  getSizedUrl(key: string, size: PhotoSize): Promise<Result<string>>;  // the original outside production
}
```

`getImage`, `uploadImage`, `publicImageUrl` and `readImageBytes` do not change.

**`resolveListImages` (products composition).** Maps `url` to `smallUrl`. Product list and detail, catalog cards, preview cards, cart, checkout, order lines, picker and the in-store sale become small with no change of their own.

**`editProductByAssistant` (assistants).** The entries go through the inverse function before they are resolved, with no other logic: `resolvePhotoEntries(input.photos.entries.map(originalPhotoUrl), current.photos)`. The domain function does not change.

**`createProductByAssistant` (assistants).** Each link goes through the same function before it is parsed, after trimming: `parsePhotoLink(originalPhotoUrl(text.trim()))`. The original is what gets imported and saved as the source link, so a later edit recognizes it. The key fingerprint keeps using the input as sent.

**`findCatalogProduct` (products).** Its image dependency also gives `largeUrl`, through its own composition function. `ListImage` stays `{ id, url }`, so nothing extra can reach the JSON the app reads. A photo that does not resolve is still dropped and reported.

## 6. Domain and typing

| Type | Reason |
| --- | --- |
| `PhotoSize` | Closes the set to two sizes; no existing type names them |
| `CatalogPhoto = Readonly<{ smallUrl: string; largeUrl: string }>` | The public page draws two sizes of the same photo. `CatalogProduct.photoUrls: readonly string[]` becomes `photos: readonly CatalogPhoto[]`; `photoIndex` keeps its meaning over `photos` |

`apps/core/src/shared/images/application/photo-address.ts` is new, pure and free of server imports, so the browser can use it. It holds both directions of the address, so they cannot drift apart:

```ts
export const photoWidths: Readonly<Record<PhotoSize, number>>;               // 400 and 1200
export function sizedPhotoUrl(originalUrl: string, size: PhotoSize): string; // <origin>/cdn-cgi/image/<options><path>
export function originalPhotoUrl(url: string): string;                       // the inverse; any other text comes back unchanged
```

**Why it sits in `application/` and not in the adapter.** The browser needs the inverse function, and the adapter file imports the storage SDK and the server logger, which cannot reach the browser. Presentation and another feature's use case may import application code but not infrastructure, and two copies in two layers could drift apart. The file has no provider name, input or output, so the layer rules hold; the adapter alone decides when the sized address is used.

`originalPhotoUrl` removes only the two exact segments `sizedPhotoUrl` writes. A photo link from another site that also resizes with Cloudflare comes back unchanged, so an assistant's link keeps matching the source link that was saved.

`sizedPhotoUrl` puts the resize segment right after the origin and keeps the path prefix of `R2_PUBLIC_BASE_URL` and the encoded key after it.

## 8. Contracts between applications

No schema in `shared/contracts` changes. Only the value of these existing address fields does, from original to small:

| Response | Field |
| --- | --- |
| `GET /api/products` | `items[].image.url` |
| `GET /api/products/:id`, and the answers of the writes that return the detail | `product.photos[].url` |
| `GET /api/orders/:id/item-photos` | `photos[].url` |
| Variant picker (`view=picker`) | `photoUrl` |
| Public checkout | `items[].imageUrl` |

`POST /api/images` and `GET /api/images/:id` keep the original.

## 9. Web presentation

- **`ProductImage`**, new in `shared/images/presentation/product-image.tsx`: an `<img>` that, when its address fails, tries `originalPhotoUrl(url)` once if it is different, and calls `onFailed` only when that fails too. It covers a failure that happens before React attaches its handlers (server-rendered pages) and starts again when the address changes. `onSettled` fires on load or on the final failure.
- The components listed in section 3 draw product photos with it and keep their own look, loading priority and initial. The ones with no failure state only gain the second attempt.
- **Gallery:** large photos use `largeUrl`, thumbnails `smallUrl` and the lightbox `originalPhotoUrl(largeUrl)`. Thumbnails still wait for the main photo and still open the lightbox: only their addresses change. The comment that says they share the original's address is corrected.
- **Adding to the cart** from the product page saves the `smallUrl` of the variant's photo.
- **Seller's viewer:** `product-photos-field.tsx` passes `originalPhotoUrl(photo.url)`.
- **In-store sale:** its data becomes small through `resolveListImages`, with no change in the route or its schemas. `ProductPhoto` draws with `ProductImage` in place of its own `<img>`, its ref and its effect, and keeps the frame and the initial.

## 12. Code organization

| File (under `apps/core/`) | Change |
| --- | --- |
| `src/shared/images/application/photo-address.ts` | New (section 6) |
| `src/shared/images/application/images.ts` | `getSizedUrl` in the port; three addresses in `getImages` |
| `src/shared/images/infrastructure/r2-image-storage.ts` | `getSizedUrl` with the only `NODE_ENV` condition of this design, and one `r2ImageStorageFromEnvironment()` that replaces the three copies |
| `src/shared/images/index.ts`, `src/app.ts` | Use that function |
| `src/shared/images/presentation/product-image.tsx` | New (section 9) |
| `src/features/products/composition.ts` | Small addresses for lists; small and large for the public product |
| `src/features/products/application/catalog-products.ts`, `domain/catalog-product.ts` | `photos` in place of `photoUrls` |
| `app/components/catalog-gallery.tsx`, `catalog-sections.tsx`, the six `app/storefront/layouts/*/product.tsx`, `rosa/rosa-blocks.tsx`, `app/storefront/use-product-purchase.ts`, `storefront-fixtures.ts` | Sizes and fallback |
| `src/features/store-appearance/presentation/product-thumbnail.tsx` and the five `src/features/products/presentation/` files of section 3 | Fallback; original in the viewer |
| `src/features/in-store-sales/presentation/product-photo.tsx` | Fallback |
| `src/features/assistants/application/edit-product-by-assistant.ts` | One call to `originalPhotoUrl` over the entries |
| `src/features/assistants/application/create-product-by-assistant.ts` | `originalPhotoUrl` over each trimmed link |

Naming: types, fields and functions carry no provider name. The path syntax lives only in `photo-address.ts`.

## 13. Observability

No new event. A wrong storage configuration is still logged as `image_storage_configuration_invalid`, and unresolved photos as `product_list_images_unavailable`. Core does not see the failure of an address the client loads; the use of the monthly limit is read in the Cloudflare dashboard, under Images → Transformations.

## 14. Tests

**Unit, `photo-address`**
- `test("a small photo address asks for 400 px and a large one for 1200 px, never enlarging and redirecting to the original on error")`
- `test("the resize segment goes before the path prefix of the public base and keeps the encoded key")`
- `test("the original address comes back from a small and from a large one")`
- `test("an address that core did not resize comes back unchanged, one resized by another site included")`

**Unit, storage adapter and `getImages`**
- `test("in production, small and large are the exact resize addresses of the key and the original stays plain")`
- `test("outside production, small and large are the original address")`
- `test("without a public base, a sized address answers the same configuration error as the original")`
- `test("several images resolve their three addresses with one lookup")`

**Unit, which size each consumer picks** (a fake storage answers three different addresses; `products/composition.test.ts` replaces the storage and the image repository)
- `test("the shared photo lookup of lists, orders, cart, checkout, picker and in-store sale gives the small address")`
- `test("the product detail gives the small address of every photo")`
- `test("the catalog product gives each photo small and large in saved order and drops one that cannot be resolved")`
- `test("the public address used for assistants, receipts and payment images is the original")`

**Unit, assistants**
- `test("a sized address of a photo the product has is that photo and downloads nothing")`
- `test("a sized address in a new product imports and records the original")`

**Component, web**
- `test("a photo whose small address fails shows the original")`
- `test("a photo that failed before hydration shows the original")`
- `test("when the original fails too, the product shows its initial")`
- `test("a photo that is already the original is not requested twice")`
- `test("the gallery shows the large size, its thumbnails the small one and the lightbox the original")`
- `test("adding to the cart saves the small photo of the chosen variant")`
- `test("the seller's photo viewer opens the original")`
- `test("a sale card and a sale line whose small photo fails show the original, and the initial when it fails too")`

**Core integration and E2E:** no new titles. They do not run in production mode, so they keep the original addresses they expect today, which proves that response shapes and flows do not change. Integration does not set `NODE_ENV=production`, because the catalog configuration would then also demand an `https` address.

**Manual checks**
- **Rotation, before the merge:** see Final verification in section 16.
- **Cloudflare not resizing, before the merge:** in a working copy, and without committing it, remove the `NODE_ENV` condition and run core against the development bucket. That host answers 404 to the resize path, so the public catalog, the product page, the product list and the in-store sale must show the originals.
- **Installed app on the Android emulator, after the deploy:** the product list, product, order and picker show their photos.

## 15. Limits and checks during implementation

- **Out:** own copies, more sizes, `srcset`, deleting unused photos, upload limits, what a gallery thumbnail does when tapped, and any change in the mobile app.
- **Monthly limit:** 5,000 pairs cover about 2,500 photos seen in both sizes in a month. Past it, new photos weigh what they weigh today; nothing breaks and nothing is charged on the free plan.
- **Large size without AVIF:** it barely shrinks PNG photos, as measured in section 3. The format is left to Cloudflare, as the definition asks.
- **Rotation** is not proven here. Cloudflare documents that it applies the embedded orientation before filtering metadata ([features](https://developers.cloudflare.com/images/optimization/features/)). The 37 photos the public pages of Kira Store and Fantastidog show were read on 2026-12-26 and none carries an orientation other than 1. Merging activates the sizes, so the check of section 16 has to pass before the merge; if it fails, the task stops and reports it.
- **Leftover uses of `photoUrls`:** the assistants have a field with that name for the links they receive; it is another concept and is not renamed.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1
```

1 task, and it cannot be fewer. It is not split because the address, the products read and the web components form one flow over the same folders, at an expected 700 to 900 lines with tests, and a server-only part would ship reduced photos in the lightbox and the viewer. Nothing would run in parallel.

### T1. Serve product photos in two sizes with the original as fallback

**Scope:** sections 5 to 9 and 12; the tests of section 14; permanent documentation: `docs/images.md` (decision, two sizes, free limit, how the option is turned on in Cloudflare, that development uses the original, and the warning that turning the option off leaves the installed app without product photos until it is on again while the web falls back; it replaces «no variants» and its accepted cost), `docs/public-catalog.md` (gallery loading and product page weight), and `docs/products.md`, `docs/checkout.md`, `docs/cash-register.md` and `docs/assistants.md` where they describe the photo served or the links an assistant sends.

**Out of scope:** what section 15 leaves out; new environment variables; `apps/mobile`.

**Acceptance criteria:**
1. In production, with base `https://img.example.test`, the small address of a photo is `https://img.example.test/cdn-cgi/image/width=400,fit=scale-down,format=auto,onerror=redirect/<key>`, and the large one the same with `width=1200`.
2. The public page of a product with two photos asks for 1200 px for the large photos and 400 px for the thumbnails, and its lightbox opens `https://img.example.test/<key>`.
3. The in-store sale, product list, catalog grid, cart, checkout and order lines ask for 400 px. The seller's viewer opens the original.
4. Outside production every address equals today's, through a single condition in the adapter, and the existing suites pass without changing the addresses they expect.
5. When the sized address answers 404, each web screen of criteria 2 and 3 shows the original. When the original fails too, screens that show the initial today still do.
6. Payment QR codes, receipts, logo, hero, assistants and `POST /api/images` answer original addresses.
7. An assistant that edits a product and sends the small or large address of one of its photos keeps that photo, with no download. One that creates a product with a sized address imports and records the original.
8. No schema in `shared/contracts` changes and no environment variable is added.

**Files:** modifies those of section 12, their existing tests, and the documents above; creates `photo-address.ts`, `product-image.tsx` and their tests. Existing tests that change: `r2-image-storage.test.ts`, `images.test.ts`, `products/composition.test.ts`, `catalog-products.test.ts`, `catalog-product.test.ts`, `catalog-gallery.test.tsx`, `use-product-purchase.test.tsx`, `product-thumbnail.test.tsx`, `in-store-sale-screen.test.tsx`, `edit-product-by-assistant.test.ts`, `create-product-by-assistant.test.ts` and the ones that build a `CatalogProduct` with `photoUrls`. Pattern to follow: `src/features/store-appearance/presentation/product-thumbnail.tsx` for the component and `src/shared/images/infrastructure/r2-image-storage.test.ts` for the adapter.

**Tests to leave green:** all of section 14.

**Review:** own, because it touches an external integration and the addresses the installed app reads.

**Depends on:** nothing.

### Final verification

Before the merge:

1. **Rotation.** It needs a photo in the bucket behind `img.yoyos.lat` whose EXIF orientation is not 1.
   - Look again among the photos the public store pages show, reading each file's EXIF orientation, in case a seller uploaded one since.
   - If there is none, ask the founder to add one as a product photo of a test store, from the web, which uploads the file untouched. It is a portrait photo straight from a phone. No agent uploads to the production bucket.
   - Open its original, 400 px and 1200 px addresses in a browser: the three must look upright, and the width-to-height ratio of the drawn image must be the same.
   - If no such photo is available, the merge waits for the founder's decision.
2. **Cloudflare not resizing:** the check of section 14.
3. **Weight before and after** of the photos the in-store sale, public catalog and product page show, on the same Kira Store products: the original address against the sized one each screen will ask for. The results go in the pull request.

After the deploy: the app check of section 14, and one look at the public catalog and the in-store sale.

## 17. Questions decided by the review gate

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| What covers the installed app if the option is turned off in Cloudflare? | Nothing in code: the option stays on, and `docs/images.md` warns about it. The question is void, because there is no switch. | Founder, 2026-12-26 | No extra variable and no conditions spread through the code; errors and the monthly limit are already covered by the redirect | A server switch, `R2_IMAGE_RESIZING_ENABLED`; core checking by itself every few minutes; a second attempt in the app |
| How do development and tests get the original? | One condition in the adapter: `NODE_ENV` other than `production` | Coordinator, from the reviewer's proposal | The adapter already asks the same to require HTTPS, and web and app need no condition | Deciding by host: it misses the test hosts or needs a second term |
| Where is each address proven? | The exact address in the adapter's unit test; the size each consumer picks in unit tests with a fake storage; integration keeps the originals | Coordinator, from the reviewer's proposal | Integration in production mode also demands an `https` catalog address | Integration with sized addresses |
| What if an assistant sends a sized address copied from the store page? | It goes through `originalPhotoUrl`, when creating and when editing | Coordinator, from the reviewer's proposal | Exact comparison would import a reduced copy as a new photo | Accepting the copy; comparing by key in the domain |

The other decisions of the draft were accepted by the gate without changes: the size limits the width; small tiles and original when enlarged on the seller's page, with large only on the public product page; small photos in the app; the original for a photo just uploaded and for assistants; the original deduced on the web with no new response field; and one task with its own review.
