# Light product photos: technical design

**Status:** draft with open questions. Based on `docs/drafts/fotos-de-productos-livianas-en-todas-las.md`. Base: `c514f16ee`; the in-store sale screen was read on the branch of PR 732 (`venta-en-tienda-a-pantalla-completa-cata`).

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
| Who builds the address | The storage adapter in core. Use cases ask for `small` or `large` and never see the address syntax. |
| Switch | New server variable `R2_IMAGE_RESIZING_ENABLED`; only the exact value `true` turns it on. Off or missing: `small` and `large` are the original address, which is today's behavior and what development and tests use. |
| Deployment order | Deploy with the variable missing at any time. Set it to `true` only once Cloudflare resizes (it does since 2026-12-26), and remove it before turning the option off in Cloudflare. |
| Resize error or monthly limit reached | `onerror=redirect` makes Cloudflare send the client to the original. It covers the web and the installed app. |
| Cloudflare option off while the switch is on | Cloudflare answers 404. The web retries once with the original. The installed app cannot (question 1). |
| How the web gets the original | A pure function, `originalPhotoUrl(url)`, removes the resize segment from an address core built and returns any other address unchanged. No response gains a field, so the shared contracts do not change. |
| Public product page | Its loader is only read by the web, so each photo becomes `{ smallUrl, largeUrl }` in place of one address. |
| Seller's product page (web) and product screens (app) | Small. The biggest web tile is a 2×2 cell of a narrow grid and the biggest app photo is 144 dp. The web viewer opens the original. «Ficha del producto» in the definition is read as the public product page. |
| Photo just uploaded in a form | Shows the original until the product is read again: `POST /api/images` also serves logos, receipts and QR codes, so its answer stays as it is. |
| Payment QR, receipts, logo, store hero | Unchanged: they keep the original address. |
| Assistants (MCP) | Unchanged: they receive the original address, since a model reads the photo. |
| Existing carts | A cart saved in the browser keeps its old address, which still works, until the cart is refreshed from core. No migration. |
| Mobile app | No code change and no new APK. |
| `compose.prod.yaml` | Not touched: it describes the previous single Compose application. The variable is set in Coolify on `yoyos-web` and `yoyos-worker`. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `ImageStorage` port, `getImage`, `getImages` | `apps/core/src/shared/images/application/images.ts` | `getUrl(key)` gives the original; `getImages` resolves many ids with one query |
| Storage adapter | `apps/core/src/shared/images/infrastructure/r2-image-storage.ts` | Joins `R2_PUBLIC_BASE_URL` (path prefix allowed) and the key |
| Adapter construction | `shared/images/index.ts`, `features/products/composition.ts`, `app.ts` | Three copies of the same environment reading |
| Photos of products | `features/products/composition.ts` `resolveListImages`, `listImages` | Single source for the product list and detail, catalog cards, public product page, cart, checkout, order lines, app picker and, in PR 732, the in-store sale |
| Public product | `features/products/domain/catalog-product.ts` `photoUrls`, `application/catalog-products.ts` `findCatalogProduct` | One address per photo |
| Gallery and lightbox | `apps/core/app/components/catalog-gallery.tsx` | The same address for the large photo, the thumbnail and the lightbox |
| Web components that draw product photos | `catalog-sections.tsx` `CatalogProductImage`, `rosa-blocks.tsx`, `store-appearance/presentation/product-thumbnail.tsx`, and in `products/presentation/`: `product-photos-field.tsx`, `price-stock-card.tsx`, `variant-panel.tsx`, `variant-photo-chooser.tsx`, `product-read-view.tsx` | Some show the initial when the address fails; others show a broken image |
| Seller's viewer | `products/presentation/product-photo-viewer.tsx` with `RetryableImage` | Draws the address of the detail |
| App | `apps/mobile/src/features/products`, `apps/mobile/src/features/orders` | Draws the addresses core sends; there is no enlarged product photo |
| In-store sale | `app/routes/in-store-sale-variants.ts` | On `main` it has no photos. On PR 732 it uses `products.resolveListImages` and draws them with `in-store-sales/presentation/product-photo.tsx` |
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

## 5. Use cases

No new use case. Changes:

**`getImages` (shared/images).** Same input, errors and single query. Each resolved image carries its three addresses. `url` stays the original, so receipts and QR codes do not change.

```ts
export type PhotoSize = "small" | "large";
export type ImageUrl = Readonly<{ id: string; url: string; smallUrl: string; largeUrl: string }>;

export interface ImageStorage {
  getUrl(key: string): Promise<Result<string>>;                        // the original, unchanged
  getSizedUrl(key: string, size: PhotoSize): Promise<Result<string>>;  // the original when resizing is off
}
```

