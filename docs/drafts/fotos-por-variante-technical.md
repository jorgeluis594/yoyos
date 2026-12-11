# Photo per variant chosen from the product's photos: technical design

**Status:** design closed, pending implementation. The architecture review gate approved it in round 2 (design and performance, 2026-12-11); the round-2 suggestions are applied and its decisions are in [17](#17-questions-decided-by-the-review-gate). Based on `docs/drafts/fotos-por-variante.md` (closed at `dde7b3c4`). Base: branch `jorgeluis594/fotos-por-variante-picker-en-el-formular` at `4f33004d` (open PR #545), which already merged `origin/main` at `e19c576f`, PR #546 (AI assistant product writes) included. The branch carries photos per option value and the web variant modal; this design removes the first, keeps the second and adds one chosen photo per variant. «Base state» below means the content of a file at `git merge-base origin/main HEAD` (`e19c576f` when this was written): `main` with PR #546, so restoring a file keeps the assistant code.

## 1. Technical goal

Core stores, per variant, the identifier of one of its product's photos or none, and accepts it in the same create and save as the rest of the product, all or nothing. A save that removes a photo from the product clears it from every variant that pointed to it in the same transaction. Web and mobile choose the photo from the variants table's selection bar and send only changed choices. The public catalog product page jumps the large photo to the chosen photo of the first matching active variant; cart and checkout show the variant's photo, else the primary. Everything built on this branch for photos per option value is deleted, and the product photo limit goes from 8 to 12.

```text
seller form (web | mobile)
  «Fotos» field (PhotoField, existing) ── POST /api/images (existing)
  variants table: Elegir foto → EditorRow.photoId (pending)
  Guardar → POST/PUT /api/products { photoIds?, variants[].photoId?, newVariants[].photoId? }
core products
  createProduct / saveProduct ── under Product row lock ──> ProductPhoto (existing) + ProductVariant.photoId (new column)
  getProduct ──> variants[].photoId
catalog
  findCatalogProduct ──> CatalogVariant.photoIndex ──> galleryJumpTarget(selection) ──> CatalogGallery jumpTo
  cart refresh (findOfferedVariants) / checkout (findVariantPhotos) ──> variant photo ?? primary
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Storage | Nullable column `ProductVariant.photoId` (UUID), composite foreign key `(companyId, photoId)` to `Image` with `ON DELETE RESTRICT`, index `(companyId, photoId)`. No new table: the choice is an attribute of the variant (zero or one), not a concept with its own identity. |
| Membership rule | «The photo is one of the product's photos» is a domain rule checked under the product row lock on every create and save, from every client (form, mobile, AI assistant). There is no foreign key to `ProductPhoto`: the repository rewrites a product's photos with one `DELETE` plus one `INSERT`, so a key to those rows would fire on every photo save. |
| Stray stored choice | A stored `photoId` outside the product's photo list makes the aggregate read `INVALID_STORED_DATA`, as any other broken stored invariant of the product. Reason: the only writers are `createProduct` and `saveProduct` under the lock, so a stray value means a bug that must surface; treating it as `null` in the aggregate would hide it while the cart and checkout readers, which read the column directly, keep showing the stray image. Repair is a one-row `UPDATE` by an operator. |
| Removal clears choices | When a save's final photo list no longer has a photo, `planProductSave` sets `photoId = null` on every stored variant that pointed to it and was not given a new choice in the same request. No database cascade. |
| Contract | Changed in place, no versioning (no production data). Requests: `variants[].photoId?: uuid \| null` on save (omitted = untouched, `null` = none, id = that photo), `newVariants[].photoId?: uuid` on create and save (omitted = none). Response: `variants[].photoId: uuid \| null`, always present. `updateVariantRequestSchema` does not change: the web modal and the mobile inline editor never save a photo. |
| Rejection | A sent `photoId` that is not in the product's photo list after the save is `PHOTO_NOT_FOUND` with `scope: "variant"` (`variantId`) or `scope: "newVariant"` (`index`) and `field: "photoId"`. No new reason, scope or code. |
| Photo removed in the same form | Resolved by the client: a row's effective choice is its choice when that photo is among the photos the save keeps, else none. A saved row is sent for its photo only when the seller changed its choice and the effective choice differs from the saved one; a saved choice the seller did not touch is never sent, and core clears it when its photo leaves. Core never receives a choice pointing to a photo the same request removes, so its rejection only fires for photos removed elsewhere. |
| `structureVersion` | Chosen photo changes never raise it, like product photos; they set `updatedAt`. A stale form that chooses a photo another device removed is rejected by the membership rule, not by `PRODUCT_CHANGED`. Between two forms that changed the same variant's choice, the last save wins. |
| What a save sends | A saved row goes into `variants[]` for its photo under the rule above, as when its prices differ, and carries `photoId` only then. New rows carry `photoId` only when they have an effective choice. The AI assistant's `planProductPatch` never sets `photoId` (omitted = untouched), so an assistant photo removal clears choices through the same core rule. |
| Limit | `productPhotoLimits.maxPhotos` becomes 12 in `shared/contracts/products.ts` and in its domain mirror `apps/core/src/features/products/domain/photos.ts`; the database check `ProductPhoto_position_valid` goes from `0..7` to `0..11` in the new migration. Every client limit and text follows the constant or changes from 8 to 12: web, mobile and the AI assistant tools (`crear_producto` `fotos`, `editar_producto` `agregar_fotos` and `fotos`, their texts and read budget samples). Installed mobile builds made before this change reject the detail of a product with 9 to 12 photos ([8](#8-contracts-between-applications)). |
| Catalog read model | `CatalogVariant.photoIndex: number \| null`, the position of the variant's chosen photo in `CatalogProduct.photoUrls` (resolved photos only). The public page never receives image ids. `CatalogProduct.variants` keeps the saved order the read already gives (`savedVariantOrder`), and that order is part of the read model's contract. |
| Jump | One pure function `galleryJumpTarget(product, selection): number \| null` in `features/catalog/presentation/gallery-jump.ts` takes the first match in the order of `product.variants`, without sorting again; `CatalogGallery` receives `jumpTo` and moves only when it changes. |
| Cart and checkout | `SaleVariant.primaryImageId` is renamed `imageId` and holds the variant's photo, else the product primary; `findVariantImages` returns the same. `refreshCart` resolves every distinct `imageId` in one batch lookup (`products.resolveListImages`, a facade method over the `listImages` resolver checkout already uses) instead of one lookup per image. |
| Write of the choice | The chosen photo travels in `variantFieldChanges` (`photoId?: ImageId \| null`) and is written by the existing variant field `UPDATE … FROM (VALUES …)` with a `set_photo` flag: one statement and one row version per variant, whether its price, its photo or both change. |
| Shared editor model | `EditorRow.photoId` and `original.photoId` in `shared/product-variants.ts`; chooser and row-thumbnail rules in a new `shared/variant-photos.ts`, used by both apps. |
| Value photos | Deleted from core, web, mobile, shared, contracts and visual search. Files that only value photos touched return to their base state; files the web variant modal or the removal of change combination also touched keep those changes ([12.1](#121-removal-of-photos-per-option-value)). |
| Migration | The branch migration `20261211041050_add_product_option_value_photos` is deleted (it never reached `main` nor a shared environment) and one new migration `add_product_variant_photo` is generated with the Prisma CLI, after main's `20261211045953_add_assistant_product_writes`. It also replaces the `ProductPhoto` position check by hand. |
| Visual search | Returns to its base state: only `ProductPhoto` is indexed and searched; every product photo identifies the product. |
| AI assistant | The shipped tools (PR #546) keep treating every photo as a product photo; they only move to 12 photos. `docs/drafts/mcp-product-writes-value-photos.md` (assistant value photos) is deleted: its subject no longer exists, and showing or choosing a variant's photo through the assistant is a later design on the meeting point of the product draft. |
| Mobile photo state | The provider-owned photo field and single upload queue introduced on this branch (`ProductEditorProvider`, `use-photo-field.ts`, `use-photo-uploads.ts`) stay, reduced to the product's field, because the «Variantes» screen needs the field to offer and show photos. |
| Web photo state | Returns to its base state: `useProductPhotos` inside `product-photos-field.tsx` owns the field and its queue; `ProductForm` passes the field to `VariantsCard`. |
| Permanent docs | Promoted in the last task (T5) from both drafts: `docs/products.md`, `docs/public-catalog.md`, `docs/checkout.md`, `docs/image-product-search.md`; the drafts are deleted. |
| Deferred with real risk | Resized gallery and cart images: with 12 photos a product page downloads up to 12 originals. Already a known risk in `docs/public-catalog.md`; no Todoist task. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `ProductPhoto` | `apps/core/prisma/schema.prisma`, migration `20261028043506_add_product_photos` | PK `(companyId, productId, position)`, unique `(companyId, productId, imageId)`, FK to `Image` RESTRICT, RLS, and `CONSTRAINT "ProductPhoto_position_valid" CHECK ("position" BETWEEN 0 AND 7)` (not modeled by Prisma). The check goes to `0..11`. |
| `ProductOptionValuePhoto` | schema, migration `20261211041050_add_product_option_value_photos` | Branch only, not on `main`. Deleted. |
| `ProductVariant` | schema | No photo column. Gains `photoId`. |
| Product photo writes | `features/products/infrastructure/repository.ts` (`applyStructureChange`, `insertProduct`) | The only writer of `ProductPhoto` (verified by search, also on `main` after PR #546: the assistant writes go through `saveProduct`/`createProduct`); `DELETE` + `INSERT … unnest WITH ORDINALITY` under the product row lock. Variant prices and SKUs are written by one `UPDATE "ProductVariant" … FROM (VALUES …)` with `set_*` flags. On `main`, `loadRows(ids, withSources)` also reads `photo-sources.ts` for the assistant; the merge left that unused on the branch, and the base restore uses it again. |
| AI assistant product writes (PR #546, on `main`) | `features/products/domain/product-patch.ts` (`planProductPatch`), `application/edit-product-for-assistant.ts` (dry-runs `planProductSave`), `application/create-for-assistant.ts`, `product-assistant-edit.ts`, `features/assistants/presentation/tools/{create-product-tool, edit-product-tool, create-product-texts, edit-product-texts, products-tools}.ts`, `docs/assistants.md`, `docs/drafts/mcp-product-writes-value-photos.md` | `planProductPatch` copies every variant into `variants[]` with id, SKU and prices only. Tool schemas cap photos at 8 (`.max(8, …)`) and texts and read budget samples say 8. The merge added `valuePhotos: {}` and value `photoIds` to `product-assistant-edit.ts`, `edit-product-for-assistant.test.ts` and `product-patch.test.ts`; they return to base. |
| Domain photos | `domain/photos.ts`, `domain/product.ts` | Branch adds `PhotoListRef`, `checkProductImages`, `parseListPhotos`, `ProductOptionValue.photoIds`. Returns to base; limit 12. |
| Save plan | `domain/product-structure.ts` (`planProductSave`, `ProductStructureChange`, `isEmptyChange`) | Branch adds `valuePhotos`. Returns to base, then gains `variantFieldChanges[].photoId` and `insertVariants[].photoId`. |
| `saveProduct`, `createProduct`, `getProduct` | `application/save-product.ts`, `create.ts`, `get.ts` | Branch adds value photo lists. Return to base, then save and create gain the variant photo checks. |
| Detail projection | `presentation/product-presenter.ts`, `presentation/request-input.ts` | Branch emits and reads value photos. Return to base, then add `photoId`. |
| Contracts | `shared/contracts/products.ts` | Branch adds `values[].photoIds`, `values[].photos` and their uniqueness check, and removes `changeCombinationRequestSchema`. Value photo parts go; the combination removal stays; variant `photoId` added. |
| Editor models | `shared/product-photos.ts`, `shared/product-variants.ts`, `shared/product-value-photos.ts` | `PhotoField` model (unchanged by the branch); `ProductMeta.valuePhotos` (branch, removed); value photo session (branch, deleted). |
| Cart | `features/catalog/cart-composition.ts`, `features/products/infrastructure/order-stock.ts` (`readSaleVariants`, `SaleVariant.primaryImageId`) | Product primary (position 0), resolved with one sequential `resolvePublicImage` per distinct image. Changed to the variant photo, else primary, resolved in one batch. |
| Checkout | `features/orders/composition.ts` (`findItemPhotos`) → `products.findVariantPhotos` → `application/variant-photos.ts` + `infrastructure/variant-photo-repository.ts` | Primary of each variant's product. The repository changes; the use case does not. |
| Catalog product | `domain/catalog-product.ts`, `application/catalog-products.ts`, `infrastructure/catalog-products-repository.ts` | Branch adds `valuePhotos`. Returns to base, then `CatalogVariant.photoIndex`. `find()` returns the active variants in saved order (`savedVariantOrder`: option, then value positions, ties by id). |
| Catalog gallery | `apps/core/app/components/catalog-gallery.tsx`, `features/catalog/presentation/gallery-photos.ts`, six `app/storefront/layouts/*/product.tsx` | Branch reorders by featured value and moved the gallery texts to `catalogGallery.*` locale keys. The reorder goes; the locale keys stay without `photoOfValue`. |
| Visual search | `infrastructure/image-embeddings.ts`, `application/identify-products-in-image.ts`, `domain/image-identification.ts` | Branch reads `ProductPhoto UNION ALL ProductOptionValuePhoto` and adds `source`. Return to base. |
| Web form | `presentation/product-form.tsx`, `variants-card.tsx`, `variant-dialogs.tsx` (`BulkDialog`), `row-dialog.tsx`, `product-photos-field.tsx`, `option-editor.tsx`, `product-editor-model.ts`, `messages.ts` | Selection bar with **Editar precio de venta**, **Editar stock**, **Editar precio de compra**; branch adds value photo buttons, dialog and a form-level queue. |
| Web variant modal | `presentation/variant-modal.tsx`, `variant-modal-model.ts`, `variant-detail-dialogs.tsx`, `variant-detail-model.ts`, `app/routes/product-variant.tsx`, `app/routes/product-detail.tsx` | Kept. `variant-detail-model.ts` and `variant-detail-dialogs.tsx` carry `hasPhotos` and `valueRemovedPhotos` for value photos, removed. |
| Mobile form | `apps/mobile/src/features/products/presentation/` (`variants-screen.tsx` with `ActionMenu`, `variant-row-editor.tsx`, `product-editor-state.tsx`, `use-photo-field.ts`, `use-photo-uploads.ts`, `product-photos-strip.tsx`, `variant-row-issues.ts`, translations) | Branch adds value photo buttons, screens and routes. Removed; the provider-owned field stays. |
| Locales | `apps/core/app/locales.ts`; mobile `variant-editor-translations.ts`, `photo-strip-translations.ts` | Value photo keys (`productValuePhotos`, `alsoPhotos`, `valueRemovedPhotos`, `catalogGallery.photoOfValue`) removed; photo limit texts say 8. |
| Logs | `features/products/product-editing.ts` (`product_created`, `product_saved`, `product_save_rejected`) | Branch adds `valuePhotoCount`, `valuePhotoValuesChanged`. Replaced. |

## 4. Gaps this design closes

1. No storage for a variant's chosen photo ([7](#7-persistence)).
2. Create and save cannot carry, validate or clear a chosen photo ([5.1](#51-saveproduct-modified), [5.2](#52-createproduct-modified), [8](#8-contracts-between-applications)).
3. The detail does not return it, so no form can show or keep it ([5.3](#53-getproduct-modified)).
4. Neither form can choose it, show it per row or send only changed choices ([6](#6-domain-and-typing), [10](#10-mobile), [12](#12-code-organization)).
5. The catalog page cannot jump to a variant's photo ([5.5](#55-findcatalogproduct-modified), [5.6](#56-gallery-jump-new)).
6. Cart and checkout show the primary, not the variant's photo ([5.4](#54-cart-and-checkout-photo-modified)).
7. Photos per option value exist in every layer and must disappear ([12.1](#121-removal-of-photos-per-option-value)).
8. The photo limit is 8 ([2](#2-decisions)).

## 5. Use cases

### 5.1 `saveProduct` (modified)

Owner: products. `input`: `SaveProductInput` as in base, whose `variants[]` gain `photoId?: ImageId | null` and `newVariants[]` gain `photoId?: ImageId`. `access`: `ProductAccess` (`{ companyId, userId }`). New `deps`: none (`findImages` is not needed: membership in the product's own list already implies the company owns the image). Output: `SavedProduct`. Errors: unchanged union; chosen photo problems are `VALIDATION_ERROR` issues.

Flow:
1. Lock the product row and load the aggregate, now with each variant's `photoId`.
2. Check `structureVersion`; a stale version returns `PRODUCT_CHANGED` before any photo check.
3. `planProductSave` computes the final photo list: the parsed sent `photoIds`, else `current.photoIds`. When the sent list does not parse, its issues are reported and the chosen photo checks are skipped (the save is rejected anyway).
4. Each `variants[i].photoId` and `newVariants[i].photoId` that is a string not in the final list is a `PHOTO_NOT_FOUND` issue on its variant (`scope: "variant"`, `variantId`, `field: "photoId"`) or new variant (`scope: "newVariant"`, `index`, `field: "photoId"`). All issues are reported together with the plan, SKU, id and category issues.
5. For each remaining saved variant, the plan decides its photo: the sent `photoId` when present and different from the stored one (a sent choice always wins over the clearing); else `null` when the stored one is not in the final list; else nothing. The decision goes into that variant's entry of `variantFieldChanges` (`photoId`), merged with its field changes. Variants the same save deletes are skipped.
6. `insertVariants[].photoId` is the sent value or `null`.
7. A save whose only change is chosen photos is a change: it sets `updatedAt` and never `structureVersion` (`variantFieldChanges` is already counted by `isEmptyChange` and never raises the version).
8. `applyStructureChange` writes the chosen photos in the existing variant field `UPDATE` (with `set_photo`), inserts new variants with their `photoId`, and writes product photos as today; all in the save transaction, and the order does not matter to the foreign key, which points to `Image`.
9. Reload the detail in the same transaction; commit; `product_photos_added` as in base (only product photos).

### 5.2 `createProduct` (modified)

As in base, plus: each `variants[i].photoId` must be in the request's `photoIds`; otherwise `PHOTO_NOT_FOUND` with `scope: "newVariant"`, `index: i`, `field: "photoId"`. When `photoIds` does not parse, the check is skipped. The insert writes `photoId` with each variant. The create request's `variants` use the same `newVariantSchema` as `newVariants` on save.

### 5.3 `getProduct` (modified)

Returns to base. `Product.variants[].photoId` comes from the aggregate; the presenter emits it as `photoId`. Nothing new to resolve: the chosen photo's URL is the one already in `product.photos`.

### 5.4 Cart and checkout photo (modified)

- **Cart.** `readSaleVariants` (`order-stock.ts`) selects the variant's `photoId` and the product's position-0 photo; `SaleVariant.imageId = photoId ?? primary ?? null`. `refreshCart` collects the distinct `imageId`s and resolves them with one call to `products.resolveListImages` (one `Image` query), a new method of the `products` facade in `features/products/composition.ts` that runs `listImages.resolve` and reports unresolved ids and a failed lookup once with `listImages.report`, as checkout does; those give `imageUrl: null` (the initial block). Catalog keeps reaching products only through the facade, never by importing `listImages` directly. The cart no longer calls `resolvePublicImage` per image.
- **Checkout.** `findVariantImages` (`variant-photo-repository.ts`) returns `imageId = photoId ?? primary ?? null` per variant, whatever the variant or product status. `findVariantPhotos` and `findItemPhotos` do not change.

### 5.5 `findCatalogProduct` (modified)

Returns to base, plus (the variants keep the saved order the repository already gives):
1. `StoredCatalogVariant` gains `photoId: ImageId | null` (active variants only, as today).
2. `findCatalogProduct` passes the resolved `ReadonlyMap<ImageId, string>` to `toCatalogProduct(stored, urls)` instead of the filtered URL list; `toCatalogProduct` builds `photoUrls` from `stored.photoIds` in saved order, leaving out unresolved ids (as today), and sets each `CatalogVariant.photoIndex` to the position of its `photoId` in that list, or `null` when it has none or it did not resolve.

### 5.6 Gallery jump (new)

`galleryJumpTarget(product: Pick<CatalogProduct, "attributes" | "variants">, selection: VariantSelection): number | null` in `features/catalog/presentation/gallery-jump.ts`. Pure.

1. An empty selection returns `null`.
2. Walk `product.variants` in the given order (saved order, part of the `CatalogProduct` contract; no sort here).
3. The first variant whose `attributes` contain every selected `option → value` pair and whose `photoIndex` is not `null` gives the target; none gives `null`.

`CatalogGallery({ name, photoUrls, jumpTo })` keeps the last `jumpTo` it saw; when the prop changes it shows `jumpTo ?? 0` at once (no animation) and scrolls its track there; any other render leaves the shown photo where the buyer left it. Thumbnails, order and accessible names («Ver foto 2 de 4» through `catalogGallery.photoOf`) do not change. Each layout passes `jumpTo={galleryJumpTarget(product, purchase.selection)}`.

### 5.7 AI assistant product writes (modified only by the limit)

`planProductPatch` keeps mapping every current variant to `{ id, sku, salePrice, purchasePrice }` and never sets `photoId`, so every assistant edit leaves chosen photos untouched except through the core clearing rule: an `editar_producto` call whose `fotos` list drops a photo clears the choice of the variants that pointed to it in the same save. `edit-product-for-assistant.ts` dry-runs `planProductSave` and reads only its issues and its emptiness, so the new `photoId` in `variantFieldChanges` changes nothing there; it must still compile against the new `ProductStructureChange`. `create-for-assistant.ts` sends no `photoId` (every variant starts without a choice). The tools accept up to 12 photos ([2](#2-decisions)); their read budget samples move to 12 photos and the budget test must still pass at 24 KB.

Link imports at 12 are accepted with the current sizing: at most 3 slots per store and 6 per process (`ASSISTANT_LINK_IMPORT_SLOTS_PER_STORE`, `ASSISTANT_LINK_IMPORT_SLOTS`) inside one 19-second deadline (`ASSISTANT_LINK_IMPORT_DEADLINE_MS`). The worst case goes from 3 rounds of downloads per store (8 links) to 4 (12 links), so on a slow supplier a 12-link call can refuse its last links as `timeout`, and it holds the store's slots longer. The deadline still cuts every import, so the answer time and the 60 MB bound do not change; the seller repeats the refused links in a later call. Reason: sellers rarely send 12 links at once, and widening slots or the deadline would raise memory or the answer time for every call. The two timeout tests pinned at eight links move to 12 so the deadline guarantee is tested at the new maximum.

### 5.8 Web variant modal and change combination

Unchanged. The modal's update and status answers are adopted with `adoptVariantKeepingStock` / `adoptVariantStatus`; `adoptVariant` keeps the row's `photoId` and `original.photoId` ([6](#6-domain-and-typing)), so a pending choice survives **Guardar variante**. **Eliminar variante** is already replaced when the product form has pending edits; a pending choice is a pending edit because it is part of the draft compared by the form's dirty check. Assumption verified in T2: the modal's pending-edit flag reads the same comparison.

## 6. Domain and typing

| Type | Change | Justification |
| --- | --- | --- |
| `ProductVariant.photoId` (`domain/product.ts`) | `ImageId \| null` | Zero or one chosen photo; `null` is the absence. No new branded type: the invariant (member of the product's list) involves the product, so it is checked by the plan, not by a parser of the id alone. |
| `ProductOptionValue` | Back to `{ id, name }` | Value photos are deleted. |
| Save input variants (`SaveRequest`) | `variants[]` gain `photoId?: ImageId \| null`; `newVariants[]` gain `photoId?: ImageId` | `undefined` = untouched (saved) or none (new); `null` = none; id = that photo. |
| `RawVariant` (`domain/rules.ts`, create) | Gains `photoId?: ImageId` | Same field for the create request's variants. |
| `ProductStructureChange` | `variantFieldChanges[]` gain `photoId?: ImageId \| null` (`undefined` = untouched); `insertVariants[]` gain `photoId: ImageId \| null` | Only saved variants whose stored choice changes carry it, in the same entry as their other field changes; new variants carry theirs at insert. |
| `variantPhotoIssues` (`domain/photos.ts`, new) | `(final: ProductPhotos, sent: readonly Readonly<{ ref: VariantPhotoRef; photoId: ImageId }>[]) => readonly ValidationIssue[]` with `VariantPhotoRef = { scope: "variant"; variantId } \| { scope: "newVariant"; index }` | The one membership rule, shared by create and save. |
| `StoredCatalogVariant.photoId`, `CatalogVariant.photoIndex` | `ImageId \| null`; `number \| null` | The page needs the photo's place, not its id. |
| `SaleVariant.imageId` | Renamed from `primaryImageId` | It is no longer always the primary. |
| `EditorRow.photoId`, `EditorRow.original.photoId` (`shared/product-variants.ts`) | `string \| null` | Pending and loaded choice, compared like prices. |
| `RowPatch.photoId` | `string \| null` | **Aplicar** of the chooser goes through `applyBulk`, like bulk prices. |
| `ProductMeta.savedPhotoIds` (save body only) | `readonly string[]`, required in `buildSaveProductBody`; `ProductMeta.valuePhotos` removed | The product's loaded photos. The builder derives the photos the product keeps from the one field it already gets: `meta.photos.kind === "set"` gives its list; `untouched` gives `savedPhotoIds` (create: none). No second field can disagree with `meta.photos`. |
| `RowPhoto`, `PhotoChoice`, `Preselection` (`shared/variant-photos.ts`, new) | See below | Both apps need the same numbering, offer and preselection rules. |

`shared/product-photos.ts` gains:

```ts
/** Image ids the product keeps after saving this field: kept and uploaded photos, not marked, in field order. */
export function keptPhotoIds(field: PhotoField): readonly ImageId[];
```

`shared/variant-photos.ts` (new, pure, used by web and mobile):

```ts
/** «foto N de T»: N counts every thumbnail of the field (kept, uploading, failed or marked), T is their total. */
export type PhotoNumber = Readonly<{ number: number; total: number }>;
export type PhotoChoice = PhotoNumber & Readonly<{ imageId: string; url: string; primary: boolean }>;
export type RowPhoto =
  | Readonly<{ kind: "none" }>
  | (PhotoNumber & Readonly<{ kind: "photo"; url: string; marked: "remove" | "discard" | null }>);
export type Preselection = Readonly<{ kind: "photo"; imageId: string }> | Readonly<{ kind: "none" }> | Readonly<{ kind: "nothing" }>;

/** Whether rows show a thumbnail: the field has at least one photo of any state. */
export function showsRowPhotos(field: PhotoField): boolean;
/** Offered photos: kept and uploaded, not marked, in field order, with the field's numbering. */
export function photoChoices(field: PhotoField): readonly PhotoChoice[];
/** A row's thumbnail: its choice as the field shows it now (dimmed when marked), or none when it has no choice or the field lacks it. */
export function rowPhoto(field: PhotoField, photoId: string | null): RowPhoto;
/** The chooser's initial choice for the selected rows: the shared offered photo, «Sin foto» when all have none, else nothing. */
export function chooserPreselection(rows: readonly EditorRow[], choices: readonly PhotoChoice[]): Preselection;
```

`shared/product-variants.ts` changes:
- `draftFromProduct` reads `variant.photoId` into `photoId` and `original.photoId`.
- Every function that creates rows (`addOption`, `addValue`, `addCombination`, the copy from an inactive source) sets `photoId: null`; a copied row never inherits a choice.
- `adoptVariant` keeps the row's `photoId` and `original.photoId`; `adoptVariantKeepingStock` and `adoptVariantStatus` need no change.
- `buildCreateProductBody` / `buildSaveProductBody`: the kept photos are `meta.photos.photoIds` when `set`, else `meta.savedPhotoIds` (save) or none (create). A row's effective choice is `row.photoId` when it is kept, else `null`. A saved row enters `variants[]` for its photo only when `row.photoId !== original.photoId` (the seller changed it) and the effective choice differs from `original.photoId`, and then carries `photoId: effective`; a saved choice the seller did not change is never sent, even when its photo is removed (core clears it). New rows carry `photoId` only when their effective choice is not `null`.

| Layer | Types and authority |
| --- | --- |
| Domain (core) | `ProductVariant.photoId`, `variantPhotoIssues`, `planProductSave`; core is the authority for membership and clearing. |
| Application (core) | `saveProduct`, `createProduct`, `getProduct`, `findCatalogProduct`, `findVariantPhotos`. |
| Contracts | `shared/contracts/products.ts`. |
| Editor (shared) | `shared/product-photos.ts`, `shared/variant-photos.ts`, `shared/product-variants.ts`. Guide only. |
| Presentation | Chooser, row thumbnails, gallery jump. No rule beyond the shared functions. |

## 7. Persistence

1. Delete `apps/core/prisma/migrations/20261211041050_add_product_option_value_photos/` and the `ProductOptionValuePhoto` model with its back-relations on `Company`, `Image`, `Product` and `ProductOptionValue`. Allowed by the migrations skill: the migration was applied only in local development and test databases, never in a shared environment (deploys come from `main`). Local databases that applied it are reset (`prisma migrate dev` asks; no data to keep); the test database is recreated by `scripts/run-tests.sh`.
2. Add to `ProductVariant`:

```prisma
  // One of the product's photos (an image id of its ProductPhoto rows), or none. Membership is checked by the domain under the product row lock.
  photoId String? @db.Uuid
  photo   Image?  @relation("ProductVariantPhoto", fields: [companyId, photoId], references: [companyId, id], onDelete: Restrict, onUpdate: Cascade)

  @@index([companyId, photoId])
```

   and the back-relation `variantPhotos ProductVariant[] @relation("ProductVariantPhoto")` on `Image`.
3. Generate `add_product_variant_photo` with `pnpm exec prisma migrate dev --create-only --name add_product_variant_photo`, then wrap it like the branch's other migrations (`BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'; … COMMIT;`). Expected generated SQL: `ADD COLUMN "photoId" UUID`, the FK and the index. Written by hand into the same file, because Prisma does not model checks:

```sql
ALTER TABLE "ProductPhoto"
  DROP CONSTRAINT "ProductPhoto_position_valid",
  ADD CONSTRAINT "ProductPhoto_position_valid" CHECK ("position" BETWEEN 0 AND 11);
```

   Lock footprint. The whole migration runs in one `BEGIN … COMMIT` bounded by `lock_timeout`, and every lock is held until commit:
   - `ADD COLUMN` nullable without default: metadata only, but it takes ACCESS EXCLUSIVE on `ProductVariant`, which stays until commit, so it covers the FK validation and the index build below. For the whole migration every read and write of `ProductVariant` waits: catalog, cart, POS, order creation and product forms.
   - FK: SHARE ROW EXCLUSIVE on `Image` (writes to images wait until commit) and one scan of `ProductVariant` to validate (every `photoId` is null, so nothing is looked up).
   - `CREATE INDEX` (not concurrent, it runs in the transaction): one build over `ProductVariant`, already fully locked by `ADD COLUMN`.
   - Check replacement: ACCESS EXCLUSIVE on `ProductPhoto` until commit, so catalog and form reads of photos wait for the whole migration too.
   At today's size the migration takes milliseconds, so all of this is acceptable (production holds demo data only). `NOT VALID` plus `VALIDATE` would gain nothing inside one transaction, since the strongest lock is held until commit; if the tables grow, the index goes concurrent in its own migration file and the FK and check use `NOT VALID` plus `VALIDATE` in separate transactions.
4. No RLS change: `ProductVariant` already has its company policy. No data migration: every variant starts with `photoId = NULL`.
5. The `onDelete: Restrict` must keep `companyId` untouched; check that the generated FK is `ON DELETE RESTRICT` (Prisma's default for an optional relation would be `SET NULL`, which would try to null `companyId`).
6. Reads: the aggregate read (`repository.ts`) parses `photoId` with the variant row; a `photoId` not in the product's photo list makes the read `INVALID_STORED_DATA` (field `variantPhoto`), for the reasons in [2](#2-decisions) (Stray stored choice).
7. Writes: `insertProduct` and `insertVariants` write `photoId` in their `createMany`. Saved variants get it in the existing field statement, which gains one flag and one value per row:

```sql
UPDATE "ProductVariant" p SET
  sku = CASE WHEN v.set_sku THEN v.sku ELSE p.sku END,
  "salePrice" = CASE WHEN v.set_sale THEN v."salePrice" ELSE p."salePrice" END,
  "purchasePrice" = CASE WHEN v.set_purchase THEN v."purchasePrice" ELSE p."purchasePrice" END,
  "photoId" = CASE WHEN v.set_photo THEN v."photoId" ELSE p."photoId" END
FROM (VALUES …) AS v(id, set_sku, sku, set_sale, "salePrice", set_purchase, "purchasePrice", set_photo, "photoId")
WHERE p.id = v.id AND p."companyId" = $companyId
```

   The filter that selects `fieldChanges` also keeps entries with `photoId !== undefined`; the SKU clearing statement is unchanged. Changing `photoId` updates a column outside every unique index, so it takes `FOR NO KEY UPDATE` and does not conflict with order item inserts; the photo-only variants need no place in the id-ordered pre-lock.
8. `variant-repository.ts` (update, status, delete of one variant) does not read or write `photoId`; deleting a variant drops its choice with the row.

## 8. Contracts between applications

`shared/contracts/products.ts`, changed in place:

```ts
export const productPhotoLimits = { maxPhotos: 12 } as const;

// options[].values back to z.strictObject({ id: uuidSchema, name: z.string() })

const newVariantSchema = z.strictObject({
  values: z.array(uuidSchema), sku: z.string().nullable(), salePrice: z.number(), purchasePrice: z.number().nullable(), initialStock: z.number(),
  volumePrices: volumePricesRequestSchema,
  // One of the request's (create) or the product's final (save) photos. Omitted = none.
  photoId: uuidSchema.optional(),
});

// saveProductRequestSchema.variants[]:
//   { id, sku, salePrice, purchasePrice, stock?, volumePrices?, photoId?: uuidSchema.nullable().optional() }
//   Omitted = untouched; null = none; id = one of the product's photos after the save.

// variantResponseSchema gains: photoId: uuidSchema.nullable()  // one of product.photos, or none
// optionValueResponseSchema back to z.object({ id: uuidSchema, name: z.string() })
```

- `checkProductDetail` drops the value photo loop and adds: a non-null `variant.photoId` must be the id of one of `product.photos` (issue path `["product", "variants", index, "photoId"]`, message «Variant photo must be a product photo»).
- Core validates the request with the strict schemas (an unknown field stays `INVALID_INPUT`); the membership rule answers `400 VALIDATION_ERROR` with the issues of [5.1](#51-saveproduct-modified). Clients map `PHOTO_NOT_FOUND` with `field: "photoId"` to the row message «La foto elegida ya no está en el producto…» and **Recargar producto**.
- Mobile validates every detail response with the shared schema. An older mobile build ignores `photoId`, but its `photos` array is capped at 8, so it rejects the detail of any product with 9 to 12 photos (the product page shows its load error). Accepted: there are no customers, and the demo release APK is rebuilt after the merge.

## 9. Events and cross-feature integration

No new event. `product_photos_added` keeps its base meaning and payload (product photos only). Catalog consumes products through `products.findForCatalog` and `products.findOfferedVariants`; orders through `products.findVariantPhotos`. No feature reads another's repository.

## 10. Mobile

| File | Change |
| --- | --- |
| `domain/product.ts`, `infrastructure/product-api.ts` | Value photos removed (base state); variant model gains `photoId` from the detail. |
| `application/product-operations.ts` | Value photos removed; save passes `savedPhotoIds` (the loaded product's photo ids) to `buildSaveProductBody`. |
| `presentation/product-editor-state.tsx`, `use-photo-field.ts`, `use-photo-uploads.ts` | Keep the provider-owned field and queue, reduced to the product's field; the «Variantes» screen reads it. |
| `presentation/variants-screen.tsx` | **Elegir foto** entry in the **⋮** `ActionMenu` with **Editar precio de compra**; opens the chooser sheet for the selected rows; heading text from the translation. |
| `presentation/variant-photo-sheet.tsx` (new) | Chooser sheet: `photoChoices`, `chooserPreselection`, «Sin foto», **Aplicar** (`applyBulk` with `{ photoId }`), **Cancelar**, empty states. |
| `presentation/variants-card.tsx` / row component of the variants list | 40 px thumbnail between checkbox and combination when `showsRowPhotos`; accessible name with «foto N de T». The screen derives one memoized map `imageId → RowPhoto` keyed on the field's photo identities and states (keys, image ids, marks, done or failed), not on upload progress, and rows read from it, so an upload tick does not re-render every row. Thumbnails use the same `expo-image` component and cache policy as `product-photos-strip.tsx`, so rows sharing a photo share its decoded bitmap. |
| `presentation/variant-row-issues.ts` | `PHOTO_NOT_FOUND` on `photoId` marks the row with the reload message. |
| `presentation/variant-editor-translations.ts`, `photo-strip-translations.ts`, `photo-save-errors.ts`, `product-editor-messages.ts` | Value photo texts removed; chooser texts and new heading added (es, pt-BR); limit texts at 12. |
| Routes `src/app/products/{new,[productId]}/value-photos/[valueId].tsx`, `product-routes.ts`, `_layout.tsx` | Value photo routes removed (base state). |

No SQLite or sync queue is involved: the product save is online, as today.

## 11. Transactions and concurrency

Save (create is the same without a stored state):
1. `transaction(companyId)` sets the company scope (RLS).
2. `SELECT … FOR UPDATE` on the product row (existing); every write of photos and chosen photos for one product goes through this lock.
3. `structureVersion` check, then the plan with the membership and clearing rules against the locked state.
4. Writes in one transaction: product fields, options and values, variants (field changes with `photoId`, new ones with `photoId`), product photos.
5. Commit; `product_photos_added` after commit when product photos were added (base).

Two forms on the same product serialize on the row lock. Form A removes P2 and saves; form B (stale, chose P2 for «S / Rojo», photos untouched) saves next: the final list lacks P2, B's `photoId` is rejected on that row. If B also sends `photoIds` (it changed photos), its whole list wins as in base, P2 is in it, and the choice is valid. Two forms choosing different photos for the same variant: last save wins. Retrying the same save is idempotent: the same final state.

## 12. Code organization

### 12.1 Removal of photos per option value

The branch diff against base is listed by `git diff $(git merge-base origin/main HEAD)...HEAD --stat`. T1 applies this table; "base" means `git checkout $(git merge-base origin/main HEAD) -- <path>`, with the merge-base `e19c576f` (`main` with PR #546). If `main` moves and is merged again before T1, the new merge-base applies; restoring to it keeps whatever `main` has in those files.

| Group | Paths | Action |
| --- | --- | --- |
| Value-photo-only files added on the branch | `apps/core/prisma/migrations/20261211041050_add_product_option_value_photos/`, `apps/core/src/features/catalog/presentation/gallery-photos.ts` (+ test), `apps/core/src/features/products/presentation/{use-photo-uploads.ts, use-value-photos.ts, value-photo-button.tsx, value-photos-dialog.tsx, value-photos.test.tsx}`, `apps/core/tests/e2e/value-photos.spec.ts`, `apps/mobile/src/app/products/{new,[productId]}/value-photos/[valueId].tsx`, `apps/mobile/src/features/products/presentation/{value-photo-button.tsx, value-photos-form.test.tsx, value-photos-options.test.tsx, value-photos-screen.tsx}`, `shared/product-value-photos.ts` (+ test) | Delete. |
| Core server, catalog read model, visual search | `apps/core/prisma/schema.prisma` (value photo model and back-relations only; main's assistant models stay), `features/products/application/{catalog-products, create, get, identify-products-in-image, save-product}.ts` and their tests, `index-product-photos.integration.test.ts`, `variant-action-fixtures.ts`, `features/products/domain/{catalog-product, errors, image-identification, photos, product-structure, product}.ts` and their tests, `features/products/infrastructure/{catalog-products-repository, image-embeddings, product-seed, repository}.ts`, `hidden-filter-plans.integration.test.ts`, `image-embeddings.integration.test.ts`, `save-product.integration.test.ts`, `features/products/presentation/{messages, product-presenter, request-input}.ts` (+ tests), `photos.integration.test.ts`, `features/products/product-editing.ts`, `features/catalog/presentation/variant-selection.test.ts` | Base, then T1 adds the variant photo. `repository.ts` at base is `main`'s, with `loadRows(ids, withSources)` reading `photo-sources.ts` again. `features/products/application/get.test.ts` (added on the branch only for value photo resolution) is deleted; `photoId` in the detail is covered by «PUT answers each variant's photoId in the detail» in `photos.integration.test.ts`. |
| AI assistant files touched by the merge | `features/products/product-assistant-edit.ts`, `features/products/application/edit-product-for-assistant.test.ts`, `features/products/domain/product-patch.test.ts` | Base (drops `valuePhotos: {}` and value `photoIds` added by the merge resolution). |
| AI assistant value photo hooks from `main` (owned by T0) | `features/assistants/domain/write-audit.ts` (`"value_photos"` in `AuditField` and `auditFields`), `features/assistants/infrastructure/write-audit-repository.ts` (its `z.enum(auditFields)` follows), `features/assistants/domain/write-issues.ts` (`TOO_MANY_PHOTOS.value`), `src/composition/assistant-write-issues.ts` (stops setting `value: null`), `features/assistants/presentation/tools/write-issue-texts.ts` (the «<value> puede tener hasta N fotos» branch), `product-writes-texts.test.ts` (the «Rojo puede tener hasta 8 fotos.» case) | Remove. Nothing can produce these values once value photos are gone. No stored audit row holds `value_photos` (nothing ever wrote one), so narrowing the enum needs no data step. |
| Storefront | `apps/core/app/storefront/layouts/*/product.tsx` (6), `storefront-fixtures.ts`, `use-product-purchase.test.tsx`, `apps/core/app/stories/page-patterns.stories.tsx`, `apps/core/app/routes/{catalog-layouts, catalog-page}.test.tsx` | Base. |
| Catalog gallery | `apps/core/app/components/catalog-gallery.tsx` (+ test) | Base props (`photoUrls`) and behavior, keeping the texts through `useCatalogText` and the `catalogGallery.*` keys except `photoOfValue`. |
| Web form, value-only files | `features/products/presentation/{option-editor.tsx, product-editor-model.ts (+ test), product-form.test.tsx, product-photos-field.tsx}`, `apps/core/app/routes/product-new.tsx` | Base. Create needs no extra field: its kept photos are the sent list. |
| Mixed files (keep modal and combination removal) | `apps/core/app/locales.ts` (remove `productValuePhotos`, `alsoPhotos`, `valueRemovedPhotos`, `catalogGallery.photoOfValue` and other value photo keys, es and pt-BR), `apps/core/app/routes/product-detail.tsx` (`valuePhotos`, `detailOptions`), `presentation/product-form.tsx` (value photo hooks, texts and submission field), `presentation/variants-card.tsx` (value photo props), `presentation/variant-detail-model.ts` (+ test) and `variant-detail-dialogs.tsx` (`hasPhotos`; the value-removed line uses `valueRemoved` only), `apps/core/app/routes/product-variant.test.ts`, `shared/contracts/products.ts` (+ test) | Remove every value photo reference; every modal and change-combination change stays. Check with `grep -rniE "valuePhoto|value-photo|photoOfValue|alsoPhotos|productValuePhotos" apps shared` returning nothing. |
| Shared editor | `shared/product-variants.ts` (+ test) | Base, then T1 adds the row photo ([6](#6-domain-and-typing)). |
| Mobile | Every other modified file under `apps/mobile` in the branch diff (`product-operations`, `product-editor`, `product`, `product-api`, `create-product-screen`, `options-screen`, `photo-save-errors`, `photo-strip-translations`, `product-editor-messages`, `product-management-screen`, `product-photos-strip`, `product-routes`, `variant-editor-translations`, `variant-row-editor`, `_layout`, their tests) | Base, except `product-editor-state.tsx`, `use-photo-field.ts` and `use-photo-uploads.ts`, which keep the provider-owned product field and queue without value photos. |

### 12.2 New and modified files

| Feature / package | Files |
| --- | --- |
| `shared` | `contracts/products.ts` (8), `product-photos.ts` (`keptPhotoIds`), `variant-photos.ts` (new), `product-variants.ts` (row photo, bodies). |
| core `products` domain | `product.ts` (`photoId`), `photos.ts` (limit 12, `variantPhotoIssues`), `product-structure.ts` (`variantFieldChanges[].photoId`, `insertVariants[].photoId`), `product-patch.ts` (unchanged; a test pins that it never sets `photoId`), `rules.ts` (`RawVariant.photoId`), `catalog-product.ts` (`photoIndex`). |
| core `products` application | `save-product.ts`, `create.ts` (membership issues, log fields), `catalog-products.ts` (urls map). |
| core `products` infrastructure | `repository.ts` (read `photoId`, write it in the field `UPDATE` and the inserts), migration `add_product_variant_photo` (column, FK, index, position check), `catalog-products-repository.ts` (`photoId` of active variants), `order-stock.ts` (`imageId`), `variant-photo-repository.ts` (variant photo else primary). |
| core `products` presentation | `request-input.ts` (`photoId` in variant inputs), `product-presenter.ts` (`photoId`), `messages.ts`, `product-editor-model.ts` (row issue for `photoId`), `variants-card.tsx` (row `<img loading="lazy" decoding="async">`, 32 px), `variant-photo-chooser.tsx` (new), `product-form.tsx`, `product-photos-field.tsx` (4 × 4 box). |
| core `products` composition | `composition.ts`: `products.resolveListImages` (new facade method over `listImages`). |
| core `catalog` | `cart-composition.ts` (`imageId`, one batch resolve through `products.resolveListImages`), `presentation/gallery-jump.ts` (new). |
| core `assistants` | `presentation/tools/{create-product-tool, edit-product-tool, create-product-texts, edit-product-texts, products-tools}.ts` (12 photos, budget samples), the value photo hooks of [12.1](#121-removal-of-photos-per-option-value) (`write-audit.ts`, `write-audit-repository.ts`, `write-issues.ts`, `write-issue-texts.ts`, `src/composition/assistant-write-issues.ts`), `src/composition/assistant-photo-links{.test, .integration.test}.ts` (12 links), `docs/assistants.md`, `docs/images.md`. |
| core app | `components/catalog-gallery.tsx` (`jumpTo`), six layouts, `locales.ts`. |
| mobile `products` | [10](#10-mobile). |

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `product_created` | info | `product-editing.ts`, after commit | `["companyId", "productId", "optionCount", "variantCount", "photoCount", "variantPhotoCount", "hidden", "volumePriceVariants", "categoryCount", "createdCategories", "durationMs"]` (`variantPhotoCount` replaces `valuePhotoCount`: variants created with a chosen photo) |
| `product_saved` | info | `product-editing.ts`, after commit | Base fields plus `["variantPhotosChosen", "variantPhotosCleared"]` (variants whose choice the request set to a photo or to none; variants cleared because their photo left the product), replacing `valuePhotoCount` and `valuePhotoValuesChanged` |
| `product_save_rejected` | info | `product-editing.ts` | Unchanged; `reasons` includes `PHOTO_NOT_FOUND` |
| `invalid_stored_product` (existing `InvalidStoredProductError` log) | error | `repository.ts` | Existing fields with `field: "variantPhoto"` |
| `unable_to_read_variant_photos`, `order_checkout_photos_unavailable`, `product_list_images_unavailable` | error | existing | Unchanged |

Never logged: image URLs, product or value names, prices, SKUs.

## 14. Tests

### Shared (`node --test`)

- `shared/contracts/products.test.mjs`
  - `test("accepts a save variant with photoId null to clear its chosen photo")`
  - `test("rejects a value with photoIds as an unknown field")`
  - `test("rejects a detail whose variant photoId is not one of the product photos")`
  - `test("accepts a detail with twelve photos and rejects one with thirteen")`
- `shared/product-variants.test.mjs`
  - `test("loads each variant's chosen photo as the row's pending and original choice")`
  - `test("sends photoId only for saved rows whose choice changed")`
  - `test("sends photoId null for a row whose newly chosen photo the same save removes")`
  - `test("does not send a saved row whose unchanged saved photo the same save removes")`
  - `test("does not send a row whose new choice was removed in the form and that had no saved photo")`
  - `test("derives the kept photos from the sent photo list, else from the saved photo ids")`
  - `test("never copies a chosen photo into generated combinations")`
  - `test("keeps a pending chosen photo when a variant modal answer is adopted")`
  - `test("choosing a photo and then the original one again leaves the draft unchanged")`
- `shared/variant-photos.test.mjs`
  - `test("numbers photos counting uploading, failed and marked thumbnails")`
  - `test("offers only kept and uploaded unmarked photos with the primary flagged")`
  - `test("shows a row's chosen photo dimmed when it is marked for removal")`
  - `test("preselects the photo all selected rows share")`
  - `test("preselects Sin foto when no selected row has a photo")`
  - `test("preselects nothing when selected rows differ or share a marked photo")`
- `shared/product-photos.test.mjs`: `test("keptPhotoIds keeps saved and uploaded photos without marked ones in field order")`

### Core unit (Vitest)

- `domain/product-structure.test.ts`
  - `test("plans a chosen photo for a saved variant without raising structureVersion")`
  - `test("clears the chosen photo of variants whose photo the save removes")`
  - `test("keeps a variant's chosen photo when another photo becomes the primary")`
  - `test("rejects a chosen photo that is not in the product's final photo list")`
  - `test("a save that only changes chosen photos is not empty and sets updatedAt")`
  - `test("a new variant carries its chosen photo into the insert")`
  - `test("a sent choice for a variant wins over clearing its removed photo")`
- `domain/photos.test.ts`: `test("accepts twelve photos and rejects thirteen with TOO_MANY_PHOTOS")`
- `domain/product-patch.test.ts`: `test("an assistant patch never sets a variant's photoId")`
- `application/create.test.ts`: `test("rejects a new variant photo that is not in the request's photos")`
- `application/save-product.test.ts`: `test("reports a removed chosen photo together with other plan issues")`
- `domain/catalog-product.test.ts`
  - `test("gives each catalog variant the position of its chosen photo among resolved photos")`
  - `test("a chosen photo that did not resolve leaves the variant without a photo index")`
- `features/catalog/presentation/gallery-jump.test.ts`
  - `test("has no jump target with nothing selected")`
  - `test("jumps to the first matching variant in saved order with a chosen photo, out of stock included")`
  - `test("choosing only a size jumps to the first variant of that size with a photo")`
  - `test("returns no target when no matching variant has a photo")`
  - `test("ignores variants that are not offered")`
- `app/components/catalog-gallery.test.tsx`
  - `test("shows the jump target large without reordering thumbnails")`
  - `test("returns to the primary when the target becomes none")`
  - `test("stays on the swiped photo when the target does not change")`
  - `test("names thumbnails Ver foto N de T without a value")`
- `application/variant-photos.test.ts`: `test("resolves the chosen photo of a variant before the product primary")`
- `features/catalog/cart-composition` (unit with fakes or integration): `test("resolves every cart photo in one image lookup and leaves unreadable ones without a photo")`
- AI assistant tools (`create-product-tool.test.ts`, `edit-product-tool.test.ts`, `products-tools.test.ts`):
  - `test("crear_producto accepts 12 photo links and refuses 13 with hasta 12 links")`
  - `test("editar_producto accepts 12 entries in fotos and agregar_fotos and refuses 13")`
  - `test("the product read with 12 photos at maximum lengths fits the 24 KB budget")`
- AI assistant link imports (`src/composition/assistant-photo-links.test.ts`, `assistant-photo-links.integration.test.ts`): the existing eight-link cases move to 12 links (the unit case then expects 3 imported and 9 refused as `timeout`), and the integration title becomes `test("ends twelve links to a slow server as timeout within the import deadline")`.
- AI assistant texts (`presentation/tools/product-writes-texts.test.ts`): the «Rojo puede tener hasta 8 fotos.» case is deleted; `test("too many photos reads El producto puede tener hasta 12 fotos")`.

### Core web components (Vitest + Testing Library)

- `presentation/variant-photo-chooser.test.tsx`
  - `test("Elegir foto opens the chooser for the variants of the Rojo chip")`
  - `test("Aplicar writes the chosen photo into the selected rows as a pending edit")`
  - `test("does not offer uploading, failed or marked photos and keeps their numbers")`
  - `test("disables Aplicar until a choice when the selected rows differ")`
  - `test("explains there are no photos to choose with only Cerrar")`
  - `test("hides the bulk line with a single selected variant")`
- `presentation/variants-card.test.tsx` (or the existing variants table test)
  - `test("shows each row's chosen photo as a thumbnail only when the product has photos")`
  - `test("names a row Editar L / Rojo, foto 2 de 5")`
  - `test("dims a row thumbnail whose photo is marked Se eliminará")`
- `presentation/product-form.test.tsx`
  - `test("asks to discard after a photo is applied to a variant")`
  - `test("marks the row with the reload message when the save rejects its chosen photo")`
  - `test("Guardar variante leaves a pending chosen photo pending")`
- `presentation/product-photos-field.test.tsx`: `test("lays out twelve photos in a four by four box and says 12 de 12 fotos")`
- `app/routes/product-new` test: `test("a photo chosen for the Rojo variants before the first save is created with the product")`
- Removal: `test("no option value shows a photo button")` in the option editor test.

### Core integration (real database)

- `infrastructure/save-product.integration.test.ts`
  - `test("saves and reads back twelve photos at positions 0 to 11")`
  - `test("saves a chosen photo for every variant of a value and reads it back")`
  - `test("a save that removes a chosen photo and re-chooses another for one of its variants keeps the sent choice and clears the rest")`
  - `test("a save that changes a variant's price and photo writes both in one statement")`
  - `test("clears chosen photos in the same save that removes their photo")`
  - `test("rejects a chosen photo removed by an earlier save and writes nothing")`
  - `test("rejects a chosen photo of another product")`
  - `test("keeps a variant's chosen photo when a form that did not touch it saves")`
  - `test("deleting a variant drops its choice and keeps the photo in the product")`
- `infrastructure/create-product.integration.test.ts`: `test("creates variants with chosen photos among the new product's photos")`
- `infrastructure/product-assistant-edit.integration.test.ts`: `test("an assistant edit that removes a chosen photo clears the choice of its variants")`
- `presentation/photos.integration.test.ts`
  - `test("PUT answers each variant's photoId in the detail")`
  - `test("rejects a save with thirteen photos")`
- `infrastructure/variant-photo-repository.integration.test.ts`: `test("returns the variant's chosen photo, else the product primary, whatever the status")`
- `infrastructure/order-stock.integration.test.ts`: `test("a sale variant carries its chosen photo before the product primary")`
- Catalog read: `test("the catalog product read returns each active variant's chosen photo")` in the catalog repository integration test.
- Visual search: the base tests of `image-embeddings.integration.test.ts` pass unchanged.

### Mobile (Jest + React Native Testing Library)

- `variants-screen.test.tsx`
  - `test("Elegir foto in the menu opens the sheet for the selected variants")`
  - `test("reads Selecciona variantes para cambiar su precio, stock o foto a la vez")`
  - `test("shows the chosen photo thumbnail on each row when the product has photos")`
  - `test("Aplicar keeps the chosen photo pending until Guardar")`
  - `test("upload progress in Fotos does not re-render the variant rows")`
- `variant-photo-sheet.test.tsx`
  - `test("reads Para L / Azul with a single selected variant and hides the bulk line")`
  - `test("offers Sin foto with Se muestra la principal del producto")`
  - `test("explains there are no photos to choose")`
- `product-management-screen.test.tsx`
  - `test("saves a chosen photo with the product and answers the saved photo")`
  - `test("marks the row with the reload message when the chosen photo is no longer in the product")`
- `product-photos-strip.test.tsx`: `test("says Puedes agregar hasta 12 fotos on an empty product")`
- `variant-row-editor` test: `test("Guardar variante does not save a pending chosen photo and blocks Eliminar variante")`
- Removal: `test("no option value shows a photo button")` in `options-screen.test.tsx`.

### Web E2E (happy path)

- `tests/e2e/variant-photos.spec.ts`: `test("seller chooses a photo for the Rojo variants and sees it after reloading")`
- `tests/e2e/variant-photos-catalog.spec.ts`: `test("buyer picks Rojo, sees its photo large and the cart line shows it")`

### Pending manual checks

- Mobile on device: **⋮** → **Elegir foto**, sheet swipe-down closes without changes, row thumbnails at 40 px, VoiceOver/TalkBack read «foto 2 de 5».
- Web at 390 px: the variants table with 32 px thumbnails keeps no horizontal scroll; the «Fotos» 4 × 4 box with 12 photos.
- Catalog on a phone: the jump is instant and the track follows it in each of the six themes.

## 15. Limits and checks during implementation

- Verify the generated FK action (`ON DELETE RESTRICT`) and that Prisma accepts an optional relation over `(companyId, photoId)` with a required `companyId`; if it refuses, keep the relation and write the FK in the generated SQL by hand, with the reason in the migration comment.
- Verify that the migration file contains the hand-written `ProductPhoto_position_valid` replacement (`0..11`) and that `prisma migrate dev` reports no drift afterwards (Prisma ignores checks).
- Verify that the catalog track scroll is instant (no `scroll-behavior: smooth` on the track) when jumping.
- Verify that the web modal's «Guarda o descarta los cambios del producto» check reads the draft comparison that includes `photoId` ([5.8](#58-web-variant-modal-and-change-combination)).
- Verify the assistant read budget test with 12 photos at maximum lengths; if a sample exceeds 24 KB, the sample product's variant count is the one to lower in the documented guarantee, not the photo limit.
- Out of scope, as in the product draft: filtering the gallery, several photos per variant, choosing in the modal, the inline editor or through the AI assistant, uploading from the chooser, inheriting a photo for new sizes, a notice on removal, the variant photo on cards, store home or orders, resized images.
- Pre-existing, not required: `readSaleVariants` includes the whole `Product` row to reach its photos; a `select` would trim the cart read. T4 may do it while editing that line.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0  AI assistant tools at 12 photos            T1  Remove value photos; variant photo in contracts, shared editor and core
              (assistants presentation + docs)              (critical path)
                     │                                          │
Wave 2:              │                    ┌─────────────────────┼─────────────────────┐
                     │                    T2  Web form          T3  Mobile            T4  Storefront (jump, cart, checkout)
                     └────────────────────┴─────────────────────┴─────────────────────┘
Wave 3:  T5  Promote the drafts into the permanent docs
```

Files are disjoint inside each wave. T0 touches only `apps/core/src/features/assistants/` (the create and edit product tools, their texts, `products-tools.ts`, and the value photo hooks in `domain/write-audit.ts`, `domain/write-issues.ts`, `infrastructure/write-audit-repository.ts`, `presentation/tools/write-issue-texts.ts` and `product-writes-texts.test.ts`), `apps/core/src/composition/{assistant-write-issues.ts, assistant-photo-links.test.ts, assistant-photo-links.integration.test.ts}`, `docs/assistants.md`, `docs/images.md` and `docs/drafts/mcp-product-writes-value-photos.md`; T1 touches no file of T0. In wave 2, T2 owns the core web form and `apps/core/app/locales.ts`, T3 owns `apps/mobile`, and T4 owns the catalog, cart and checkout readers and the storefront components. At most three implementers run at once. T1 stays one task because removing value photos and changing the contract must land together for every app to compile; its diff is mostly restores.

### T0. AI assistant tools accept 12 photos

**Scope:** `.max(12, …)` and texts «hasta 12 links» / «de 1 a 12» / «de 0 a 12» in `create-product-tool.ts`, `create-product-texts.ts`, `edit-product-tool.ts`, `edit-product-texts.ts`; the budget samples with 12 photos in `create-product-tool.ts` and `products-tools.ts`, and their comments; remove main's assistant value photo hooks ([12.1](#121-removal-of-photos-per-option-value), row «AI assistant value photo hooks from `main`»: `"value_photos"` in `AuditField`/`auditFields` and the `write-audit-repository.ts` enum, `TOO_MANY_PHOTOS.value` in `write-issues.ts` and `src/composition/assistant-write-issues.ts`, the «<value> puede tener hasta N fotos» branch in `write-issue-texts.ts` and its case in `product-writes-texts.test.ts`); move the eight-link timeout tests in `src/composition/assistant-photo-links.test.ts` and `assistant-photo-links.integration.test.ts` to 12 links, with the current slots and deadline accepted as in [5.7](#57-ai-assistant-product-writes-modified-only-by-the-limit); `docs/assistants.md` (limits and the 24 KB guarantee lines) and `docs/images.md` («up to 8 images» becomes 12; Link imports states no link count, so its concurrency text stays); delete `docs/drafts/mcp-product-writes-value-photos.md`.

**Out of scope:** `features/products/**` (T1); any assistant tool that shows or chooses a variant's photo.

**Acceptance criteria:**
1. `crear_producto` with 12 photo links passes the schema; with 13 it is refused with the text that says 12.
2. `editar_producto` accepts 12 entries in `fotos` and in `agregar_fotos` and refuses 13.
3. The read budget tests pass with the 12-photo samples at maximum lengths.
4. `docs/assistants.md` and `docs/images.md` say 12 wherever they said 8 for product photos, and the value photos draft is gone.
5. `grep -rn "value_photos" apps/core/src` finds nothing; a too-many-photos issue reads «El producto puede tener hasta 12 fotos.».
6. Twelve links to a slow server end as `timeout` within the import deadline (unit and integration).
7. The AI assistant tests of [14](#14-tests) pass; `pnpm --dir apps/core lint` and `typecheck` are green.

**Depends on:** nothing. Runs in parallel with T1; a create of 9 to 12 photos through the assistant succeeds end to end once T1 is merged too (checked in the final verification).

### T1. Remove photos per option value and store a chosen photo per variant in core

**Scope:**
- The whole removal table of [12.1](#121-removal-of-photos-per-option-value) against the merge-base `e19c576f`, in core, web, mobile and shared, keeping the web variant modal, the removal of change combination and PR #546's code.
- Migration: delete the branch migration and model; generate `add_product_variant_photo` with the column, FK, index and the hand-written position check `0..11` ([7](#7-persistence)).
- Contract ([8](#8-contracts-between-applications)), limit 12 in the shared constant and its domain mirror.
- Shared editor: `keptPhotoIds`, `shared/variant-photos.ts`, row photo and bodies in `shared/product-variants.ts`, `ProductMeta.savedPhotoIds` passed by the existing save callers (web `product-detail.tsx`, mobile `product-operations.ts`).
- Core: domain types, `variantPhotoIssues`, plan (`variantFieldChanges[].photoId`), `saveProduct`, `createProduct`, repository read and write (field `UPDATE` with `set_photo`), request input, presenter, log fields ([5.1](#51-saveproduct-modified)–[5.3](#53-getproduct-modified), [13](#13-observability)); `edit-product-for-assistant.ts` compiles, `planProductPatch` pinned by its test ([5.7](#57-ai-assistant-product-writes-modified-only-by-the-limit)).

**Out of scope:** any chooser or row thumbnail UI; limit texts and the 4 × 4 box; catalog jump; cart and checkout readers; assistant tool schemas and texts (T0); permanent docs.

**Acceptance criteria:**
1. `grep -rniE "valuePhoto|value-photo|photoOfValue|alsoPhotos|productValuePhotos|ProductOptionValuePhoto" apps shared` finds nothing; the web form and the mobile options screen show no photo button next to a value; the option editor's **Listo** applies without waiting for photos (product AC 31).
2. The web variant modal tests and the existing variant E2E stay green; deleting a value's last variant from the modal confirms without «También sus fotos.»; `PUT …/variants/:id/combination` still answers `404` (product AC 32).
3. `PUT /api/products/:id` with `variants: [{ id: <S/Rojo>, …, photoId: <P2> }]` on a product with photos [P1, P2] answers `200` and the detail has `photoId: P2` on «S / Rojo» and `null` on the rest; `structureVersion` unchanged, `updatedAt` newer.
4. A save with `photoIds: [P1]` on that product answers «S / Rojo» with `photoId: null`; the same save sending `photoId: P1` for «S / Rojo» answers P1 (sent choice wins).
5. A save without `photoIds` choosing P2 after another save removed P2 answers `400 VALIDATION_ERROR` with `{ scope: "variant", variantId, field: "photoId", reason: "PHOTO_NOT_FOUND" }` and writes nothing; a `photoId` of another product is rejected the same way (product AC 14 core side, AC 28).
6. A form-shaped save that does not send «L / Azul» keeps its stored photo (product AC 13); deleting «L / Negro» drops its choice and keeps the photo in the product (product AC 30); deactivating and activating a variant keeps its choice (product AC 29, core side).
7. A create and a save with 12 photos succeed and read back positions 0 to 11; with 13 they answer `TOO_MANY_PHOTOS` (product AC 24, core side).
8. An assistant `editar_producto` whose `fotos` drops a chosen photo succeeds and clears the choice; visual search still identifies a product by any of its photos (product AC 33).
9. The tests of [14](#14-tests) under Shared, Core unit (domain, create, save, product patch) and Core integration (save, create, assistant edit, `photos.integration`) pass; `scripts/ci.sh` is green.

**Depends on:** nothing.

### T2. Web: choose a photo per variant in the product form, 12 photos

**Scope:** **Elegir foto** button after **Editar precio de compra** in `variants-card.tsx`; `variant-photo-chooser.tsx` dialog with the shared rules; 32 px row thumbnails (`loading="lazy" decoding="async"`) inside the combination cell and the row's accessible name; row rejection message and **Recargar producto** for `PHOTO_NOT_FOUND` on `photoId` (`product-editor-model.ts`, `messages.ts`); `ProductForm` passes the photo field to `VariantsCard`; «Fotos» box 4 × 4 and limit texts at 12 (`product-photos-field.tsx`, `locales.ts` es and pt-BR); every chooser text in `locales.ts`; `tests/e2e/variant-photos.spec.ts` and the 12-photo update of `products-photos-grid.spec.ts` if it asserts 8.

**Out of scope:** mobile; catalog, cart, checkout; core server changes (T1 already accepts the field); assistant tools.

**Acceptance criteria:**
1. Product AC 1, 3, 4, 5, 6 (seller side), 7, 8 (rows), 9 and 10 (form side), 11, 12, 14 (web), 24 (web), 26, 27, 29 (inactive row not selectable), 34 (web), 35 (seller side: a product without options shows no variants table and no **Elegir foto**) and 36 hold in the web form.
2. With «Blusa» [P1–P4] and Color × Talla: tapping the «Rojo» chip, **Elegir foto**, P2, **Aplicar**, **Guardar cambios** and reloading shows P2 on the three Rojo rows.
3. On a product being created, three photos uploaded and the third chosen for both Rojo variants before **Guardar producto**: the product opens with the Rojo rows on the third photo (product AC 3).
4. At 390 px the variants table with thumbnails has no horizontal scroll.
5. Every new text comes from `locales.ts`; no hardcoded user-facing string.
6. The web tests of [14](#14-tests) under Core web components and `variant-photos.spec.ts` pass.

**Depends on:** T1.

### T3. Mobile: choose a photo per variant in «Variantes», 12 photos

**Scope:** [10](#10-mobile): **Elegir foto** in the **⋮** menu, `variant-photo-sheet.tsx`, 40 px row thumbnails with the memoized row photo map and `expo-image`, accessible names, new heading, row rejection with **Recargar producto**, limit texts at 12, translations es and pt-BR.

**Out of scope:** web; core; the inline variant editor showing or changing the photo.

**Acceptance criteria:**
1. Product AC 2, 4, 5, 6 (seller side: after «Sin foto» the rows show the dashed empty square), 7, 8 (rows: **Hacer principal** on P2 keeps P2 on the rows), 9 and 10 (form side), 11, 12, 14 (mobile), 24 (mobile), 25, 26, 27, 29 (inactive row not selectable), 34 (mobile), 35 (seller side: a product without options shows no variants and no **Elegir foto**) and 36 hold on mobile.
2. Selecting only «L / Azul», **⋮** → **Elegir foto**, the sheet reads «Para L / Azul»; P1, **Aplicar**, **Guardar**: the web detail of «L / Azul» answers `photoId: P1` and no other variant changes.
3. While a photo uploads in «Fotos», progress updates do not re-render the variant rows (checked with a render counter in the test).
4. No hardcoded user-facing string; texts in `variant-editor-translations.ts` / `photo-strip-translations.ts`.
5. The Mobile tests of [14](#14-tests) pass; `pnpm --dir apps/mobile typecheck`, `lint` and `test` are green.

**Depends on:** T1.

### T4. Storefront: gallery jump, cart and checkout show the variant's photo

**Scope:** `StoredCatalogVariant.photoId`, `CatalogVariant.photoIndex`, `toCatalogProduct(stored, urls)` ([5.5](#55-findcatalogproduct-modified)); `gallery-jump.ts` over the read model's saved order and `CatalogGallery` `jumpTo` in the six layouts, fixtures and stories ([5.6](#56-gallery-jump-new)); `SaleVariant.imageId` and `refreshCart` with one batch resolve through the new facade method `products.resolveListImages` in `features/products/composition.ts`; `findVariantImages` ([5.4](#54-cart-and-checkout-photo-modified)); `tests/e2e/variant-photos-catalog.spec.ts` (data seeded through the product API).

**Out of scope:** seller forms; catalog card, store home and «Apariencia de la tienda» preview (keep the primary); orders.

**Acceptance criteria:**
1. Product AC 15–23, 29 (catalog side), 35 (cart and checkout side), and the catalog and cart parts of AC 8 (P2 made primary keeps Rojo on P2 in the jump and the cart) and AC 9 (after P2 is removed, the cart line and checkout row of «M / Rojo» show the primary) hold.
2. «Blusa» with Rojo variants on P2 and Negro on P3: «Rojo» shows P2 large with thumbnails P1 P2 P3 P4 unchanged; «M» moves nothing; «Negro» shows P3; «Azul» returns to P1; no reload.
3. The cart line of «M / Negro» shows P3 and the checkout row of its order shows P3; «M / Azul» (no photo) shows P1; a product without photos shows the initial block.
4. A cart with four variants of four colors resolves its photos with one image lookup.
5. The catalog card of «Blusa» still shows P1.
6. The tests of [14](#14-tests) for gallery jump, catalog gallery, catalog product, variant photos, cart, order stock and `variant-photos-catalog.spec.ts` pass.

**Depends on:** T1.

### T5. Promote both drafts into the permanent docs

**Scope:** following the Documentation skill, rewrite the still-valid rules into `docs/products.md` (Photos: limit 12 and the position check; «Photos per option value» replaced by the variant's chosen photo, chooser and rules; model and persistence lines), `docs/public-catalog.md` (gallery jump, no reordering, accessible names), `docs/checkout.md` (Product thumbnails: variant photo, else primary), `docs/image-product-search.md` (back to product photos only); delete `docs/drafts/fotos-por-variante.md` and `docs/drafts/fotos-por-variante-technical.md`. Update repository memory with the Happy Memory Maintainer skill (product photo positions `0..11`, variant photo storage as implemented).

**Out of scope:** code; `docs/assistants.md` (T0).

**Acceptance criteria:**
1. No permanent doc mentions value photos or an 8-photo limit for products.
2. Each rule of the product draft that shipped appears once in its permanent doc, with links between them.

**Depends on:** T0, T2, T3, T4.

### Final verification

On the integration branch after T5: `scripts/ci.sh` green; an assistant `crear_producto` with 12 photo links creates the product; the manual checks of [14](#14-tests) on a device and at 390 px; screenshots of the chooser (web and mobile), the variants table with thumbnails and the catalog jump in the pull request description.

## 17. Questions decided by the review gate

No question went to the founder. The architecture review gate (design and performance reviewers, round 2, 2026-12-11) approved the design with no blockers and agreed with the two items the product draft left to implementation.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Does choosing or clearing a variant's photo raise `structureVersion`? | No. A photo-only save sets `updatedAt` and leaves `structureVersion` alone. | Writer; both reviewers agreed (gate round 2) | A stale form that chose a photo another save removed is caught by the membership rule under the product row lock (`PHOTO_NOT_FOUND` on that row), so the structure version does not need to cover photos; the change adds no read or lock. | Raising `structureVersion` on any photo change: every stale form would get `PRODUCT_CHANGED` for an unrelated photo edit. |
| What happens to the branch's value photo migration and data? | `20261211041050_add_product_option_value_photos` is deleted and replaced by one new migration `add_product_variant_photo`, which also carries the position check `0..11`. | Writer; both reviewers agreed (gate round 2) | It never reached `main` nor a shared environment, and there is no production data to keep. | Migrating value photos into variant choices; keeping the `ProductOptionValuePhoto` table. |

Round-2 suggestions applied when closing: main's assistant value photo hooks removed in T0; product AC 6, 8 (rows) and the seller part of 35 cited in T2 and T3; the migration lock footprint stated as held until commit; the cart reaches `listImages` through `products.resolveListImages`; `get.test.ts` deleted; link imports at 12 accepted with the current slots and deadline, and their timeout tests moved to 12.
