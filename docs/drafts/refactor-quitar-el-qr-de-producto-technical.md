# Removing the product QR: technical design

**Status:** design closed, pending implementation. No product draft exists: the behavior is closed by Todoist task 6jHGR878v2vrxRj3 and written in section 2. Base: branch `refactor-quitar-el-qr-de-producto` at `25717adb9`, which contains `yoyos-le-contesta-solo-al-cliente-por-wh`. The final pull request goes to `main` and merges after that branch's.

## 1. Technical goal

Yoyos stops generating, printing, showing and reading the QR of products and variants. A photo goes straight to the visual search, unless every QR code in it is of something else (a payment, a link). Labels carry name, combination and SKU. A scan finds a variant only by SKU. Installed apps keep working, because core still answers the `qrCode` fields they require. The stored history identified by QR stays readable.

```text
photo ─▶ read QR codes ─┬─ none, or some Yoyos label (UUID) ─▶ visual search ─▶ product ─▶ variant from the caption or pending
                        └─ all of them something else        ─▶ not a product, no AI
code scanned (web, new app, installed app) ─▶ SKU ─▶ variant | «no product with this code»
```

## 2. Resulting behavior and acceptance criteria

### Photos in WhatsApp

| Photo | Result |
| --- | --- |
| No QR code | Visual search, as today |
| Only payment QR codes (Yape, Plin) | Not a product, without AI, as today |
| Only other QR codes (a link, a Wi-Fi network, a brand's tag) | Not a product, without AI, as today. A Peruvian payment QR and a link cannot be told apart reliably, so both keep one rule |
| An old Yoyos label (a QR whose content is a UUID), alone or beside other codes | The code is ignored and the photo goes to the visual search. The garment is usually in the photo, and dropping it would lose a purchase. The result is a product, never a variant: a missing size or color becomes a pending, as with any photo |
| Unreadable image | Not found, without AI, as today |

A photo of an old label now depends on the visual search. In a store without searchable photos it is a miss with the notices a photo without QR already gets, and the label of a hidden product no longer gives the hidden-product notice.

**With automatic replies on**, the visual search also asks whether a photo of another matter is a payment screenshot. The photo rule runs before that question, so it does not change it:

- A payment screenshot without a QR code reaches the visual search and gets its payment answer, as today.
- A photo ruled out by its QR codes calls no model, so it has no payment answer, as today, even when it is a receipt that shows a QR. Its caption is still read.
- A photo with an old Yoyos label can now get a payment answer, only if the search says it shows another matter.

### Labels, screens and scanning

1. The label printed from the web (50 × 30 mm) and from the app (62 × 29 mm) shows the name, the combination and the SKU, without QR. The text takes the full width. Font sizes and line limits do not change; an SKU that does not fit still stops the print.
2. The app's variant editor shows neither the QR nor its help text, and a new variant no longer says that a QR will be created. **Imprimir etiqueta** stays.
3. No text of web, app or terms of use mentions a product QR (section 11).
4. Selling in store still adds by SKU, with a reader on the web and with the camera in the app. The camera still accepts QR codes, because a seller's own label can hold the SKU in one.
5. Scanning an old label, in a new or an installed app, adds nothing and shows the existing «No existe un producto con el código …».
6. An installed app keeps opening, creating, editing and printing products. Its labels still carry a QR until it updates, and that QR no longer finds anything.
7. Orders, notices and traces already identified by QR open as before.

Not touched: the payment-method QR, the WhatsApp link QR, the QR of boletas and facturas, and the shared QR reader.

## 3. Decisions

| Topic | Decision |
| --- | --- |
| Photo rule | A photo is ruled out only when it has QR codes and none of them is a UUID. UUIDs are recognized by shape and never looked up |
| QR reading in the cascade | Stays as the first step, only for that rule. `unreadable_image` and the retryable `QR_READER_UNAVAILABLE` stay |
| Response contract | `qrCode` of product and variant becomes optional in `shared/contracts/products.ts`; core keeps sending both. The new app and the web never read them |
| Value sent | The entity's own id: `product.id` and `variant.id`. Both are UUIDs, so installed apps accept them, and no response depends on the column |
| Columns | `Product.qrCode` and `ProductVariant.qrCode` stay, required and unique, with a database default. Application code neither writes nor maps them |
| Why not drop or null the columns now | During a rolling deploy, and after a rollback, the previous version reads them as required. The default keeps every row valid for it, and the printed codes survive if the CTO's check finds a business that uses them |
| Scan lookup | `GET /api/in-store-sales/codes` uses `findVariantByCode`, the SKU lookup of the web. `findVariantByScannedCode` is deleted |
| Payment screenshot | The rule goes before the locator, and a ruled-out photo leaves `paymentScreenshot` absent, never `"no"`: nothing looked at it. Asking the model for those photos would break the rule that a payment QR uses no AI |
| History | `method: "qr"` stays in the types and schemas of stored outcomes and traces; nothing writes it any more |
| Preselected variant in orders | `ShownProduct.preselectedVariantId` and `CheckProduct.shownVariantId` stay, always `null` for now, with their rules and tests. Reason: they are the meeting point of the visible garment label, and removing them would rewrite reader files the base branch still changes |
| Copy | Texts lose the QR and gain no new idea; the delete dialog says «Esta acción no se puede deshacer.» |
| Tests that seed `qrCode` | Database seeds keep passing it while the column exists; only typed domain objects lose it. Reason: some 40 test files would change for nothing in a branch whose base moves |
| Switches | None |

## 4. Verified current state

Verified in the code at `25717adb9`.

| Piece | Location (`apps/core/src/` unless stated) | State |
| --- | --- | --- |
| Photo cascade | `features/products/application/identify-products-in-image.ts`, `domain/image-identification.ts` | QR first (`selectProductCode`, `findVariantsByCodes`), then visual |
| Payment screenshot | Same cascade: `asksPayment` in, `paymentScreenshot` out; `applyChatMessage` keeps it as `payment` of the reply reading | Only the locator answers it, and only for a photo of another matter |
| QR reader | `shared/images/infrastructure/qr-code-reader.ts` | Shared with the wallet QR check of `companies` |
| QR lookups | `features/products/infrastructure/order-stock.ts` | `findSellableVariantsByQrCodes` (reader, evals); `findVariantByScannedCode` (app scan: SKU, then QR); `findVariantByCode` (web scan: SKU) |
| Use of the result | `features/orders/application/apply-chat-message.ts` | `productsOf` turns QR items into products with a preselected variant |
| Stored history | `features/orders/domain/chat-message-outcome.ts`, `domain/reader/trace.ts` | Strict schemas with `method: "qr"` |
| Screenshot cases | `features/orders/domain/screenshot-case.ts` | A QR result makes no case |
| Generation | `features/products/application/create.ts`, `domain/product-structure.ts` | One UUID per product and per variant |
| Columns | `apps/core/prisma/schema.prisma` | `qrCode String @unique` in both models, without default |
| Contract | `shared/contracts/products.ts` | `qrCode` required in product and variant of the detail and save responses. The objects are not strict: an extra field is ignored, a missing one breaks installed apps. No request carries it |
| Web label | `features/products/presentation/variant-label.tsx`, used by `product-read-view.tsx` and `variant-actions.tsx` | Draws the QR with `app/components/qr-code.tsx`, which the WhatsApp link dialog also uses |
| App label | `apps/mobile/src/features/products/domain/product-label.ts`, `infrastructure/product-label-renderer.ts` | Skia image with the QR at the left |
| App variant QR | `apps/mobile/src/features/products/presentation/variant-qr.tsx`, used only by `variant-row-editor.tsx` | Shown in the editor |
| App scan | `apps/mobile/src/features/in-store-sales/` | Sends any code to core and shows its answer |
| E2E of photo to order | `apps/core/tests/e2e/message-to-order.spec.ts` | Depends on QR label photos, without AI |
| Evals | `apps/core/evals/` | Orders are seeded with QR label photos; two label photos and two message cases expect a QR match. The case `img-url-qr` points to a fixture folder that no longer exists |

Installed apps send no version, so core cannot know when the last old one is gone.

## 5. Gaps this design closes

1. The cascade looks up product codes instead of only ruling out photos of something else.
2. The app's scan reads label codes.
3. The domain generates and carries a value nothing uses.
4. The response takes the installed apps' value from the column, and the contract requires it from every client.
5. Labels, screens and texts show the QR.
6. Tests and evals add order lines through QR photos.

## 6. Use cases

No new use case.

### `identifyProductsInImage` (products), modified

- `input` (with `asksPayment`), `signal` and the visual steps do not change.
- `deps` loses `findVariantsByCodes`; it keeps `readQrCodes` and `visual`.
- Output loses `{ kind: "found"; method: "qr" }` and the reason `unknown_qr_codes`. `found` keeps `method: "visual"`, and `paymentScreenshot` stays. Errors do not change.

Flow:

1. Read the QR codes. Reader unavailable: retryable error. Unreadable image: `not_found(unreadable_image)`.
2. If `showsOnlyOtherQrCodes(decoded)`: `not_product`, with an empty search and without `paymentScreenshot`.
3. Otherwise the visual search, or `not_found(visual_search_disabled)` when it is not configured.

### `applyChatMessage` (orders), modified

`productsOf` loses the QR branch, so a photo shows at most one product, with `preselectedVariantId: null`. The rest of the flow does not change, including `asksPayment`, the payment answer passed to the turn and the reply turn itself: with no payment answer, `payment` is `null`.

### `createProduct` and the product save (products), modified

They no longer create `qrCode`. The number of `newId()` calls drops, which tests with sequential ids will notice.

### Scan lookup (in-store sales), modified

The route `GET /codes` passes `products.findVariantByCode` to `readCodeMatch`. Input, permission and response do not change; an old label answers `{ match: null }`.

### Product label (mobile), modified

`prepareProductLabel` returns name, optional combination and optional SKU. `renderProductLabel` draws only text, from the left margin to the right one.

## 7. Domain and typing

- `showsOnlyOtherQrCodes(decoded: readonly string[]): boolean` in `image-identification.ts` replaces `selectProductCode`, `ScanSelection` and `VariantQrCode`. True when there is at least one code and none is a UUID.
- `Product.qrCode` and `ProductVariant.qrCode` leave the domain types of core, and `qrCode` leaves the variant to insert in `product-structure.ts`.
- `IdentifiedItem` is deleted.
- `CaseIdentification` loses its QR variant, so `caseDecisionOf` and `buildScreenshotCase` no longer return `null`.
- `ProductIdentification["method"]` and `TracePhoto["method"]` keep `"qr"`, with a comment: only in history.
- Mobile: `VariantQrCode` and the `qrCode` of `ProductVariant` and `ProductLabel` are deleted.

## 8. Persistence

One migration, `default_product_qr_codes`, generated with the Prisma CLI following the `database-migrations` skill:

```prisma
qrCode String @unique @default(dbgenerated("(gen_random_uuid())::text"))
```

- It only sets the default on `Product` and `ProductVariant`. No row is rewritten and no index changes. It takes a brief exclusive lock per table, bounded with `lock_timeout = '5s'`.
- `repository.ts` stops writing and mapping `qrCode`.
- Row level security, grants and the account deletion list do not change.
- Rows created after the deploy have a stored value different from the one the response sends. The new version never compares them. After a rollback the previous version does: a label that an installed app printed in between carries the id, so for a product created after the deploy it finds nothing. This is accepted, because labels stop scanning with this change anyway.

### What is removed later

| What | When |
| --- | --- |
| `qrCode` in the responses and the contract | When every phone in use runs an app with this change. Updates reach only APKs with the current runtime, so an older APK needs a new installation. No request tells the version: the CTO confirms it with the businesses |
| The two columns and the seeds that write them | After this version is stable in production and no rollback is expected. It does not wait for the apps. It takes two releases: first Prisma stops reading the columns (`@ignore`), then a migration drops them, so no running version reads a missing column |

## 9. Contracts between applications

`shared/contracts/products.ts`: `qrCode: uuidSchema.optional()` in the variant and in the product of the detail response, inherited by the save response. A comment says who still needs it.

| Pair | Result |
| --- | --- |
| Installed app, new core | Works: both fields arrive, with ids |
| New app, new core | Works: ignores them |
| New app, core without the fields (later) | Works: they are optional |
| Installed app scanning an old label, new core | `{ match: null }`, the answer it already handles |

No endpoint, status or error code changes.

## 10. Events and cross-feature integration

No event or job changes. A `message_created` job queued before the deploy is processed with the new rule.

**Meeting point of the visible garment label (out of scope):** the search of a photo will say which product, and perhaps which variant, the visible label names. It enters as a new result of `identifyProductsInImage`, and `productsOf` passes the variant as `preselectedVariantId`. The label's text is drawn in `VariantLabel` (web) and `renderProductLabel` (mobile).

## 11. User-facing copy

All texts are i18n keys, in Spanish and Portuguese. Web: `apps/core/app/locales.ts`. Mobile: `variant-editor-translations.ts`.

| Key | Spanish | Portuguese |
| --- | --- | --- |
| Web `productEditor.existingValueHelp` | Conservan su stock y pedidos. Solo se crean las {{count}} combinaciones nuevas con «{{value}}». | Mantêm seu estoque e pedidos. Só são criadas as {{count}} combinações novas com «{{value}}». |
| Web `productEditor.valueRemovedSaved_one` / `_other` | {{name}} se eliminará al guardar con {{count}} variante / variantes | {{name}} será excluído ao salvar com {{count}} variante / variantes |
| Web `variantDetail.deactivateBody` | Dejará de venderse y no aparecerá en tu tienda. Conserva sus pedidos, y puedes volver a activarla. | Deixará de ser vendida e não aparecerá na sua loja. Mantém seus pedidos, e você pode ativá-la de novo. |
| Web `variantDetail.deleteBody` | Esta acción no se puede deshacer. | Esta ação não pode ser desfeita. |
| Mobile `existingKeepHint` | Conservan su stock y pedidos. Solo se crean las combinaciones nuevas con «{{others}}». | Mantêm o estoque e os pedidos. Só são criadas as combinações novas com «{{others}}». |
| Mobile `valueWillBeDeleted_one` / `_other` | As the web | As the web |
| Mobile `deactivateBody`, `deleteBody` | As the web | As the web |
| Mobile `qrCreatedOnSave`, `variantQrHeading`, `variantQrHelp` | Deleted | Deleted |

`landing/src/content/terms-of-use.astro`: «buscar productos por imagen y compartir un catálogo;», with its «Última actualización» date set to the day of the change.

## 12. Mobile

| File (`apps/mobile/src/features/`) | Change |
| --- | --- |
| `products/domain/product.ts`, `product-label.ts`, `product-editor.ts` | Without `qrCode` |
| `products/infrastructure/product-api.ts` | Does not map `qrCode` |
| `products/infrastructure/product-label-renderer.ts` | Text only, full width |
| `products/presentation/variant-row-editor.tsx` | Without QR, heading and hints; keeps **Imprimir etiqueta** |
| `products/presentation/variant-qr.tsx` | Deleted |
| `products/presentation/variant-editor-translations.ts` | Section 11 |
| `in-store-sales/presentation/use-scanned-reads.ts` | Only the comment that names the label's QR; the rule stays, because one product can still be read by two forms of its code |

The dependency `jsqr` (development only) is removed. `qrcode` stays for the WhatsApp link. The native part does not change, so the change reaches phones as an update without a new APK.

## 13. Code organization

| File (`apps/core/`) | Change |
| --- | --- |
| `src/features/products/domain/image-identification.ts`, `product.ts`, `product-structure.ts` | Section 7 |
| `src/features/products/application/identify-products-in-image.ts`, `create.ts` | Section 6 |
| `src/features/products/infrastructure/order-stock.ts` | Deletes `findSellableVariantsByQrCodes`, `findByQrCode`, `findVariantByScannedCode` |
| `src/features/products/infrastructure/repository.ts` | Does not write or map `qrCode` |
| `src/features/products/composition.ts`, `index.ts` | Without the deleted functions |
| `src/features/products/presentation/product-presenter.ts` | `qrCode` from the ids |
| `src/features/products/presentation/variant-label.tsx`, `product-read-view.tsx`, `variant-actions.tsx` | Label without QR |
| `src/features/in-store-sales/presentation/api-routes.ts`, `sale-json.ts` | SKU lookup; comment |
| `src/features/orders/application/apply-chat-message.ts` | `productsOf`, `photoTrace` and comments only |
| `src/features/orders/application/reading-context.ts`, `domain/chat-message-outcome.ts`, `domain/reader/trace.ts` | Comments only |
| `src/features/orders/domain/screenshot-case.ts` | Section 7 |
| `app/components/qr-code.tsx` | Comment only; stays for the WhatsApp link |
| `app/locales.ts`, `.env.example` | Copy; the comment that says QR labels identify products without the AI key |
| `prisma/schema.prisma` and its migration | Section 8 |

**Comments that name the QR as a live source**, reworded without changing logic: `domain/chat-reading.ts` (78, 92), `domain/reader/check-requests.ts` (677, 765), `domain/reader/photo-requests.ts` (232), `domain/pending-transitions.ts` (27), `application/order-snapshots.ts` (7) and, in `apply-chat-message.ts`, 114, 547 and 728, all in `src/features/orders/`. They speak of the variant the photo shows. The private helper `qrChoices` of `chat-reading.ts` and `check-requests.ts` becomes `shownVariantChoices`.

**Fixtures with `qrCode` that are neither tests nor database seeds:**

| File | Change |
| --- | --- |
| `src/features/products/application/variant-action-fixtures.ts` | Loses it: it builds the domain `Product` |
| `src/features/products/presentation/variant-photos-test-kit.tsx`, `app/stories/page-patterns.stories.tsx` | Keep it: they build the detail response, where the contract still requires it in T1 |

**Files the base branch also changes:** `identify-products-in-image.ts`, `chat-message-outcome.ts`, `apply-chat-message.ts` with its tests, `order-review.integration.test.ts`, `event-handlers.integration.test.ts` and `evals/lib/production.ts`. Their changes up to `25717adb9` are merged. Edits there stay within what this design names, and T1 merges the integration branch before starting and before its review.

### Evals (no run with real AI)

- **Seeding:** each line of an order is added with a fixed visual match, and `findProductsForReading` of that seeding message returns only the wanted variant. A product with one sellable variant is added without calling a model, so seeding stays free and deterministic.
- **Cases removed**, because the variant no longer comes from a photo: `int-photo-label-other-size`, `e2e-label-other-size`, their paraphrases and their pins. The `label` of a photo described by hand leaves the case schema.
- **Label photos:** both show the garment, so they become `match` of their product, without color. The Polo básico one joins the `indistinguishable-pair` rule. The `label` expectation leaves the manifest, the scorers and the runner.
- **`img-url-qr`** points to `src/shared/images/infrastructure/qr-fixtures/non-uuid-qr.jpg`.

### Permanent documents, updated in the final pull request

`image-product-search.md` (cascade, results), `message-to-order.md` (photo, product QR, variant, hidden product and temporary failure rows), `message-reader.md` (photo search, screenshot cases), `products.md` (model, SKU, QR, renaming, printing and hidden product rows), `cash-register.md` (both scanning sections and the exclusions), `dispatch-preparation.md` (product labels), `images.md` (use of the QR reader), `apps/mobile/modules/brother-printer/README.md`. This draft is then deleted.

## 14. Transactions and concurrency

No new transaction or lock. Creating and saving a product keep theirs, with one column less in the insert. A code collision was already excluded by the unique index, which stays.

## 15. Observability

| Event | Change |
| --- | --- |
| `unable_to_read_sale_variants_by_qr_code`, `unable_to_find_variant_by_scanned_code` | Disappear with their functions; the scan logs `unable_to_find_variant_by_code` |
| `product_visual_match_completed` | Same fields. Photos of old labels now appear here |

A photo ruled out by its QR stays visible in the message trace as `{ method: "none", result: "not_product" }`. The content of a QR is never logged.

## 16. Tests

### Core, unit

- `test("a photo without QR codes is not ruled out")`
- `test("a photo whose only QR is a payment or a link is ruled out")`
- `test("a photo with an old product label is not ruled out, even beside a payment QR")`
- `test("a photo whose only QR is a payment is not a product and calls no model")`
- `test("a photo ruled out by its QR gives no payment answer, even when it is asked for")`
- `test("a photo of an old product label is identified by its look, without looking up its code")`
- `test("an old label in a store without visual search is not found")`
- `test("an unreadable image stops without calling visual search")`
- `test("a retryable QR reader failure is still an error")`
- `test("outcomes and traces stored with a QR identification still parse")`
- `test("the product detail sends the ids as the QR values installed apps require")`
- `test("the printed label shows name, combination and SKU, and no QR")`
- `test("a label whose SKU does not fit is not printed")`
- `test("no product text mentions a QR in any language")`, limited to the `productEditor` and `variantDetail` groups

### Core, integration

- `test("products and variants are created and saved without a QR value from the application")`
- `test("the migration keeps the stored codes and fills new rows")`
- `test("the scanned code finds a SKU, ignoring case and spaces, and only within the company")`
- `test("the QR of an old label finds nothing")`
- `test("a photo of a product with one variant creates the order through the event bus")`
- `test("a photo of an old label of a product with sizes leaves the size pending")`
- Existing tests of `apply-chat-message` and `order-review` that add lines through QR photos keep their titles where the QR is only a means, and use the seeding technique of section 13. Those about several labels in one photo, or the label of an inactive or hidden product, are deleted.

### Shared and mobile

- `test("the product detail is valid with and without QR values")`
- `test("a product loads when core sends no QR values")`
- `test("the label carries name, combination and SKU of the chosen variant")`
- `test("the label text starts at the left margin and uses the full width")`
- `test("an SKU that does not fit is rejected")`
- `test("the variant editor offers printing and shows no QR")`
- `test("a new variant does not announce a QR")`
- `test("a code no product has adds nothing and says so")` (exists, stays)

### E2E (web, happy path)

- `test("a photo of a product creates a WhatsApp order, visible in the order list and detail")` and its two companions keep their journeys. `products.identifyProductsInImage` is replaced in the process that consumes the message by a fixed visual match; bus, handler and database stay real.
- `test("mobile prepares the label of the created variant and rejects foreign or anonymous reads")`

### Pending manual checks

- Print one label from the web and one on the Brother QL-810W: text complete and legible.
- With the installed app against the new core: open, create and print a product; scan an old label and an SKU.

## 17. Limits and checks during implementation

- Out of scope: the visible garment label, a new barcode for the SKU, reprinting labels, and dropping the columns or the response fields.
- A variant without SKU can no longer be found by scanning. Its label shows only name and combination.
- Photos of old labels now cost the two model calls of any photo.
- Before the merge, the CTO checks whether any business uses printed QR labels.
- Check that the `findProductsForReading` override is enough for the seeded line to be added when the product has several variants; if another read finds the rest, seed products with one variant.
- Check that the app's fingerprint does not change after removing `jsqr`. If it does, keep the dependency.
- Check that Prisma reports no drift after the default is applied.

## 18. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 core and web ─┐
         T2 mobile ───────┴─▶ merge T1, then T2 ─▶ final verification
```

2 tasks, developed in parallel. T2 merges after T1, because the web label of today needs a required `qrCode` and T2 makes it optional. Not one: core and mobile are separate areas with their own tests, and gain from running at once. Not three: the reader, the scan and the product of core share the same files of `products`.

### T1. Core and web stop using the product QR

**Scope:** cascade rule, use of its result in orders, SKU-only scan, products without a generated code, migration, ids in the response, web label and copy, terms of use, comment in `.env.example`, evals, and the core tests of section 16.
**Out of scope:** `shared/contracts/products.ts`, `apps/mobile`, `tests/e2e/mobile-product-printing.spec.ts`, removing `preselectedVariantId` or `shownVariantId`, dropping columns, cleaning `qrCode` from database seeds, runs with real AI, permanent documents.
**Acceptance criteria:**
1. A photo whose only QR is a Yape one leaves the order as it was, and no model is called, with automatic replies on or off.
2. A photo with an old label of «Polo básico» M Negro that the visual search matches gives the product, asks for its size and color, and never adds M Negro because of the code.
3. `GET /api/in-store-sales/codes` with `cam-1` finds the variant with SKU `CAM-1`; with the `qrCode` stored for that variant it answers `{ match: null }`.
4. Creating a product with two variants works without the application sending a code, and its detail answers `qrCode` equal to each id.
5. After the migration, a variant that had a code keeps it.
6. The web label of a variant shows name, combination and SKU, and has no image or SVG.
7. An outcome stored with `method: "qr"` still opens in its order.
8. The eval suites pass in fake mode, and no text of section 11 says QR.
**Expected size:** 1,000 to 1,300 lines with tests and evals, under the limit of about 1,500. If it grows past it, the eval cases, manifest and scorers are the part to separate; the eval seeding stays, because it uses the deleted lookup.
**Files:** modifies the files of section 13 (core with its comments and fixtures, evals and landing) and their tests, `tests/e2e/message-to-order.spec.ts` and `src/composition/event-handlers.integration.test.ts`; creates the migration; pattern to follow: `findVariantByCode` for the scan and the visual tests in `identify-products-in-image.test.ts` for the cascade.
**Review:** own — data installed apps require, a migration on existing tables, and the reader that changes orders.
**Depends on:** nothing.

### T2. The app stops showing and printing the product QR

**Scope:** optional `qrCode` in the shared contract, mobile model, label, variant editor, copy, `jsqr`, and the shared and mobile tests of section 16, with the E2E `mobile-product-printing.spec.ts`.
**Out of scope:** `apps/core/src`, the camera's accepted codes, native modules, permanent documents.
**Acceptance criteria:**
1. The label of «Polo básico», «L / Azul», SKU `POLO-AZU-L` renders at 696 × 271 px with the three texts and no QR.
2. A label with an SKU that does not fit is refused as today.
3. A product whose response has no `qrCode` opens, and so does one that has it.
4. The editor of a saved variant shows **Imprimir etiqueta** and no QR; a new variant announces none.
5. The deactivate and delete dialogs show the texts of section 11 in both languages.
6. The app's fingerprint is the one before the change.
**Files:** modifies the files of section 12 and their tests, `shared/contracts/products.ts`, `shared/contracts/products.test.mjs`, `apps/mobile/package.json` and its lockfile, `apps/core/tests/e2e/mobile-product-printing.spec.ts`; deletes `variant-qr.tsx`; pattern to follow: the text drawing already in `product-label-renderer.ts`.
**Review:** own — contract between web and mobile.
**Expected red checks:** until T1 is merged, the core typecheck fails on this branch, because the web label still needs `qrCode`, and `scripts/ci.sh` runs core when `shared/` changes. T2 reports that failure and does not fix it: `apps/core/src` is out of its scope. The mobile and shared checks must pass. After T1 is merged, T2 merges the integration branch and every check must pass.
**Depends on:** nothing to start; T1 to merge.

### Final verification

The checks of both applications on the integration branch, the permanent documents of section 13, a search for remaining mentions of a product QR, and the manual checks of section 16. Results go in the pull request description.

## 19. Questions decided by the review gate

The design had no questions, and the gate raised none. It approved the design in round 1 without objections. These are the two decisions it examined against older conventions, for the founder to confirm in the final pull request:

| Decision | Decided by | Reason | Discarded alternative |
| --- | --- | --- | --- |
| Core keeps sending `qrCode` | Reviewer | Installed apps must not break, and they reject a detail without it | Changing the contract in place, as is usual without customers |
| Both columns stay for now | Reviewer | The previous version reads them during a deploy and after a rollback, and the CTO's check on printed labels is open | Dropping them in this change |

Deferred with real risk, without a Todoist task until the founder asks: removing the response fields and dropping the columns (section 8).
