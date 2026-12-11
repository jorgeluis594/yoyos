# Photos per option value and the web variant modal: technical design

**Status:** design closed, pending implementation. Approved by the architecture gate in round 2 (2026-12-10); the decisions it accepted are in [17](#17-decisions-accepted-by-the-review-gate) for the founder to confirm in the pull request. Based on `docs/drafts/fotos-por-variante.md`. Base: branch `jorgeluis594/fotos-por-variante-picker-en-el-formular` at `d40309aa` (code identical to `main` at `e31fbb44`; the branch only adds the product draft).

## 1. Technical goal

Core stores up to 8 ordered photos per option value, next to the product's 8 general photos, and accepts them in the same create and save as the rest of the product, all or nothing. The web and mobile forms upload value photos through the existing image API inside the option editor and send only image ids per value. The public catalog product page receives the general photos and the photos of every shown value and reorders the gallery by the featured value. Visual search indexes value photos as photos of the product. The web edits a saved variant in a modal over the product form, and the change-combination operation disappears from core, the contract and the web.

```text
seller form (web | mobile)
  option editor working copy ── POST /api/images ──> Image (existing)
  Listo → form pending state
  Guardar → POST/PUT /api/products { options[].values[].photoIds? }
core products
  createProduct / saveProduct ── under Product row lock ──> ProductPhoto + ProductOptionValuePhoto (new)
  product_photos_added (existing event) ──> indexProductPhotos (general + value photos)
catalog
  findCatalogProduct ──> CatalogProduct { photoUrls, valuePhotos } ──> catalogGalleryPhotos(selection) ──> CatalogGallery
web variant modal ── fetcher ──> routes/product-variant.tsx action (update | status | delete) ── PATCH-like use cases (existing)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Storage | New tenant table `ProductOptionValuePhoto` (`companyId`, `productId`, `optionId`, `valueId`, `imageId`, `position`), mirroring `ProductPhoto`. `ProductPhoto` does not change. |
| Removal with the value | Composite foreign key to `ProductOptionValue` with `ON DELETE CASCADE`: every path that deletes a value (editor save, delete variant dropping a value without variants, deleting an option) removes its photos without new code. Files are never erased. |
| Repeat rule | «Same image once in the whole product» is a domain rule checked under the product row lock across the general list and every value list. The database adds `UNIQUE (companyId, productId, imageId)` on the new table (repeats among values); a repeat between a general and a value list is guaranteed by the domain only. |
| Contract | `options[].values[].photoIds` (optional) in create and save requests; `options[].values[].photos` (`{ id, url }[]`, required, max 8) in every detail response. Changed in place, no versioning (no production data). |
| Untouched semantics | On save, a value's omitted `photoIds` means untouched for a saved value and none for a new one; present means the whole ordered list. Clients send it only for values whose list differs from the loaded one, as for general photos. |
| Issues | Reuse `TOO_MANY_PHOTOS`, `DUPLICATE_PHOTO` and `PHOTO_NOT_FOUND` with `scope: "value"`, `field: "photoIds"`, `optionIndex`, `valueIndex`, `valueId` and, for a photo, `index` into that value's sent list. No new scope, reason or code. |
| `structureVersion` | Value photo changes never raise it, like general photos. A save naming a value that another device deleted already fails as `409 PRODUCT_CHANGED` because the deletion was structural. Between two forms that changed the same value's photos, the last save wins. |
| Visual search | The existing `product_photos_added` event is published when a create or save adds any general or value photo; `indexProductPhotos`, the recovery listing and the nearest-image query read general and value photos together. On equal distance a general photo ranks before a value photo (`source, position`, no extra joins). |
| Catalog read model | `CatalogProduct.photoUrls` stays the general photos only (cart line and card keep the primary). New `CatalogProduct.valuePhotos`: shown values with at least one resolved photo, options in saved order, values in saved order. |
| Gallery order | One pure function `catalogGalleryPhotos(product, selection)` in `features/catalog/presentation/` computes the featured value and the ordered photos; the gallery jumps to the first photo when the featured value changes. |
| Editor state | One shared pure model `shared/product-value-photos.ts` for both apps: per value a `PhotoField` (the existing `shared/product-photos.ts` model) in two layers, `applied` (form pending) and `working` (open option editor). Uploads started in the option editor live only in `working`. |
| Upload queue | One queue per form (2 jobs, 2 minutes, `photoUploadSettings`) serves the general field and every value, addressed by photo key. Web: a form-level hook; mobile: the `ProductEditorProvider`. |
| Web variant modal | `routes/product-variant.tsx` keeps its action (update, status, delete) and becomes a resource route; its loader redirects to the product page. The modal submits to it with a fetcher and adopts the answered variant into the form draft. |
| Change combination | Removed in place: route `PUT …/variants/:variantId/combination`, `changeCombinationRequestSchema`, `changeVariantCombination`, `CombinationPlan`, `applyCombinationChange`, the `change_combination` action name, its log event and the web button and dialog. |
| Shared file across parallel tasks | Only `apps/core/app/locales.ts`, with a fixed insertion anchor per task in both languages (T2 after `productPhotos`, T4 after `catalogProduct`); the coordinator resolves any residual conflict at merge. |
| Web modal and the form | The web adopts answers keeping the row's typed stock (`adoptVariantKeepingStock`); the product page does not revalidate after a modal update and reloads once, through the default revalidation, after a modal delete. |
| Deferred with real risk | Resized gallery images (page weight grows with value photos). Flagged in the product draft; no Todoist task yet. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `ProductPhoto` table | `apps/core/prisma/schema.prisma`, migration `20261028043506_add_product_photos` | PK `(companyId, productId, position)`, unique `(companyId, productId, imageId)`, index `(companyId, imageId)`, FKs Product CASCADE and Image RESTRICT, company RLS. Reused as the pattern. |
| `ProductOptionValue` | same schema | `@@unique([companyId, optionId, id])`; FK to `ProductOption` with CASCADE. Target of the new FK. |
| `ProductPhotos`, `parseProductPhotos`, `samePhotos` | `features/products/domain/photos.ts`, `domain/product.ts` | Limit 8 and repeats inside one list. Reused for each value list. |
| `planProductSave`, `ProductStructureChange.photos` | `features/products/domain/product-structure.ts` | Diff of the whole save; photos only when changed; never raises `structureVersion`. Extended. |
| `saveProduct`, `createProduct` | `features/products/application/save-product.ts`, `create.ts` | Lock, plan, `missingPhotos`/`photoIssues` against `findImages`, publish `product_photos_added` after commit when photos were added. Extended. |
| `getProduct` (`Detail`) | `features/products/application/get.ts` | Resolves photo URLs; any unresolved photo fails the read as `IMAGE_NOT_FOUND`. Extended to value photos. |
| Product repository | `features/products/infrastructure/repository.ts` | Loads `ProductPhoto` rows; writes photos with one `DELETE` plus one `INSERT … unnest WITH ORDINALITY`. Extended. |
| Visual search | `infrastructure/image-embeddings.ts`, `application/index-product-photos.ts` | Four statements join `ProductPhoto` only. Extended. |
| `findVariantPhotos` | `application/variant-photos.ts` | Cart and checkout primary (general position 0). Unchanged. |
| Catalog product | `domain/catalog-product.ts`, `application/catalog-products.ts`, `infrastructure/catalog-products-repository.ts` | `photoUrls` from the general photos; card uses position 0. Extended with `valuePhotos`. |
| Catalog gallery | `apps/core/app/components/catalog-gallery.tsx`, six `app/storefront/layouts/*/product.tsx` | Receives `photoUrls`; «Ver foto…» texts are hardcoded Spanish. Changed. |
| Variant selection | `features/catalog/presentation/variant-selection.ts`, `app/storefront/use-product-purchase.ts` | `VariantSelection` (option name → value name). Reused. |
| Contracts | `shared/contracts/products.ts` | `photoIds` on create/save, `product.photos` on detail, issue scopes include `value`. Extended; change-combination schema removed. |
| Editor models | `shared/product-photos.ts`, `shared/product-variants.ts` | `PhotoField` model; `buildCreateProductBody`/`buildSaveProductBody` with `ProductMeta.photos`. Reused and extended. |
| Web form | `features/products/presentation/product-form.tsx`, `variants-card.tsx`, `option-editor.tsx`, `option-buffer.ts`, `product-photos-field.tsx`, `use-discard-guard.tsx`; routes `product-new.tsx`, `product-detail.tsx` | The upload queue lives inside `product-photos-field.tsx`; the option buffer holds typed names only. Changed. |
| Web variant page | `app/routes/product-variant.tsx`, `presentation/variant-detail*.tsx`, `variant-detail-model.ts` | Page with loader and action (update, combination, status, delete). Becomes modal plus resource route. |
| Mobile form | `apps/mobile/src/features/products/presentation/` (`product-editor-state.tsx`, `options-screen.tsx`, `use-photo-field.ts`, `product-photos-strip.tsx`, `create-product-screen.tsx`, `product-management-screen.tsx`, `variant-row-editor.tsx`); routes `apps/mobile/src/app/products/{new,[productId]}/options.tsx` | Photo queue per screen in `usePhotoField`; draft in `ProductEditorProvider`. Changed. Mobile has no change-combination code. |
| Change combination | `application/change-variant-combination.ts`, `domain/variant-rules.ts`, `infrastructure/variant-repository.ts`, `product-variant-actions.ts`, `presentation/variant-api-routes.ts`, `presentation/api-errors.ts`, `presentation/messages.ts` | Live for the web only. Removed. |

## 4. Gaps this design closes

1. No storage for photos per option value ([7](#7-persistence)).
2. Create and save cannot carry, validate or write value photos ([5](#5-use-cases), [8](#8-contracts-between-applications)).
3. The detail does not return value photos, so no form can load them ([5.3](#53-getproduct-modified)).
4. Visual search ignores any photo outside `ProductPhoto` ([5.4](#54-visual-search-modified)).
5. The catalog product page knows only general photos and has no featured value ([5.5](#55-findcatalogproduct-modified), [5.6](#56-catalog-gallery-order-new)).
6. Neither form has a value photo picker, a per-form upload queue or option-editor ownership of photo changes ([10](#10-mobile), [12](#12-code-organization)).
7. The web edits a saved variant on a separate page; change combination still exists ([5.7](#57-web-variant-modal), [5.8](#58-change-combination-removed)).

## 5. Use cases

### 5.1 `saveProduct` (modified)

Owner: products. `input`: `SaveProductInput`, whose `options[].values[]` gain `photoIds?: readonly ImageId[]`. `access`: `ProductAccess` (`{ companyId, userId }`). New or changed `deps`: none; `findImages` is reused with every added id of every list. Output: `SavedProduct` (detail with value photos). Errors: unchanged union; value photo problems are `VALIDATION_ERROR` issues.

Flow:
1. Lock the product row and load the aggregate, now with each value's `photoIds`.
2. Check `structureVersion`; a stale version returns `PRODUCT_CHANGED` before any photo check.
3. `planProductSave` parses each sent value list with `parseProductPhotos` (limit, repeats inside the list) and computes the final list of every value that remains after the save: sent list, else stored list for a saved value, else empty. Values the same save deletes (omitted from their option, or in a deleted option) have no final list, so their stored images never count in the repeat check.
4. `checkProductImages(generalFinal, valueFinals, sent)` (domain) reports an image that appears in two lists as `DUPLICATE_PHOTO` on the later sent occurrence in product order (general, then options and values in the sent order).
5. Every id not already stored anywhere in the product is looked up once with `findImages`; a missing one is `PHOTO_NOT_FOUND` on its list and index.
6. All issues are reported together with the plan, SKU, id and category issues.
7. A save whose only change is value photos is a change: `planProductSave` counts `valuePhotosChanged` in `changed`, so it sets `updatedAt` (the web form key `updatedAt:structureVersion` remounts and readers see the new state) and never `structureVersion`. `isEmptyChange` checks `change.valuePhotos.size === 0` explicitly, because its generic branch treats every other key as an array.
8. `applyStructureChange` writes value rows first (existing order), then `valuePhotos` for the values whose list changed, then general photos.
9. Reload the detail in the same transaction; commit.
10. After commit, publish `product_photos_added` when any general or value list gained an image the product did not have.

### 5.2 `createProduct` (modified)

Same as save for a product without stored state: every sent value list is parsed, checked across lists and against `findImages`; `values[].photoIds` omitted means none. The insert writes `ProductOptionValuePhoto` rows after the values. `product_photos_added` is published after commit when any list is non-empty.

### 5.3 `getProduct` (modified)

`Detail` gains per value `photos: readonly { id: ImageId; url: string }[]`. One `resolveImages` call covers general and value ids. Any unresolved image fails the read as `IMAGE_NOT_FOUND` (503), as for general photos: a form must never load a list missing a photo it would later save without it.

### 5.4 Visual search (modified)

`findPhotoIndexState`, `listProductsMissingEmbedding`, `indexedProductsQuery` and `nearestImagesQuery` read one product image set: `ProductPhoto` `UNION ALL` `ProductOptionValuePhoto`, exposed as one SQL fragment `productImagesSql` in `image-embeddings.ts` with two columns per row: `source` (0 for a general photo, 1 for a value photo) and the row's own `position`. Ties are broken by `source, position`, so a general photo ranks before a value photo without joining `ProductOptionValue` or `ProductOption` in `nearestImagesQuery`, the per-customer-image hot path; exact float ties practically never happen, so the order among value photos of different values is not specified. `findPhotoIndexState` orders the same way. `VisualCandidate` gains `source: "product" | "value"` next to `position`, and the identification log adds `chosenPhotoSource` next to `chosenPhotoPosition`. `indexProductPhotos` and its policy do not change. A value photo identifies the product (`VisualCandidate.productId`), never a variant.

### 5.5 `findCatalogProduct` (modified)

Owner: products, consumed by catalog through `products.findForCatalog`.
1. The repository `find` returns `StoredCatalogProduct.options[].values` as `{ name, photoIds }` (saved order) instead of names only.
2. Value photo ids of values that are not shown (no active variant uses them) are dropped before resolving; one `resolveImages` call then covers the general ids and the shown values' ids, so the public read and `images.report` only touch photos the page uses. Unresolved ids are reported and left out, as today.
3. `toCatalogProduct(stored, urls)` keeps `attributes` (names only, shown values) and builds `valuePhotos`: for each shown value with at least one resolved URL, `{ option, value, photoUrls }`, options then values in saved order. A value whose photos all failed is absent, so it counts as without photos.

### 5.6 Catalog gallery order (new)

`catalogGalleryPhotos(product: Pick<CatalogProduct, "attributes" | "photoUrls" | "valuePhotos">, selection: VariantSelection): CatalogGallery` in `features/catalog/presentation/gallery-photos.ts`. Pure, no I/O.

1. Featured value: walk `product.attributes` in order; the first attribute whose selected value has an entry in `valuePhotos`.
2. Without a featured value: general photos, then every `valuePhotos` entry in order.
3. With one: its photos, then general photos, then the other entries in order.
4. Returns `{ featuredKey: string | null; photos: readonly { url: string; value: string | null }[] }`; `featuredKey` is `option + "\u0000" + value`, compared by the gallery to decide the jump.

### 5.7 Web variant modal

No new use case. The modal uses the existing operations through `routes/product-variant.tsx`'s action: `updateVariant` (only changed fields; web never sends `stock`), `changeVariantStatus` and `deleteVariant`. The loader stops rendering a page and redirects to the product page (`302`), keeping the 404 for an id of another company or a missing product through the product page itself. `update` and `status` answer the full detail. `delete` no longer redirects to `…?variantDeleted=1` and reads no detail: it answers `{ intent: "delete", deleted: true }`, because the page reloads the product anyway.

- **Adopting an answer.** `adoptVariant` (shared, used by mobile) replaces the row's `stock` with the answered one, which would drop a stock typed in the table (product AC 26). The web form therefore adopts through `adoptVariantKeepingStock(draft, answered, variantId)` in `presentation/variant-modal-model.ts`: it reads the row's stock and `original.stock` before adopting and, when they differ, re-applies the typed stock with `setRow` after `adoptVariant`, so the row keeps it pending and the form still counts it as a change. A price pending from a bulk edit is sent by the modal and becomes saved through the normal adoption. `shared/product-variants.ts` does not change.
- **Revalidation.** `routes/product-detail.tsx` `shouldRevalidate` returns `false` when `formAction` is the variant route and the intent is `update` or `status`: the product loader does not re-run, so the `ProductForm` is not remounted and pending edits stay (product AC 24 and 26). After a successful `delete`, `shouldRevalidate` keeps the default, so the product loader runs exactly once (no explicit `revalidate()` call on top of it); the modal closes, the form had nothing pending (delete is offered only then), the reloaded detail (new `structureVersion` and `updatedAt`) remounts it without the variant, and the page shows «Variante eliminada.» from its own state instead of the `variantDeleted` search parameter, which goes away.
- **Old address.** The loader answers `302` to the product page for any variant id; the product page keeps today's 404 for a product of another company or a missing one.

### 5.8 Change combination (removed)

`changeVariantCombination`, `CombinationPlan` and its rules in `variant-rules.ts`, `applyCombinationChange`, `productVariantActions.changeCombination`, the `PUT /:variantId/combination` route, `changeCombinationRequestSchema` and `ChangeCombinationRequest`, the `"change_combination"` member of `VariantActionName`, its error mappings and messages, and the web intent `"combination"` are deleted. A request to the old route answers the router's `404`. `DUPLICATE_COMBINATION` stays (the editor save still uses it).

## 6. Domain and typing

| Type | Change | Justification |
| --- | --- | --- |
| `ProductOptionValue` (`domain/product.ts`) | Gains `photoIds: ProductPhotos` | The value owns its ordered list; the same branded list type because the invariant (≤ 8, no repeats, order) is identical. |
| `RawOption` values (save and create input) | Gain `photoIds?: readonly ImageId[]` | `undefined` = untouched (saved) or none (new); array = whole list. |
| `ProductStructureChange` | Gains `valuePhotos: ReadonlyMap<OptionValueId, ProductPhotos>` | Only values whose final list differs from the stored one, and new values with photos; `isEmptyChange` counts it. |
| `checkProductImages` (`domain/photos.ts`, new function) | `(lists: readonly Readonly<{ ref: PhotoListRef; ids: ProductPhotos; sent: boolean }>[]) => readonly ValidationIssue[]` | The one cross-list rule; `PhotoListRef = { kind: "product" } \| { kind: "value"; optionIndex; valueIndex; valueId }` maps each issue to its scope. |
| `StoredCatalogOption.values` | `readonly Readonly<{ name: string; photoIds: readonly ImageId[] }>[]` | The catalog needs each value's photos next to its name. |
| `CatalogProduct.valuePhotos` | `readonly Readonly<{ option: string; value: string; photoUrls: readonly string[] }>[]` | Separate from `photoUrls` so the card and cart keep the general primary. |
| `CatalogGallery` (catalog presentation) | `{ featuredKey: string \| null; photos: readonly { url; value: string \| null }[] }` | What the gallery renders and when it jumps; `value` feeds the accessible name. |
| `ValuePhotoSession` (`shared/product-value-photos.ts`) | `{ loaded: Record<valueId, readonly ImageId[]>; applied: Record<valueId, PhotoField>; working: Record<valueId, PhotoField> \| null }` | Both forms need the same apply/discard/blocker/save rules; `PhotoField` is reused per value. |
| `ProductMeta` (`shared/product-variants.ts`) | Gains `valuePhotos?: Readonly<Record<string, PhotosToSave>>` | Omitted = every value untouched, so callers compile unchanged until their task adds it. |

`shared/product-value-photos.ts` functions (pure, used by web and mobile):

```ts
export type ValuePhotoFields = Readonly<Record<string, PhotoField>>;
export type ValuePhotoSession = Readonly<{ loaded: Readonly<Record<string, readonly string[]>>; applied: ValuePhotoFields; working: ValuePhotoFields | null }>;
export type ValuePhotoBlocker = Readonly<{ valueId: string; kind: "uploading" | "failed"; key: string }>;

export function loadValuePhotos(options: ProductDetailResponse["product"]["options"]): ValuePhotoSession;
export function emptyValuePhotos(): ValuePhotoSession;
/** Starts the option editor's copy from the applied state; a value without an entry gets an empty field. */
export function openWorkingCopy(session: ValuePhotoSession): ValuePhotoSession;
export function updateWorkingField(session: ValuePhotoSession, valueId: string, change: (field: PhotoField) => PhotoField): ValuePhotoSession;
/** Applies the photo of `key` wherever it is (an upload answer); a key not found changes nothing. */
export function updatePhotoByKey(session: ValuePhotoSession, key: string, change: (field: PhotoField) => PhotoField): ValuePhotoSession;
/** The first value (in the given order) with a failed photo, else with an uploading one; failed wins. */
export function workingBlocker(session: ValuePhotoSession, valueOrder: readonly string[]): ValuePhotoBlocker | null;
export function hasWorkingChanges(session: ValuePhotoSession): boolean;
export function applyWorkingCopy(session: ValuePhotoSession): ValuePhotoSession;
/** Drops the copy; `cancelled` are the keys of uploading photos only in it, which the queue aborts. */
export function discardWorkingCopy(session: ValuePhotoSession): Readonly<{ session: ValuePhotoSession; cancelled: readonly string[] }>;
export function hasAppliedChanges(session: ValuePhotoSession): boolean;
/** Per value of the draft not marked for removal: `untouched` or the whole list; values absent from the draft are skipped. */
export function valuePhotosToSave(session: ValuePhotoSession, draft: EditorDraft): Readonly<Record<string, PhotosToSave>>;
export function markRejectedValuePhotos(session: ValuePhotoSession, issues: readonly ProductApiIssue[]): ValuePhotoSession;
```

| Layer | Types and authority |
| --- | --- |
| Domain (core) | `ProductPhotos` per value, `checkProductImages`; core is the authority for limit, repeats and ownership. |
| Application (core) | `saveProduct`, `createProduct`, `getProduct`, `findCatalogProduct`. |
| Contracts | `shared/contracts/products.ts`. |
| Editor (shared) | `shared/product-photos.ts` (one field), `shared/product-value-photos.ts` (all values, apply/discard), `shared/product-variants.ts` (body). Guide only; core decides. |
| Presentation | Forms, dialog, screen, gallery; never decide limits beyond the shared constants. |

## 7. Persistence

Migration `add_product_option_value_photos`, generated with the Prisma CLI per `.agents/skills/database-migrations/SKILL.md`:

```prisma
// Ordered photos of one option value; position 0 is the value's first photo. Removed with the value.
model ProductOptionValuePhoto {
  companyId String  @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company   Company @relation(fields: [companyId], references: [id])
  productId String  @db.Uuid
  product   Product @relation(fields: [companyId, productId], references: [companyId, id], onDelete: Cascade)
  optionId  String  @db.Uuid
  valueId   String  @db.Uuid
  value     ProductOptionValue @relation(fields: [companyId, optionId, valueId], references: [companyId, optionId, id], onDelete: Cascade)
  imageId   String  @db.Uuid
  image     Image   @relation(fields: [companyId, imageId], references: [companyId, id], onDelete: Restrict)
  position  Int

  @@id([companyId, valueId, position])
  @@unique([companyId, productId, imageId])
  @@index([companyId, imageId])
}
```

- `CHECK (position >= 0 AND position < 8)`, written in the migration SQL, as the table's last line of defense; the domain checks the limit first.
- Row level security enabled and forced with the same company policy as `ProductPhoto`.
- Back-relations on `Company`, `Product`, `ProductOptionValue` and `Image`.
- No data migration: existing values start without photos (no production data).
- Rows read are parsed with a Zod schema in the repository; positions must be contiguous from 0 per value or the read fails as `INVALID_STORED_DATA`.
- No `(companyId, productId)` index: the unique `(companyId, productId, imageId)` leads with it and serves the per-product read, the cascade from `Product` and the visual search branch.
- `productId` is not tied to the value's product by the database (the FK to the value is `(companyId, optionId, valueId)`). The repository writes `productId` from the locked product (`change.productId`), and the plan only emits value ids of that product's final options; the repository integration test checks the stored `productId` equals the value's product.
- Write: for the values in `change.valuePhotos`, one `DELETE … WHERE "companyId" = $companyId AND "productId" = $productId AND "valueId" = ANY($ids)` (on the primary key prefix, like the `ProductPhoto` delete) and one `INSERT … SELECT FROM unnest($valueIds, $optionIds, $imageIds, $positions)`: two statements whatever the number of values or photos, so the save keeps its fixed statement count.
- Order inside `applyStructureChange`: after value inserts and renames (FK target exists), after value and option deletes (their rows cascade), before the general photo write. A move of an image from Rojo to Azul inside one save works because the `DELETE` of both values runs before the `INSERT`.

## 8. Contracts between applications

`shared/contracts/products.ts`, changed in place:

```ts
const optionValueRequestSchema = z.strictObject({
  id: uuidSchema,
  name: z.string(),
  // Omitted = untouched (saved value) or none (new value); present = the whole ordered list. Limit and repeats are checked by core.
  photoIds: z.array(uuidSchema).optional(),
});
const optionRequestSchema = z.strictObject({ id: uuidSchema, name: z.string(), values: z.array(optionValueRequestSchema), valueForExistingVariants: uuidSchema.optional() });

const optionValueResponseSchema = z.object({ id: uuidSchema, name: z.string(), photos: z.array(productImageSchema).max(productPhotoLimits.maxPhotos) });
// checkProductDetail also rejects an image id repeated across product.photos and any value's photos.
```

- Removed: `changeCombinationRequestSchema`, `ChangeCombinationRequest`.
- Value photo issues (`422 VALIDATION_ERROR`):
  - `{ scope: "value", field: "photoIds", optionIndex, valueIndex, valueId, reason: "TOO_MANY_PHOTOS", maximum: 8 }`
  - `{ scope: "value", field: "photoIds", optionIndex, valueIndex, valueId, index, reason: "DUPLICATE_PHOTO" | "PHOTO_NOT_FOUND" }`
- A repeat between the general list and a value list is reported on the value entry when the value list was sent, otherwise on the general entry (`scope: "photo"`).
- `GET /api/products/:id`, `PUT`, `POST` answer and every variant action answer carry value photos. `503 IMAGE_NOT_FOUND` also covers an unresolved value photo.
- Each side validates: core the request (strict) and its own response before sending; web and mobile parse the response with `productDetailResponseSchema`.

## 9. Events and cross-feature integration

- `product_photos_added: { companyId, productId }` (existing) is now also published after a create or save that adds a value photo. Its handler (`products:index-images`, `indexProductPhotos`) indexes general and value photos. Failure windows are the existing ones: a failed publish or index is recovered by the scheduled recovery that lists products with a current photo without embedding, which now includes value photos.
- Catalog consumes `products.findForCatalog` (public composition); its own code (`browse-catalog.ts`) is unchanged because `CatalogProduct` only gains a field.
- Message-to-order photo lookups use `findNearestProductImages` and therefore recognize a product by a value photo with no change on their side. A visual match is added to an order only for a product with one sellable variant (`ambiguous_variant` otherwise), and value photos exist only on products with options, so a value photo match usually identifies the product without adding a line; product AC 41 asks only for the identification.
- Indexing cost: `indexProductPhotos` runs one job at a time and embeds every unindexed photo of the product sequentially, so a product with many value photos (realistically 8 + about 24, at most 8 + 720) holds the queue longer and delays other companies' indexing while it runs. Jobs are idempotent, so an expired long job resumes where embeddings are missing. No design change.

## 10. Mobile

| Layer | File | Change |
| --- | --- | --- |
| Domain | `domain/product.ts` | Option values carry `photos: readonly { id; url }[]`. |
| Infrastructure | `infrastructure/product-api.ts` | Maps value photos from the detail. Issue parsing keeps value photo issues for the form. |
| Application | `application/product-operations.ts` | Passes `valuePhotos` to `buildCreateProductBody`/`buildSaveProductBody`. |
| Presentation | `presentation/use-photo-uploads.ts` (new) | The per-form queue extracted from `use-photo-field.ts`: 2 jobs, 2 minutes, abort, prepare (`fitJpeg`), keyed by photo key, reporting to an `onFinished(key, result)` callback. |
| Presentation | `presentation/product-editor-state.tsx` | The provider owns the queue, the general `PhotoField` and the `ValuePhotoSession`; upload answers go through `updatePhotoByKey`. Leaving the products stack aborts every job. |
| Presentation | `presentation/use-photo-field.ts`, `create-product-screen.tsx`, `product-management-screen.tsx` | The general field reads and writes through the provider instead of a screen-local queue; behavior and texts unchanged. Dirty and **X** count `hasAppliedChanges`. |
| Presentation | `presentation/options-screen.tsx` | Opens the working copy on mount; value row photo button (44 px), spinner, warning icon and failure line; header **Listo** stays enabled for photo states and shows the top message with `workingBlocker`; **X**/back counts `hasWorkingChanges` in the existing guard and calls `discardWorkingCopy`; removal lines add «También sus fotos.». |
| Presentation | `presentation/value-photos-screen.tsx` (new), routes `apps/mobile/src/app/products/new/value-photos/[valueId].tsx` and `apps/mobile/src/app/products/[productId]/value-photos/[valueId].tsx` | «Fotos de Rojo» full screen without tab bar, the existing `ProductPhotosStrip` and sheets over the working field; back returns to «Opciones» without applying or discarding. |
| Presentation | `presentation/photo-save-errors.ts` | Maps value photo issues to the form-level message and marks the rejected thumbnails through `markRejectedValuePhotos`. |
| Presentation | `presentation/variant-row-editor.tsx` | The delete confirmation that drops a value adds «También sus fotos.» when the value has photos. |
| Presentation | `presentation/photo-strip-translations.ts`, `translations.ts` | Value texts in Spanish and Portuguese with singular forms. |

| Situation | Decision |
| --- | --- |
| App goes to background during uploads | As general photos today: jobs continue while the JS runtime lives; a timeout becomes a failed photo with **Reintentar**. |
| Save fails offline or in doubt | Existing form behavior; value photos stay applied and nothing is assumed saved. |
| No local persistence | Value photos are never stored on the device (online-only writes, as today). |

## 11. Transactions and concurrency

Save and create (one transaction, company scope, `PRODUCT_WRITE_TRANSACTION_TIMEOUT_MS`):
1. `SET app.company_id`; `SELECT … FROM "Product" … FOR UPDATE`.
2. Load the aggregate with general and value photos.
3. Check `structureVersion` (save).
4. Plan, validate (lists, cross-list repeats, ownership through `findImages`).
5. Write structure, value photos, general photos, stock, categories.
6. Reload the detail; commit; publish `product_photos_added` when images were added.

- The product row lock serializes every writer of the product, so the cross-list repeat rule and contiguous positions hold without a database constraint across the two tables.
- Two saves that changed the same value's photos: the second overwrites (last write wins); a save that did not touch a value's photos leaves them, including photos another device added.
- A value deleted by one device while another form adds photos to it: the second save carries the old `structureVersion` and is rejected with `PRODUCT_CHANGED`.
- Deleting a variant whose value is dropped: the existing variant transaction deletes the value; its photos cascade in the same transaction.
- The web modal's variant actions are the existing ones, under the same product row lock; they are not structural except delete, as today.

## 12. Code organization

| File | Change | Task |
| --- | --- | --- |
| `apps/core/prisma/schema.prisma`, `apps/core/prisma/migrations/<ts>_add_product_option_value_photos/` | New table, relations, RLS | T1 |
| `apps/core/src/features/products/domain/product.ts`, `photos.ts`, `product-structure.ts`, `validation.ts` | Value lists, `checkProductImages`, `valuePhotos` change | T1 |
| `apps/core/src/features/products/application/save-product.ts`, `create.ts`, `get.ts` | Value lists, lookups, publish, observer fields | T1 |
| `apps/core/src/features/products/infrastructure/repository.ts`, `image-embeddings.ts`, `product-seed.ts` | Read/write value photos; one product image set for visual search | T1 |
| `apps/core/src/features/products/domain/image-identification.ts`, `application/identify-products-in-image.ts` and their tests | `VisualCandidate.source`, `chosenPhotoSource` in `VisualDistances` | T1 |
| `apps/core/src/features/products/presentation/product-presenter.ts`, `request-input.ts` | Response and request mapping | T1 |
| `apps/core/src/features/products/composition.ts`, `product-editing.ts` | Log fields | T1 |
| `shared/contracts/products.ts`, `shared/product-variants.ts`, `shared/product-value-photos.ts` (new) and their tests | Contract, body builders, editor model | T1 |
| `apps/core/src/features/products/presentation/product-form.tsx`, `variants-card.tsx`, `option-editor.tsx`, `option-buffer.ts`, `product-photos-field.tsx`, `use-photo-uploads.ts` (new), `value-photo-button.tsx` (new), `value-photos-dialog.tsx` (new), `messages.ts`; `apps/core/app/routes/product-new.tsx`, `product-detail.tsx` | Web value photos | T2 |
| `apps/mobile/src/features/products/**` and the two new routes in `apps/mobile/src/app/products/` | Mobile value photos | T3 |
| `apps/core/src/features/products/domain/catalog-product.ts`, `application/catalog-products.ts`, `infrastructure/catalog-products-repository.ts`, `apps/core/src/features/catalog/presentation/gallery-photos.ts` (new), `apps/core/app/components/catalog-gallery.tsx`, `apps/core/app/components/catalog-gallery.test.tsx` (new), `apps/core/app/storefront/layouts/*/product.tsx`, `apps/core/app/storefront/storefront-fixtures.ts` | Catalog gallery | T4 |
| `apps/core/app/routes/product-variant.tsx`, `presentation/variant-detail.tsx`, `variant-detail-model.ts`, `variant-detail-dialogs.tsx`, `variant-modal.tsx` (new), `variant-modal-model.ts` and `variant-modal-model.test.ts` (new), `variants-card.tsx`, `product-form.tsx`, `apps/core/app/routes/product-detail.tsx`; removal files of [5.8](#58-change-combination-removed); `shared/contracts/products.ts` (removal only) | Modal and removal | T5 |
| `apps/core/app/locales.ts` | New keys at fixed anchors, in both the `es` and `pt` objects: T2 a `productValuePhotos` block right after the `productPhotos` block; T4 a `catalogGallery` block right after the `catalogProduct` block; T5 keys inside the existing `variantDetail` block. Any residual textual conflict is resolved by the coordinator at merge | T2, T4, T5 |
| Test fixtures that build a `ProductDetailResponse` or a mobile `Product` (found by `typecheck`; at least `presentation/product-form.test.tsx`, `product-photos-field.test.tsx`, `variant-detail.test.tsx`, `variant-detail-model.test.ts`, `app/routes/product-detail.test.ts(x)`, `product-new.test.ts(x)`, `product-variant.test.ts`, `product-variant-navigation.test.tsx`, mobile `infrastructure/product-api.test.ts` and screen tests with detail fixtures) | Add `photos: []` to every value so the required response field typechecks; no behavior change | T1 |

Capabilities between features: catalog keeps using `products.findForCatalog`; no new cross-feature capability.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `product_created` | info | products composition (existing) | existing + `["valuePhotoCount"]` |
| `product_saved` | info | products composition (existing) | existing + `["valuePhotoCount", "valuePhotoValuesChanged"]` |
| `product_save_rejected` | info | existing | existing `issueReasons` (now also from value photo issues) |
| `unable_to_read_product_option_value_photos` | error | `infrastructure/repository.ts` | `["companyId", "productId", "errorCode", "stage"]` (`INVALID_STORED_DATA` on non-contiguous positions) |
| `product_list_images_unavailable` | error | products composition (existing `images.report`) | unchanged `["count", "codes", "imageIds"]`; unresolved value photos of the catalog page are reported like general ones |
| `product_variant_combination_changed` | — | removed | — |
| `unable_to_change_product_variant`, `product_variant_updated`, `product_variant_status_changed`, `product_variant_deleted`, `product_variant_action_rejected`, `product_variant_action_failed` | existing | `routes/product-variant.tsx`, `product-variant-actions.ts` | unchanged; the modal keeps them, only the `combination` intent and action name disappear |
| Visual identification outcome (`VisualDistances`, logged by the existing image identification events) | existing | `identify-products-in-image.ts` | existing + `["chosenPhotoSource"]` |

Never logged: names, value names, URLs, image bytes, prices, SKUs, stock counts.

## 14. Tests

### Unit (core)

`domain/photos.test.ts`
- `test("rejects a value list longer than 8 photos with TOO_MANY_PHOTOS on that value")`
- `test("reports an image listed in the general photos and in a value on the value entry when both lists were sent")`
- `test("reports an image repeated in two values on the later value in option order")`
- `test("reports a repeat against an untouched stored list on the sent list")`

`domain/product-structure.test.ts`
- `test("keeps a saved value's photos when the save omits its photoIds")`
- `test("plans a value photo change without raising structureVersion")`
- `test("plans no value photo write when the sent list equals the stored one")`
- `test("gives a new value without photoIds an empty list")`
- `test("drops a deleted value's photos from the plan without a separate write")`
- `test("an image moving from a deleted value to another value is not a repeat")`
- `test("a save that changes only value photos sets updatedAt and is not an empty change")`

`application/save-product.test.ts`
- `test("rejects a value photo of another company as PHOTO_NOT_FOUND with the value and index")`
- `test("publishes product photos added after commit when only a value photo was added")`
- `test("publishes nothing when the save only removes value photos")`
- `test("rejects a stale structure version before checking value photos")`

`application/create.test.ts`
- `test("creates a product with photos on two values of one option")`

`application/get.test.ts` (new)
- `test("fails the detail as IMAGE_NOT_FOUND when a value photo cannot be resolved")`

`domain/catalog-product.test.ts` (T4)
- `test("lists value photos only for values with an active variant")`
- `test("does not resolve photos of values that are not shown")` (`catalog-products.test.ts`)
- `test("leaves out a value whose photos all failed to resolve")`
- `test("keeps photoUrls as the general photos when values have photos")`

`features/catalog/presentation/gallery-photos.test.ts` (T4)
- `test("orders general photos then value photos when nothing is selected")`
- `test("puts the selected value's photos first and keeps the rest in order")`
- `test("features the first option in saved order whose selected value has photos")`
- `test("has no featured value when the selected values have no photos")`
- `test("starts with value photos when the product has no general photos")`

`app/components/catalog-gallery.test.tsx` (T4)
- `test("changing the featured value shows its first photo large at once")` (AC 18)
- `test("a selection that keeps the featured value leaves the large photo where the buyer swiped")` (AC 19)
- `test("thumbnails of value photos carry the value in their accessible name")` (AC 18)
- `test("thumbnails load lazily after the large photo")`

### Unit (shared)

`shared/product-value-photos.test.mjs`
- `test("opens a working copy with the applied photos of every value")`
- `test("applies the working copy to the form state")`
- `test("discarding returns the keys of uploads that exist only in the working copy")`
- `test("names the failed value before an uploading one in the blocker")`
- `test("sends only the values whose list differs from the loaded one")`
- `test("skips values marked for removal when building what to save")`
- `test("marks the rejected thumbnail of the value named by the issue")`

`shared/contracts/products.test.mjs`
- `test("accepts a value without photoIds in a save request")`
- `test("rejects a detail that repeats an image across the general and a value list")`

`shared/product-variants.test.mjs`
- `test("puts photoIds only on the values with a set list")`

### Unit (web components, T2, T5)

- `test("the option's Listo applies nothing and focuses Rojo's photo button while a Rojo photo uploads")`
- `test("Eliminar on a new option with a value photo asks to discard and cancels its upload")`
- `test("Editar on another option with value photo changes asks to discard")`
- `test("the value row shows the failure line when a photo failed")`
- `test("the dialog is titled «Fotos de este valor» when the value name is empty")`
- `test("the product form counts applied value photos as unsaved changes")`
- `test("marking Azul with its trash icon while Color is open marks its photos in the form and Deshacer restores them without Listo")` (T2, AC 9)
- `test("leaving the form after applying a marked Rojo photo asks to discard, and mark then Deshacer leaves without asking")` (T2, AC 11)
- `test("the value removal line adds «También sus fotos.» when Azul has photos")` (T2, AC 14)
- `test("the option removal line mentions the photos of its values only when they have photos")` (T2, AC 14)
- `test("clicking a saved row opens the variant modal without asking to discard")` (T5)
- `test("the modal shows a pending bulk price and stops it being pending after saving")` (T5)
- `test("the modal keeps the table's pending stock after saving a price")` (T5)
- `test("the modal offers Eliminar variante only without pending product edits")` (T5)
- `test("Escape with a typed SKU asks to discard only the modal's values")` (T5)
- `test("rows of a marked value do not open the modal")` (T5)
- `test("combinations do not open the modal while an option editor is open")` (T5)
- `test("saving in the modal without connection shows the connection message and keeps the typed values")` (T5, AC 30)
- `test("deleting the last variant of Azul says its photos go too, closes the modal and shows the form without Azul")` (T5, AC 33)
- `test("adopting a saved price keeps the stock typed in the table pending")` (T5, AC 26; `variant-modal-model.test.ts`)
- `test("adopting an answer leaves the row's stock notice as it was")` (T5; guards the `stockNotice` side effect of `setRow`)

`app/routes/product-variant.test.ts` and `product-detail.test.ts` (T5)
- `test("opening the old variant address redirects to the product page")` (AC 31)
- `test("the product page does not revalidate after a variant update from the modal")` (AC 24, 26)
- `test("the product page reloads once after a variant delete from the modal")` (AC 33)

### Integration (core, real database)

`infrastructure/save-product.integration.test.ts`
- `test("saves and reloads photos of two values in order")`
- `test("deleting a value removes its photos and keeps the image rows")`
- `test("deleting a variant that drops its value removes the value's photos")`
- `test("a save that omits a value's photos keeps photos another save added")`
- `test("moves an image from one value to another in one save")`
- `test("the save statement count does not grow with value photos")`
- `test("a save that changes only Rojo's photos moves updatedAt and keeps structureVersion")`
- `test("stored value photo rows carry the product of their value")`

`presentation/api-routes.integration.test.ts`
- `test("PUT returns value photos in the detail")`
- `test("PUT rejects 9 photos on a value with a value-scoped TOO_MANY_PHOTOS issue")`
- `test("POST rejects the same image in the general list and a value")`

`infrastructure/image-embeddings.integration.test.ts`
- `test("lists a product whose only unindexed photo is a value photo")`
- `test("finds a product by the embedding of a value photo")` (AC 41)
- `test("ranks a general photo before a value photo at equal distance")`

`infrastructure/hidden-filter-plans.integration.test.ts` (benchmark, T1)
- `test("nearest images and indexed products plans stay on the company indexes with value photos seeded and analyzed")` — the fixture seeds a few photos per value on part of the products and runs `ANALYZE "ProductOptionValuePhoto"` before explaining both statements.

Schema (with the migration)
- `test("rows of value photos are invisible to another company")`

`presentation/variant-api-routes.integration.test.ts` (T5)
- `test("the change combination route no longer exists")`

`infrastructure/catalog-products-repository` (T4, existing integration file of catalog reads)
- `test("the catalog product carries value photos in option and value order")`

### Mobile (Jest + RNTL, T3)

- `test("Opciones header Listo stays enabled and shows the wait message while a Rojo photo uploads")`
- `test("Opciones header Listo stays disabled for an option name error")`
- `test("X with a value photo asks to discard and cancels the upload")`
- `test("back from Fotos de Rojo keeps the uploads in Opciones")`
- `test("the general field and value photos share two upload jobs")`
- `test("a save rejected for a Rojo photo shows the form message and marks Rojo's row")`
- `test("saving sends photoIds only for the values whose photos changed")`
- `test("marking a saved Rojo photo and undoing it leaves the product form without unsaved changes")` (AC 11)
- `test("the Rojo row shows «1 foto no se subió. Tócala para ver por qué.» after a failed upload")` (AC 12)
- `test("the value removal line adds «También sus fotos.» when Azul has photos")` (AC 14)
- `test("deleting the last variant of a value with photos says its photos go too")` (AC 33, mobile inline editor)

### Web E2E (happy path)

`tests/e2e/value-photos.spec.ts`
- `test("a seller adds two photos to Rojo, saves, and sees them on Rojo after reloading")` (T2)
- `test("a buyer chooses Rojo and the large photo jumps to Rojo's first photo")` (T4, product with value photos created through the API)
- `test("a seller edits a variant's price in the modal without leaving the product")` (T5)

### Manual checks

- Mobile on Android and iOS: camera and gallery into «Fotos de Rojo», back gesture, upload continuing while returning to «Opciones», `TalkBack`/`VoiceOver` focus to the photo button on a blocked **Listo**.
- Web phone width: 44 px value photo button, dialog grid, modal scroll.
- Catalog on a phone with mobile data: jump latency on a product with many value photos.

## 15. Limits and checks during implementation

- Check the `CHECK` constraint and the composite FK to `ProductOptionValue` in the generated SQL; Prisma does not generate the `CHECK`, so it is added in the migration file.
- Check that `catalog-gallery.tsx`'s hardcoded «Ver foto…» texts move to locales when T4 touches them (i18n guardrail).
- The visual search benchmark (`hidden-filter-plans.integration.test.ts`) seeds and analyzes value photos (T1), so a plan regression from the `UNION ALL` (a join not pushed into the branches) fails a test instead of passing against an empty table.
- Out of scope: per-combination photos, filtering the gallery, drag reorder, choosing from uploaded photos, cart/checkout value photos, resized images, primary fallback from value photos.
- `docs/products.md`, `docs/public-catalog.md` and `docs/image-product-search.md` are updated when the feature is merged (promotion of both drafts), not by the tasks.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 core data, contracts and use cases
Wave 2:  T2 web form value photos  ║  T3 mobile form value photos  ║  T4 catalog gallery     (all after T1, in parallel)
Wave 3:  T5 web variant modal and removal of change combination                         (after T1 and T2)
```

T5 waits for T2 because both change `variants-card.tsx`, `product-form.tsx` and `apps/core/app/routes/product-detail.tsx`. Inside wave 2 the only shared file is `apps/core/app/locales.ts`, with fixed insertion anchors per task ([12](#12-code-organization)); the coordinator resolves any residual conflict at merge. Every task keeps `lint`, `typecheck` and tests green on its own: T1 makes `ProductMeta.valuePhotos` optional and updates every test fixture that builds a detail response.

### T1. Core data, contracts and use cases

**Scope:** migration and table; detail-response test fixtures of web and mobile (`photos: []` per value); visual search benchmark seeding and analyzing value photos; domain value lists and `checkProductImages`; `createProduct`, `saveProduct`, `getProduct`; repository read/write; visual search over general and value photos; presenter and request mapping; contracts (`photoIds` per value, `photos` per value, detail refine); `shared/product-variants.ts` body builders with optional `valuePhotos`; new `shared/product-value-photos.ts` with tests; log fields.
**Out of scope:** any form UI, the catalog read model and gallery, the variant modal, removal of change combination.
**Acceptance criteria:**
1. `PUT /api/products/:id` with «Rojo» `photoIds: [A, B]` answers the detail with Rojo's photos `[A, B]` and `structureVersion` unchanged.
2. A second `PUT` that omits Rojo's `photoIds` leaves `[A, B]`.
3. `photoIds` with 9 ids on Rojo answers `422` with `{ scope: "value", reason: "TOO_MANY_PHOTOS", maximum: 8, valueId: Rojo }`.
4. Image A in `photoIds` and in Rojo answers `422 DUPLICATE_PHOTO` on Rojo's index 0.
5. An image of another company in Azul answers `422 PHOTO_NOT_FOUND` with Azul's `valueId` and index.
6. Saving without «Azul» (deleted value) removes Azul's photo rows; the `Image` row remains.
7. After adding a value photo, `product_photos_added` is published and the image gets an embedding; `findNearestProductImages` returns the product for that embedding.
8. `GET` with an unresolvable value photo answers `503 IMAGE_NOT_FOUND`.
9. A save that changes only Rojo's photos moves `updatedAt`.
10. Product acceptance criteria 17 (an untouched value keeps another device's photo), 40 (the same image in general and Rojo is rejected) and 41 (a value photo identifies the product).
11. `lint`, `typecheck` and every existing test pass with the fixture updates of [12](#12-code-organization); the visual search benchmark passes with value photos seeded.
**Tests:** the T1 titles of [14](#14-tests) (domain, application, shared, contracts, integration, schema).
**Depends on:** nothing.

### T2. Web form value photos

**Scope:** form-level upload queue (`use-photo-uploads.ts`) shared by the «Fotos» field and value photos; `ValuePhotoSession` in `ProductForm`; value photo button in the option editor value rows (32/44 px, spinner, warning, failure line, accessible names); «Fotos de Rojo» dialog reusing the «Fotos» box with value texts; option **Listo** blocker; **Eliminar**/**Editar**/leave guards for working changes; product discard guard counting applied value photos; removal lines with «También sus fotos.»; save body with `valuePhotos`; save rejection mapping (open the option, focus Rojo's button, mark thumbnails); the delete-variant confirmation sentence is T5's.
**Out of scope:** variant modal, mobile, catalog.
**Acceptance criteria:** product acceptance criteria 1, 3, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16 on web, and 37 for web.
**Tests:** web component titles of [14](#14-tests) not marked T5, and the T2 E2E.
**Depends on:** T1.

### T3. Mobile form value photos

**Scope:** per-form queue in `ProductEditorProvider`; general field moved onto it unchanged; `ValuePhotoSession` in the provider; value photo button in «Opciones»; «Fotos de Rojo» screen and its two routes; header **Listo** rule and top message; **X**/back guard; product form dirty; save body; save rejections; removal lines and the delete-variant confirmation sentence; texts ES/PT.
**Out of scope:** web, catalog, change combination (no mobile code exists).
**Acceptance criteria:** product acceptance criteria 2, 4, 5, 10, 11, 12 (mobile text), 13, 14, 15, 16, 33 (mobile inline editor confirmation) and 37 on mobile.
**Tests:** mobile titles of [14](#14-tests).
**Depends on:** T1.

### T4. Public catalog gallery

**Scope:** lazy-loaded thumbnails; `StoredCatalogProduct` value photos in the repository; `toCatalogProduct` `valuePhotos`; `findCatalogProduct` resolving value photos; `catalogGalleryPhotos`; `CatalogGallery` taking ordered photos and `featuredKey`, jumping on change, accessible names with the value, lightbox order; the six layouts passing `purchase.selection`; gallery texts moved to locales; storefront fixtures.
**Out of scope:** cart, checkout, card, store home (unchanged by design).
**Acceptance criteria:** product acceptance criteria 18, 19, 20, 21, 22, 23, 38, 39; thumbnails use `loading="lazy"` (as the track slides already do), so opening a product with 8 colors × 3 photos downloads only what is on screen.
**Tests:** catalog titles of [14](#14-tests) and the T4 E2E.
**Depends on:** T1.

### T5. Web variant modal and removal of change combination

**Scope:** `adoptVariantKeepingStock` in `variant-modal-model.ts`; `shouldRevalidate` of `routes/product-detail.tsx` skipping modal updates and keeping the default revalidation (one reload) after a modal delete, whose action answers `{ deleted: true }` without reading the detail (the `variantDeleted` parameter goes away); `variant-modal.tsx` with today's variant page content (price, purchase price, SKU, volume prices view inside, QR and **Imprimir**, status, delete, read-only stock), opened from saved rows of `variants-card.tsx`; `routes/product-variant.tsx` as action-only resource route with a redirecting loader; adoption of answered variants into the form; reload after delete; delete confirmation adding «También sus fotos.»; removal of change combination from core, contract, messages, errors and web.
**Out of scope:** mobile inline editor (unchanged), value photos UI.
**Acceptance criteria:** product acceptance criteria 24 to 36 (33 for web); the product page does not revalidate after a modal update and reloads once, through the default revalidation, after a modal delete; the variant action logs stay, without the `combination` intent.
**Tests:** T5 titles of [14](#14-tests) and the modal E2E.
**Depends on:** T1, T2.

### Final verification

Manual checks of [14](#14-tests) on devices and a phone-width browser; results go in the pull request description.

## 17. Decisions accepted by the review gate

The architecture gate (design reviewer in place of the founder, and performance reviewer) approved this design in round 2 on 2026-12-10. No question was asked: the two points the product draft left «to be resolved in implementation» are decided in [2](#2-decisions), [11](#11-transactions-and-concurrency) and [5.8](#58-change-combination-removed). The founder confirms the items below in the final pull request.

| Decision | Decided by | Outcome |
| --- | --- | --- |
| Value photos live in a new table `ProductOptionValuePhoto` that cascades with the value; `ProductPhoto` is untouched. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| The cross-list repeat rule is enforced by the domain under the product row lock; the database enforces repeats among values only. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| `photoIds` goes inside each value of the option request; omitted means untouched (saved value) or none (new value). | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| Value photo issues reuse the existing reasons with `scope: "value"`; no new codes. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| Value photo changes never raise `structureVersion`; last save wins per value. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| `product_photos_added` also fires for value photos; visual search reads one product image set with general photos ranked first. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| `CatalogProduct.photoUrls` stays general-only; value photos travel in a new `valuePhotos` field. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| One upload queue per form for general and value photos (web form hook; mobile provider). | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| The option editor's **Listo** blocker counts every value of the working copy, marked ones included. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| The web variant page route survives only as an action endpoint for the modal; its address redirects to the product page. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| Change combination is deleted in core, contract and web; the old route answers 404. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| T5 runs after T2 because both change the same form files. | Design and performance reviewers, gate round 1; reconfirmed in round 2 | Accepted as written |
| Among value photos, visual search ties are broken only by `source, position` (no option/value order), and the identification outcome gains `chosenPhotoSource`. | Design and performance reviewers, gate round 2 | Accepted as written |
| The web modal adopts answers through a web-only helper that keeps the table's typed stock; `shared/product-variants.ts` `adoptVariant` does not change. | Design and performance reviewers, gate round 2 | Accepted as written |
| The variant delete action answers `{ deleted: true }` instead of redirecting; the product page reloads once through the default revalidation and shows «Variante eliminada.» from its own state. | Design and performance reviewers, gate round 2 | Accepted as written |
| A save that changes only value photos moves the product's `updatedAt`. | Design and performance reviewers, gate round 2 | Accepted as written |
| Catalog gallery thumbnails load lazily (T4). | Design and performance reviewers, gate round 2 | Accepted as written |

Suggestions accepted from the round-2 reports and applied: the §12 table lists `variant-modal-model.ts`, `catalog-gallery.test.tsx` and the visual identification files; the adoption test guards `setRow`'s `stockNotice` side effect; a modal delete reloads the product once (default revalidation, no detail read in the answer); the catalog read resolves only the photos of shown values.

Deferred with real risk: resized gallery images (page weight grows with value photos; lazy thumbnails bound it to what is on screen). No Todoist task was created.