`getImage`, `uploadImage`, `publicImageUrl` and `readImageBytes` do not change.

**`resolveListImages` (products composition).** Maps `url` to `smallUrl`. Product list and detail, catalog cards, preview cards, cart, checkout, order lines, picker and the in-store sale become small with no change of their own.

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
export function originalPhotoUrl(url: string): string;                       // the inverse; any other address comes back unchanged
```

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
- **In-store sale (PR 732):** its data is already small through `resolveListImages`; `product-photo.tsx` draws with `ProductImage`. If the PR is not in `main` when the task starts, this is done when the branch is updated.

## 12. Code organization

| File (under `apps/core/`) | Change |
| --- | --- |
| `src/shared/images/application/photo-address.ts` | New (section 6) |
| `src/shared/images/application/images.ts` | `getSizedUrl` in the port; three addresses in `getImages` |
| `src/shared/images/infrastructure/r2-image-storage.ts` | `getSizedUrl`, `resizingEnabled` in its config, and one `r2ImageStorageFromEnvironment()` that replaces the three copies |
| `src/shared/images/index.ts`, `src/app.ts` | Use that function |
| `src/shared/images/presentation/product-image.tsx` | New (section 9) |
| `src/features/products/composition.ts` | Small addresses for lists; small and large for the public product |
| `src/features/products/application/catalog-products.ts`, `domain/catalog-product.ts` | `photos` in place of `photoUrls` |
| `app/components/catalog-gallery.tsx`, `catalog-sections.tsx`, the six `app/storefront/layouts/*/product.tsx`, `rosa/rosa-blocks.tsx`, `app/storefront/use-product-purchase.ts`, `storefront-fixtures.ts` | Sizes and fallback |
| `src/features/store-appearance/presentation/product-thumbnail.tsx` and the five `src/features/products/presentation/` files of section 3 | Fallback; original in the viewer |
| `.env.example` | The variable, commented and off |

Naming: types, fields and functions carry no provider name. The path syntax lives only in `photo-address.ts`, and the variable follows the `R2_` prefix of its adapter.

## 13. Observability

No new event. A wrong storage configuration is still logged as `image_storage_configuration_invalid`, and unresolved photos as `product_list_images_unavailable`. Core does not see the failure of an address the client loads; the use of the monthly limit is read in the Cloudflare dashboard, under Images → Transformations.

## 14. Tests

**Unit, `photo-address`**
- `test("a small photo address asks for 400 px and a large one for 1200 px, never enlarging and redirecting to the original on error")`
- `test("the resize segment goes before the path prefix of the public base and keeps the encoded key")`
- `test("the original address comes back from a small and from a large one")`
- `test("an address that core did not resize comes back unchanged")`

**Unit, storage adapter and `getImages`**
- `test("with resizing off or not exactly true, small and large are the original address")`
- `test("with resizing on, the original address stays the plain one")`
- `test("several images resolve their three addresses with one lookup")`

**Unit, products**
- `test("the catalog product gives each photo small and large in saved order and drops one that cannot be resolved")`

**Component, web**
- `test("a photo whose small address fails shows the original")`
- `test("a photo that failed before hydration shows the original")`
- `test("when the original fails too, the product shows its initial")`
- `test("a photo that is already the original is not requested twice")`
- `test("the gallery shows the large size, its thumbnails the small one and the lightbox the original")`
- `test("adding to the cart saves the small photo of the chosen variant")`
- `test("the seller's photo viewer opens the original")`

**Core integration, with resizing on**
- `test("the product list, product detail, order photos, picker, catalog cards, cart and checkout answer small addresses in their current shape")`
- `test("receipts, payment QR codes, the store logo and the image API answer original addresses")`
- `test("the assistant's product answer carries original addresses")`

No new E2E: the suites run with resizing off, which proves that today's behavior does not change.

**Manual checks**
- Option off, for real: run core locally against the development bucket with `R2_IMAGE_RESIZING_ENABLED=true`. That host answers 404 to the resize path, so the catalog, the product page and the in-store sale must show the originals.
- Against the real host, compare a photo taken upright with a phone, whose rotation is stored as metadata, in small, large and original: same orientation and no crop.
- Installed app on the Android emulator, against a core with resizing on: product list, product, order and picker show their photos.

## 15. Limits and checks during implementation

- **Out:** own copies, more sizes, `srcset`, deleting unused photos, upload limits, what a gallery thumbnail does when tapped, and any change in the mobile app.
- **Monthly limit:** 5,000 pairs cover about 2,500 photos seen in both sizes in a month. Past it, new photos weigh what they weigh today; nothing breaks and nothing is charged on the free plan.
- **Large size without AVIF:** it barely shrinks PNG photos, as measured in section 3. The format is left to Cloudflare, as the definition asks.
- **Rotation** was not verified here: the measured photos carry no rotation metadata. If the manual check fails, the task stops and reports it before the switch is turned on.
- **Leftover uses of `photoUrls`:** the assistants have a field with that name for the links they receive; it is another concept and is not renamed.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1
```

1 task, and it cannot be fewer. It is not split because the address, the products read and the web components form one flow over the same folders, at an expected 700 to 900 lines with tests, and a server-only part would ship reduced photos in the lightbox and the viewer. Nothing would run in parallel.

### T1. Serve product photos in two sizes with the original as fallback

**Scope:** sections 5 to 9 and 12; the tests of section 14; PR 732's photo component when it is in the branch; permanent documentation: `docs/images.md` (decision, two sizes, free limit, how to turn it on and off in Cloudflare and in the environment, replacing «no variants» and its accepted cost), `docs/public-catalog.md` (gallery loading and product page weight), `docs/products.md` and `docs/checkout.md` where they describe the photo served, and `README.md` if it lists the variable.

**Out of scope:** section 15; setting the variable in production; `apps/mobile`; `compose.prod.yaml`.

**Acceptance criteria:**
1. With `R2_IMAGE_RESIZING_ENABLED=true` and base `https://img.example.test`, a product with two photos answers in `GET /api/products` the address `https://img.example.test/cdn-cgi/image/width=400,fit=scale-down,format=auto,onerror=redirect/<key>`, in the same JSON shape as before.
2. The public page of that product asks for 1200 px for the large photos and 400 px for the thumbnails, and its lightbox opens `https://img.example.test/<key>`.
3. The in-store sale, product list, catalog grid, cart, checkout and order lines ask for 400 px. The seller's viewer opens the original.
4. With the variable missing, every address equals today's and the existing suites pass without changing the addresses they expect.
5. When the sized address answers 404, each web screen of criteria 2 and 3 shows the original. When the original fails too, screens that show the initial today still do.
6. Payment QR codes, receipts, logo, hero, assistants and `POST /api/images` answer original addresses.
7. No schema in `shared/contracts` changes.

**Files:** modifies those of section 12, their existing tests, and the documents above; creates `photo-address.ts`, `product-image.tsx` and their tests. Pattern to follow: `src/features/store-appearance/presentation/product-thumbnail.tsx` for the component and `src/shared/images/infrastructure/r2-image-storage.test.ts` for the adapter.

**Tests to leave green:** all of section 14.

**Review:** own, because it touches an external integration and the addresses the installed app reads.

**Depends on:** nothing. PR 732 does not block it.

### Final verification

- The three manual checks of section 14.
- Photo weight before and after in the in-store sale, public catalog and product page, on the same Kira Store products, stating whether resizing was on when measured. The results go in the pull request.
- After the deploy, someone with access to Coolify sets `R2_IMAGE_RESIZING_ENABLED=true` on `yoyos-web` and `yoyos-worker` and redeploys. Until then the photos weigh the same as today.

## 17. Open items and questions

Questions (answer with the option number):

1. If someone turns the option off in Cloudflare while the switch is on, the installed app gets 404 and shows no product photos, because it has no second attempt. What covers that case?
   (1) The switch: it is removed before turning the option off, and `docs/images.md` says so. Recommended: no extra moving part, and errors and the monthly limit are already covered by the redirect. An accidental shutdown leaves the app without product photos until the switch is removed; the web still shows them.
   (2) Core checks by itself every few minutes whether Cloudflare resizes and returns to the originals when it does not. It covers the app without anyone acting, but adds a periodic network request, state in each process and a known photo to test with.
   (3) A second attempt in the app as well. It protects only phones that install a new APK and adds a mobile task.

Decided unless objected:

- A server switch, `R2_IMAGE_RESIZING_ENABLED`, off by default. Merging alone changes nothing: it has to be set in Coolify.
- «Up to 400 px» and «up to 1200 px» limit the width, as in the test already made.
- The seller's product page uses the small size in its tiles and the original when a photo is enlarged; the large size is only for the public product page.
- In the app, the product screens also receive the small size.
- A photo just uploaded shows the original until the product is read again.
- Assistants keep receiving the original address.
- The web deduces the original from the sized address, so no response gains a field.
- One task with its own review.
