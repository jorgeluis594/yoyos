# Photo per variant chosen from the product's photos: product definition

**Status:** definition ready to implement. Approved by the review gate in round 2 (2026-12-11), which decided the three questions and accepted the «Decided unless objected» list (see [Questions decided by the review gate](#questions-decided-by-the-review-gate)); the founder confirms them in the pull request. Refactor of what this branch already built (open PR #545, not merged): photos per option value are replaced by **one photo per variant chosen among the product's own photos**, after the founder's change of 2026-12-11: «que todas las fotos estén en producto y que las variantes solo seleccionen una de las del producto, y que esa foto se vea en el carrito y checkout». The web variant modal and the removal of **Cambiar combinación**, built on this branch and described in [Products · Variant modal (web)](../products.md#variant-modal-web), stay as they are. Extends [Products · Photos](../products.md#photos) (ordered photos per product, the first is the primary; the limit goes from 8 to 12 here), [Public catalog · Product page gallery](../public-catalog.md#product-page-gallery) and [Checkout · Product thumbnails](../checkout.md#product-thumbnails). Todoist task 6j8fM8rmFMmWM6PV. The technical design goes in `docs/drafts/fotos-por-variante-technical.md`, to be rewritten from this draft.

## Problem and situation

A seller of blouses in three colors uploads one photo per color to the product. A buyer opens the link from WhatsApp, picks «Rojo / M» and the large photo keeps showing the blue blouse that happens to be first. The buyer swipes through the photos looking for the red one, or writes «¿cómo se ve la roja?» in the chat, and the seller answers with the photo already uploaded. Once in the cart and in the checkout, the line «Blusa · M · Rojo» still shows the blue blouse, so the buyer doubts whether the right color was added.

The photos the buyer needs are already in the product. What is missing is saying which of them shows each variant.

## Goal

The seller says, for each variant, which of the product's photos shows it, in the same product form on web and mobile, and can do it for every variant of a color at once. In the catalog product page, choosing a color or a combination jumps the large photo to that photo; the cart and the checkout show the variant's photo on its line.

Hypothesis: if it works, buyers stop asking in the chat how a color looks before ordering, and sellers of clothing and footwear choose a photo for their colors; it would show in the share of products with options where at least one variant has a chosen photo.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller creating or editing a product with colors, from the phone or the computer | Say which photo shows «Rojo» once, for every size of Rojo | Product form: «Fotos» field and variants table with its selection bar (web and mobile) |
| Buyer who opened the catalog link from the chat and is choosing a variant | See the color chosen without searching through the gallery | Public catalog product page |
| Buyer reviewing the cart or the checkout before confirming | Recognize each line by its photo | Cart and checkout |

## First-version scope

- **One photo per variant**, optional, chosen among the photos of its product. A variant never has photos of its own and nothing is uploaded outside the product's «Fotos» field.
- **Choosing**: in the variants table of the product form, the selection bar gains **Elegir foto**, which opens a chooser with the product's photos. It applies to the selected variants: one row, or every variant of «Rojo» through the existing «Rojo» value chip. Same behavior on web and mobile.
- **Variants table**: each row shows the variant's chosen photo as a small thumbnail when the product has photos. The mobile selection heading changes from «Selecciona variantes para cambiar su precio o stock a la vez» to «Selecciona variantes para cambiar su precio, stock o foto a la vez» (pt-BR «Selecione variantes para alterar preço, estoque ou foto de uma vez»), so **Elegir foto** inside the **⋮** menu is discoverable. The web bar has no such heading («Seleccionar:» before the chips) and does not change.
- **Product photo limit raised from 8 to 12**, because each color's photo now takes a place of the product. Every surface that says or enforces 8 changes to 12: the shared limit constant used by core validation, web and mobile; the web «Fotos» box, from 4 × 3 to 4 × 4 cells (the 2×2 primary, 11 photos and the **Agregar fotos** tile fill it exactly, and at 12 photos one cell stays empty, as at 8 today); the web hint «Hasta 12 fotos. La primera es la principal.»; the counter and limit texts on web and mobile («3 de 12 fotos», «12 de 12 fotos. Llegaste al máximo.» and their marked forms); the mobile sheet «Puedes agregar hasta 12 fotos. La primera es la principal.»; the mobile gallery picker cap (the free places out of 12); the rejection «Un producto puede tener hasta 12 fotos. Quita alguna y guarda de nuevo.» on web and mobile; the over-limit selection notice, which counts free places out of 12; the pt-BR forms of each; and [Products · Photo rules](../products.md#photo-rules). The AI assistant photo tools (PR #546) apply the same product limit, so whichever of the two merges second makes them say and enforce 12.
- **Texts**: every new or changed user-facing text (buttons, chooser, empty states, rejection, accessible names, the limit texts) goes through the existing locale files: core `apps/core/app/locales.ts`, mobile `variant-editor-translations.ts` and `photo-strip-translations.ts`, in Spanish and Portuguese. No hardcoded strings.
- **Public catalog product page**: the gallery shows the product's photos in their saved order, never reordered or filtered. Choosing values jumps the large photo to the photo of the variant they point to ([Jump rule](#rules)).
- **Cart and checkout**: each line shows its variant's chosen photo, or the product's primary when the variant has none.
- Every other surface keeps the product's primary: catalog card, store home, «Apariencia de la tienda» preview, the seller's mobile product list. Orders show no photo, as today.
- **Removed from this branch**: photos per option value and everything built for them. The photo button next to each value in the option editor, the «Fotos de Rojo» dialog and screen, their 8 places per value, their hint, failure lines, accessible names and messages («Espera a que terminen de subir las fotos de Rojo.», «Reintenta o quita las fotos de Rojo que no se subieron.», «Rojo puede tener hasta 8 fotos…», «No pudimos usar una foto de Rojo…»), the option editor's waiting and discard rules for value photos, the «También sus fotos.» sentences on value, option and variant removal, the featured value and the reordered gallery, the value suffix in the gallery's accessible names («Ver foto 1 de 12, Rojo») and value photos in visual search. The option editor, its **Listo** and its discard rules go back to how they were before this branch.
- **Kept from this branch, unchanged**: the [web variant modal](../products.md#variant-modal-web) and the removal of **Cambiar combinación** from every surface. The only text that changes there: deleting a value's last variant from the modal drops the value «from the option», without «and its photos».
- **Meeting point with AI assistant product writes** (PR #546, Todoist 6j8fQR9m3wWmqhQ3, pending design `docs/drafts/mcp-product-writes-value-photos.md` on that branch): there are no value photos to list or assign any more. The meeting point becomes **a variant's chosen photo, which is the identifier of one of the product's photos, or none**. Whatever the assistant tools add (showing a variant's photo, choosing it for one variant or for every variant of a value) follows the rules of this document; the shipped tools that treat every photo as a product photo stay correct, and removing a photo through them has the same effect on variants as removing it in the form. This document does not design the assistant side.
- **Meeting point with visual search by color** (Todoist 6hqMVjGfqcR7rF6V and «Búsqueda por imagen: varios productos por imagen y variante por atributos»): every photo is a product photo, indexed and identifying the product, as today. A variant's chosen photo is the information those tasks can use to answer the variant too; this feature does not change visual search.
- **Meeting point with task 6j86F9W4gwq4jHM3** (tapping a thumbnail changes the large photo instead of opening the lightbox): this feature only decides which photo is large after a selection; whatever a tap on a thumbnail does at the time applies.

## Out of this version

- Filtering the gallery to the chosen variant's photos. Trigger: buyers ask for it.
- More than one photo per variant, or a set of photos per combination. Trigger: a real case one photo cannot express.
- Videos. Trigger: product videos exist.
- Reordering photos by drag; **Hacer principal** stays the only way to change order. Trigger: the drag task for product photos.
- Choosing the photo inside the web variant modal or the mobile inline variant editor. Trigger: sellers do not find **Elegir foto** in the selection bar.
- Uploading a photo from inside the chooser. Trigger: sellers report going back and forth between «Fotos» and the chooser.
- A new variant inheriting the photo of the other variants of its color. Trigger: sellers report re-choosing photos after adding a size.
- A notice when a removed photo was chosen by variants («La usan 3 variantes; mostrarán la principal.»), or keeping their choice when the photo is replaced. Trigger: sellers report empty squares in the variants table after replacing a photo (on mobile the photo strip and «Variantes» are different screens, so the dimmed rows are not seen while removing).
- The variant's photo on the catalog card, the store home or orders. Trigger: a founder decision to show more than the primary there.
- Recognizing the variant from a buyer's photo in [message-to-order](../message-to-order.md). Trigger: the visual search by color tasks above.
- Resized photos for the gallery and the cart. Already a [known risk](../public-catalog.md#known-risks); with the limit at 12 a product page downloads up to 12 originals instead of 8. Trigger: resized image variants ([Images](../images.md)).

## Flow

Seller, web or mobile, product «Blusa» with photos [P1 azul, P2 roja, P3 negra, P4 tabla de tallas] and options Color (Azul, Rojo, Negro) × Talla (S, M, L):

1. In «Variantes del producto» the seller taps the «Rojo» chip: the three Rojo variants are selected.
2. In the selection bar the seller presses **Elegir foto** (mobile: in the **⋮** menu). The chooser opens: «Elegir foto», «Para 3 variantes», with the four photos and «Sin foto».
3. The seller taps P2 and presses **Aplicar**. The three Rojo rows show P2 as their thumbnail. The change is pending, like a bulk price.
4. Same for «Azul» with P1 and «Negro» with P3.
5. The seller saves with **Guardar cambios** (web) or **Guardar** (mobile): photos, variants and their chosen photos are saved together, all or nothing.

Alternatives:
- A single variant: the seller selects only the «L / Rojo» row (its checkbox) and does the same; the chooser says «Para L / Rojo».
- On a product being created, the seller adds the photos, then the options, then chooses: every photo already uploaded in «Fotos» is offered, even before the first save.
- Clearing: «Sin foto» and **Aplicar** leave the selected variants without a chosen photo; they show the product's primary to buyers.
- The seller marks P2 «Se eliminará» in «Fotos» (P2 saved, chosen by Rojo, whether that choice is saved or still pending): the Rojo rows show P2 dimmed; on save, P2 leaves the product and the Rojo variants are left without a chosen photo, with no message. **Deshacer** on P2 before saving restores everything.
- The seller uploads P5, chooses it for Rojo, then removes P5 («Se quitará»): the Rojo rows show P5 dimmed; on save, P5 never reaches the product and the Rojo variants are left without a chosen photo, with no message. See [Photo removed in the same form](#rules).
- Later the seller adds the size «XL»: «XL / Rojo» starts without a chosen photo until the seller selects it and chooses P2.
- The seller leaves the product form with chosen photos not saved: «¿Descartar cambios?».

Buyer, public catalog product page of «Blusa»:

1. The page opens on P1 (the primary), thumbnails P1 P2 P3 P4, nothing selected.
2. The buyer chooses «Rojo»: the large photo jumps at once to P2; the thumbnails keep their order and P2 takes the current mark.
3. The buyer chooses «M»: «M / Rojo» chose P2 too, so nothing moves.
4. The buyer chooses «Negro»: the large photo jumps to P3.
5. The buyer adds «M / Negro» to the cart: the line shows P3. The checkout shows P3 on that line.

Buyer alternatives:
- Choosing only a size first: with nothing selected, «M» jumps to the photo of the first M variant with a chosen photo, «M / Azul» (P1); then «Rojo» jumps to P2.
- A size added later without a photo: after «Rojo» (P2), choosing «XL» («XL / Rojo» has no chosen photo) returns the large photo to the primary P1, the blue blouse, which is also what the cart line of «XL / Rojo» shows until the seller chooses its photo.

## Screens

**Variants table, rows (web and mobile):**
- When the product has at least one photo in the form (kept, new uploaded or marked), every row shows a square thumbnail before the combination: 32 px on web, inside the combination cell so the table still fits at 390 px without horizontal scroll; 40 px on mobile, between the checkbox and the combination. It shows the variant's chosen photo, or a dashed empty square when it has none. A product without photos shows no thumbnails and the table is as today.
- The thumbnail is not a control: the row keeps its existing actions (web combination button that opens the modal, mobile row that expands its editor). Its information goes in the row's accessible name: «Editar L / Rojo, foto 2 de 5» / «Editar L / Rojo, sin foto elegida».
- **One numbering**: «foto N de T» is always the photo's place in «Fotos» counting every thumbnail there (kept, uploading, failed or marked) and T is that total, exactly as the «Fotos» thumbnails and photo viewer number them. Rows, the chooser and «Fotos» therefore give the same photo the same number.
- When the chosen photo is marked «Se quitará» or «Se eliminará» in «Fotos», the thumbnail is dimmed, as the marked photo; its accessible name says «foto 2 de 5, se eliminará al guardar» (or «se quitará al guardar»).
- Rows marked «Se quitará» or «Se eliminará» keep their thumbnail struck through with the row, as the rest of the row.
- Loading and failure: a row thumbnail and a chooser tile whose image is still loading or cannot load reuse the look of the «Fotos» thumbnails for the same situation (the neutral surface while loading; the neutral block when the device cannot show the image). No new state or text.

**Selection bar, Elegir foto (web and mobile):**
- Web: a button **Elegir foto** after **Editar precio de compra**. Mobile: an entry **Elegir foto** in the **⋮** menu, with **Editar precio de compra**. Available whenever the selection bar is: the same selectable rows as the other bulk edits (active and not marked; saved and new).
- It opens the chooser for the selected variants, also those hidden by **Filtrar por valor** (counted as the other bulk edits count them).

**Chooser (web dialog, mobile sheet):**
- Title «Elegir foto»; under it «Para 3 variantes», or «Para L / Rojo» with a single variant.
- A grid of the product's photos as they are in the form now, in their order: kept photos and new photos already uploaded. Uploading, failed and marked photos are not offered. The primary carries «Principal». First option, before the photos: «Sin foto», with the line «Se muestra la principal del producto.».
- One choice at a time (radio behavior). Each photo is a square button of at least 44 px on mobile and 64 px on web, named with the [one numbering](#screens) of «Fotos», «Foto 2 de 5» (and «, principal» on the primary); photos not offered keep their number, so the offered ones may skip one. The chosen one shows a check and a border in the focus color, never color alone.
- Preselection: when every selected variant has the same chosen photo and it is offered, that photo is preselected; when all have none, «Sin foto» is preselected; otherwise, including when the shared photo is marked «Se quitará» or «Se eliminará» (not offered), nothing is preselected and **Aplicar** stays disabled until a choice. No extra text: the rows already show the marked photo dimmed.
- Actions: **Aplicar** with the existing bulk text under it, «Aplicar a las 3 seleccionadas.» (mobile adds the selected chips, «(Rojo)»), and **Cancelar**. With a single variant selected the bulk line is not shown (the subtitle «Para L / Rojo» already names it), so the chooser never reads «Aplicar a las 1 seleccionadas.»; the existing bulk dialogs keep their text as today. **Aplicar** writes the choice into the pending edits of each selected variant and closes; the selection stays as with the other bulk edits. **Cancelar**, Escape, a click outside (web) or swiping the sheet down (mobile) close without changes and without confirmation.
- Product without photos available to choose: **Elegir foto** stays enabled (a disabled control would not say why) and the chooser replaces the grid with «Este producto no tiene fotos para elegir. Agrégalas en «Fotos».» and only **Cerrar**. «Fotos» is the label of the «Fotos» field on web and of the photo strip on the mobile product screen. When there are photos but all are uploading, failed or marked: «Espera a que terminen de subir las fotos o agrega otras en «Fotos».».
- A web photo viewer is not part of the chooser: tiles are large enough to recognize a color, and the «Fotos» field keeps its viewer.

**Product form, save and discard:**
- Chosen photos are pending edits of the product form, like bulk prices: they count for «¿Descartar cambios?» when a variant's choice differs from the loaded one, and discarding the form drops them.
- **Guardar cambios** / **Guardar** keeps its existing behavior while photos upload or failed in «Fotos» (it waits). A chosen photo is always an uploaded one, so choosing adds no new waiting state.

**Web variant modal and mobile inline variant editor:** unchanged; they do not show or change the variant's photo. A pending chosen photo is never saved by **Guardar variante** (web modal or mobile inline editor): it stays pending for the product save, as the variant's stock typed in the web table does. It counts as a pending product edit, so while any variant has a pending chosen photo **Eliminar variante** is replaced by «Guarda o descarta los cambios del producto para eliminar esta variante.», as for any other pending edit.

**Public catalog product page gallery:**
- Receives the product's photos in saved order, primary first, as before this branch; the gallery's counts (no photo, one photo, two or more), loading, lightbox and themes are those of [Product page gallery](../public-catalog.md#product-page-gallery) without value photos.
- When a selection changes the [jump target](#rules), the large photo shows the target at once, without animation, and its thumbnail takes `aria-current`; while it loads, the gallery's existing loading state shows, and a photo that fails shows its existing failure state. When a selection does not change the target, the large photo and the thumbnails stay where the buyer left them.
- Thumbnails never move. Accessible names stay «Ver foto 2 de 4», without a value. The jump has no screen-reader announcement: focus stays on the selector used and the large photo's accessible name changes.

**Cart and checkout lines:**
- The line thumbnail is the line's photo: the variant's chosen photo, otherwise the product's primary, otherwise the existing initial block. Shape, size, theme filter, accessibility (decorative) and failure behavior are those of today ([Checkout · Product thumbnails](../checkout.md#product-thumbnails), cart thumbnails in [Public catalog · Theme](../public-catalog.md#theme)).

## Rules

| Aspect | Behavior |
| --- | --- |
| Owner of the photos | Every photo belongs to the product, in its ordered list (the «Fotos» field). A variant only points to one of them. |
| Photo per variant | Each variant has zero or one chosen photo. Example: «S / Rojo», «M / Rojo» and «L / Rojo» chose P2; «S / Azul» chose P1; «S / Negro» has none. |
| Same photo, several variants | Any number of variants can choose the same photo, whatever their values. |
| Only the product's photos | A variant can choose only a photo that is in its product's list when saved. Core rejects any other (another product's, another company's, or one removed by another device or client) from any client. A photo removed in the same form is not a rejection (next rows). |
| Identity, not position | A chosen photo is that photo, not a place: **Hacer principal** or removing another photo does not change which photo a variant shows. Example: P2 chosen by Rojo, then **Hacer principal** on P2: Rojo keeps P2, which is now also the primary. |
| Photo removed from the product | When a save removes a photo from the product (from the form, another device or any client), every variant whose saved choice is that photo is left without a chosen photo in the same save, and shows the product's primary. Nothing else changes. |
| Photo removed in the same form | When the form saves with a variant's choice (saved or pending) pointing to a photo that the same form marked «Se eliminará» (a saved photo) or «Se quitará» (a photo added in this session, which never reaches the product), that variant is saved without a chosen photo. The save succeeds with no message; it is never the rejection for a photo removed elsewhere. Example: P5 uploaded, chosen for the three Rojo variants, then removed: after saving, Rojo has no chosen photo and shows the primary. **Deshacer** on the photo before saving restores the choices. |
| Who chooses | The seller, in the product form, through **Elegir foto** on selected rows. Only active, unmarked rows are selectable, as for the other bulk edits; an inactive variant keeps its chosen photo, which is changed after activating it. |
| Saving | Chosen photos are saved with the product, all or nothing, and only for variants whose choice the form changed (compared with the loaded one), as variant prices. A form that did not touch «L / Azul»'s photo leaves it as it is in core, even if another device changed it. |
| New photos | A photo added in this session can be chosen as soon as it finished uploading; the product save writes the photo and the choices together. |
| New variants | A variant created by a combination, a new value or a new option starts without a chosen photo. Generated combinations copy price and stock as today, never a photo. |
| Variant deactivated, activated or deleted | Deactivating and activating keep the chosen photo. Deleting the variant drops its choice; the photo stays in the product. |
| Value or option renamed, reordered, removed | No effect on chosen photos: a variant keeps its photo while it exists. |
| Jump rule (catalog product page) | The **jump target** is the chosen photo of the first variant, in saved order, that is active, has every value currently selected and has a chosen photo. Active variants without stock count (their photo still shows the color); inactive variants and combinations that were never created do not exist for the rule. With nothing selected there is no target. When a selection changes the target, the large photo jumps to it; when the new target is none (no such variant has a photo), the large photo returns to the product's primary. Examples: «Rojo» → the first Rojo variant with a photo, «S / Rojo», chose P2 → P2, even when «S / Rojo» is out of stock and «M / Rojo» chose P5. Then «M»: «M / Rojo» chose P5 → P5. Choosing only «M» with nothing else selected → the first M variant with a photo, «M / Azul» on P1 → P1. «XL / Rojo», added later without a photo: «Rojo» then «XL» returns to the primary (possibly a photo of another color), which is also what its cart line shows. |
| Initial state | The page opens with nothing selected, on the product's primary, as today. A product without options has no variants table rows, so its single variant never has a chosen photo: its page and its cart and checkout lines show the primary, as today. |
| Gallery order | The product's photos in saved order, always. Nothing is reordered or filtered. |
| Cart and checkout line photo | The variant's chosen photo, else the product's primary, else the initial block. Resolved through the line's variant at each view, whatever the product or variant status, as the primary is today. |
| Where the chosen photo is shown | The seller's variants table and chooser, the catalog product page (as the jump target), the cart and the checkout. Catalog card, store home, «Apariencia de la tienda» preview and the seller's mobile product list keep the product's primary. |
| Current, not copied | Orders copy nothing about photos. Changing a variant's chosen photo, or removing that photo from the product, changes the thumbnail of open carts and checkout links, next to the name the order keeps. |
| Photo limit | Up to 12 photos per product (was 8), on create and edit, web and mobile; core rejects a save with more from any client. Chosen photos take no places: they are photos already in the list. Every surface that says or enforces the limit is listed in [First-version scope](#first-version-scope). |
| Visual search | Unchanged: every product photo is indexed and identifies the product, not the variant. |
| Parity | Web and mobile apply the same rules, texts and save behavior. Core is the source of truth. |
| Concurrency | As variant prices: last write wins per variant, only changed choices are sent, and chosen photos do not invalidate another form's variants. A save that chooses a photo another device removed meanwhile is rejected ([When something fails](#when-something-fails)). To be resolved in implementation: how this fits `structureVersion`. |
| Existing data | No conversion: there is no production data. Every existing variant starts without a chosen photo. The unmerged value photo storage of this branch is replaced, not migrated (to be resolved in implementation). |

## When something fails

Photo uploads keep exactly the failures of [Products · Photo failures](../products.md#photo-failures); the chooser never shows a photo that has not uploaded. The product save adds:

| Situation | What the seller sees | What the seller can do |
| --- | --- | --- |
| Save succeeds | The usual save outcome; rows show the saved chosen photos | Continue |
| Save rejected because a chosen photo is no longer in the product (removed from another device) or is not the product's (another client) | The variant's row marked with «La foto elegida ya no está en el producto. Recarga el producto para ver sus fotos actuales.», as the other row rejections (web: in the row, first failing row focused; mobile: «2 con errores» on the product page and the message in the row), with **Recargar producto**. Form intact. Choosing again would not help: this form still lists that photo | **Recargar producto** (asks «¿Descartar cambios?», as today), then choose again and save |
| Save with a choice pointing to a photo the same form removed («Se eliminará» or «Se quitará») | The usual save outcome; that variant is saved without a chosen photo ([rule](#rules)) | Continue |
| No connection or answer in doubt on save | The product form's existing texts; nothing about chosen photos is assumed saved | The form's existing remedy |
| Catalog: the target photo's address cannot be resolved | The photo is left out of the gallery and reported, as today; a variant whose chosen photo is left out counts as without a chosen photo | Nothing for the buyer |
| Cart or checkout: the line photo cannot be read | The existing initial block on that line | Nothing for the buyer |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller (any user of the company) | Each variant's chosen photo in the variants table and the chooser | Choose or clear the photo of active variants, on web and mobile | Choose a photo of another product or company (rejected) |
| Buyer with the catalog link | The product's photos on the product page; the variant's photo in the cart and the checkout | Choose variants and browse the gallery | See photos of hidden products; see which variants chose which photo beyond what the page shows |

## Information that is kept

- Per variant: which product photo it shows, or none, until the seller changes it, the photo leaves the product or the variant is deleted. Account data of the company; nothing on the phone.
- Nothing copied into orders, carts or checkouts: the line photo is presentation and always current. The cart in the buyer's browser keeps no photo; it is resolved when the cart refreshes.
- Removing this branch's value photos: there is no production data, so nothing is converted.

## Vocabulary

- **Foto de la variante** / chosen photo: the one product photo a variant points to. The interface says «Elegir foto» and «Sin foto»; it never says «foto de variante» as a separate field.
- **Principal**: unchanged, the product's first photo; it is what a variant without a chosen photo shows.
- **Jump target** (document only, not shown): the photo the product page shows large after a selection.

## Closed decisions

| Decision | Why |
| --- | --- |
| All photos live in the product; a variant only chooses one of them | Founder, 2026-12-11: «que todas las fotos estén en producto y que las variantes solo seleccionen una de las del producto». |
| The chosen photo shows in the cart and the checkout | Founder, 2026-12-11: «y que esa foto se vea en el carrito y checkout». |
| Photos per option value («Fotos de Rojo») and their uploads do not exist | Replaced by the founder's change of 2026-12-11. |
| The gallery shows every product photo in saved order and only jumps | Founder 2026-12-08: no filtering in v1; with every photo in the product, there is nothing to reorder. |
| The catalog card, store home and orders keep the product's primary | Founder decision of 2026-10-27; the 2026-12-11 change names only the cart and the checkout. |
| A saved variant is edited in a modal inside the web product form | Founder addendum 2026-12-08, kept. |
| **Cambiar combinación** does not exist | Founder addendum 2026-12-08, kept. |
| Choosing goes through the variants table's selection bar, pending until the product save | The bar already edits selected variants by row or by value chip; one path on both platforms, and new photos and choices are saved together. |
| The page jumps to the first matching active variant with a chosen photo (out of stock included); none returns to the primary | The buyer sees red after choosing only «Rojo», and the large photo always matches what the cart line will show. |
| One photo per variant, assigned in bulk through the value chips | Review gate 2026-12-11, question 1: the founder's literal words; the selection bar already edits by value chip. |
| Up to 12 photos per product | Review gate 2026-12-11, question 2: each color's photo takes a place of the product; the 4 × 4 web box holds exactly 12. |
| Variants share photos; removing a photo falls back to the primary with no extra notice | Review gate 2026-12-11, question 3: sharing is needed for per-variant choice, the fallback equals never choosing, and **Deshacer** covers mistakes until saving. |

## Acceptance criteria

1. Web, «Blusa» saved with photos [P1, P2, P3, P4] and Color × Talla: the seller taps the «Rojo» chip, presses **Elegir foto**, chooses P2 and presses **Aplicar**: the three Rojo rows show P2; **Guardar cambios** saves; reloading, the rows still show P2.
2. Mobile, same product: the seller selects only «L / Azul», opens **⋮** → **Elegir foto**, the sheet reads «Para L / Azul», the seller chooses P1, **Aplicar**, **Guardar**: the web shows P1 on «L / Azul» only.
3. Web, a product being created: the seller uploads 3 photos, adds Color: Rojo, Azul, chooses the third photo for both Rojo variants before saving and presses **Guardar producto**: the product opens with the photos and the Rojo rows show the third photo.
4. A photo still uploading in «Fotos» is not offered in the chooser; once it uploads, reopening the chooser offers it.
5. Selected variants with different chosen photos open the chooser with nothing preselected and **Aplicar** disabled; all with P2 open it with P2 preselected.
6. «Sin foto» and **Aplicar** on the Rojo variants, then save: the rows show the dashed empty square and the catalog page no longer jumps on «Rojo».
7. A product without photos: the table shows no thumbnails and the chooser says «Este producto no tiene fotos para elegir. Agrégalas en «Fotos».» with **Cerrar**.
8. **Hacer principal** on P2, chosen by the Rojo variants, and save: Rojo keeps showing P2 in the rows, the catalog jump and the cart.
9. The seller marks P2 (saved, chosen by the Rojo variants) «Se eliminará»: the Rojo thumbnails dim; saving succeeds with no message, removes P2 and the Rojo rows show the empty square; the cart line and the checkout row of «M / Rojo» show the primary. Marking and **Deshacer** before saving changes nothing.
10. Same as 9 with the choice of P2 still pending (applied in this session, not saved): the save succeeds with no rejection and the Rojo variants end without a chosen photo.
11. The seller uploads P5, chooses it for the Rojo variants, then **Quitar** on P5 («Se quitará») and saves: the save succeeds with no message, P5 is not in the product and the Rojo variants have no chosen photo; **Deshacer** on P5 before saving keeps P5 and the choice.
12. Leaving the product form after **Aplicar** without saving asks «¿Descartar cambios?»; choosing a photo and then choosing the original one again leaves without asking.
13. A form that did not touch «L / Azul»'s photo saves a name change after another device chose P3 for «L / Azul»: «L / Azul» keeps P3.
14. Another device removes P2 and saves; this form, which chose P2 for «S / Rojo», saves: rejected, «S / Rojo» marked «La foto elegida ya no está en el producto. Recarga el producto para ver sus fotos actuales.» with **Recargar producto**, the rest of the form intact; reloading (after «¿Descartar cambios?») shows the product without P2 and the chooser no longer offers it.
15. Buyer, «Blusa» with Rojo variants on P2, Negro on P3, Azul without photos: the page opens on P1 with thumbnails P1 P2 P3 P4; «Rojo» shows P2 large at once with the same thumbnail order; «M» moves nothing; «Negro» shows P3; «Azul» returns to P1. No reload.
16. Buyer swipes to P4 after choosing «Rojo», then chooses «M» («M / Rojo» on P2): the large photo stays on P4.
17. «S / Rojo» on P2, «M / Rojo» without a photo: «Rojo» jumps to P2, then «M» returns to P1.
18. The cart line of «M / Negro» (on P3) shows P3 and the checkout row of that order shows P3; a line of «M / Azul» (no photo) shows the primary P1; a product without photos shows the initial block.
19. The seller changes «M / Negro» to P4 after the buyer opened the checkout: reopening the checkout shows P4 on that row; the order's saved name and combination do not change.
20. «S / Rojo» out of stock on P2 and «M / Rojo» on P5: «Rojo» shows P2; then «M» shows P5.
21. With nothing selected, the buyer chooses only «M» («M / Azul», the first M variant with a photo, on P1): the large photo shows P1.
22. «XL / Rojo» added later without a photo: «Rojo» shows P2, then «XL» returns the large photo to the primary P1.
23. The catalog card and the store home of «Blusa» show P1 whatever variants chose, also after P2 was removed from the product.
24. The «Fotos» field accepts 12 photos: web shows the 4 × 4 box and «12 de 12 fotos. Llegaste al máximo.», mobile the same counter and «Puedes agregar hasta 12 fotos. La primera es la principal.» on an empty product; a save with 13 from any client is rejected with «Un producto puede tener hasta 12 fotos. Quita alguna y guarda de nuevo.».
25. Mobile, the «Variantes» selection heading reads «Selecciona variantes para cambiar su precio, stock o foto a la vez».
26. A row whose chosen photo is the second of five in «Fotos» is announced «foto 2 de 5», and the chooser names the same photo «Foto 2 de 5», also when the first photo is uploading or marked.
27. All selected variants share P2 and P2 is marked «Se eliminará»: the chooser opens with nothing preselected and **Aplicar** disabled.
28. A save from any client that chooses a photo of another product is rejected and nothing is written.
29. An inactive «L / Negro» keeps P3 and cannot be selected for **Elegir foto**; after activating it, it shows P3 in the catalog and can be changed.
30. Deleting «L / Negro» (no orders, stock 0) drops its choice; P3 stays in the product and the other Negro variants keep it.
31. No screen on web or mobile shows a photo button next to an option value or a «Fotos de Rojo» dialog or screen; the option editor's **Listo** applies without waiting for photos.
32. The web variant modal and the absence of **Cambiar combinación** behave as described in [Products · Variant modal (web)](../products.md#variant-modal-web); deleting a value's last variant from the modal confirms without «También sus fotos.».
33. A buyer photo of the red blouse identifies the product in message-to-order as before, through the product's photos.
34. Web, P3 applied to «L / Negro» and not saved: opening its modal and saving a price with **Guardar variante** saves only the price; the row still shows P3 as pending, leaving asks «¿Descartar cambios?», and the modal shows «Guarda o descarta los cambios del producto para eliminar esta variante.» instead of **Eliminar variante**. Mobile, the same in the inline editor.
35. A product without options shows no variants table and no **Elegir foto**; its cart and checkout lines show its primary.
36. With only «L / Rojo» selected, the chooser reads «Para L / Rojo» and shows no «Aplicar a las … seleccionadas.» line; with three selected it shows «Aplicar a las 3 seleccionadas.».

## Questions decided by the review gate

The founder confirms these answers in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. Is the photo chosen per variant (the founder's words) or per option value? | Per variant, assigned in bulk through the existing value chips («Rojo» chip → **Elegir foto**). | Both reviewers, rounds 1 and 2; review gate 2026-12-11 | The founder's literal words of 2026-12-11; the selection bar already edits by value chip for prices and stock; cart and checkout already resolve one photo per variant. Accepted cost: a size added later starts without a photo and the buyer sees the primary for it, matching its cart line. | Per option value: one choice per color inherited by new sizes, but a new choice on the value, an option-precedence rule for two options with photos, and no difference allowed between «S / Rojo» and «M / Rojo». |
| 2. Does the product photo limit stay at 8? | Raise it to 12. | Both reviewers; review gate 2026-12-11 | Each color's photo now takes a place of the product; with 8, a seller with 7 or more colors loses every general photo. The web 4 × 4 box holds exactly 12 and the mobile strip scrolls; every surface that says 8 is listed in the scope. | Keep 8 (no room for general photos with many colors); 16 or more (new web layout, heavier pages until resized photos exist). |
| 3. Can several variants share a photo, and what happens when it is removed? | Yes, any number share a photo; removing it leaves them without a chosen photo, showing the primary, with no extra notice. | Coordinator, on reviewer disagreement: the product reviewer chose this option, the UX/UI reviewer preferred a notice in round 1 and accepted this one in round 2; review gate 2026-12-11 | Per-variant choice needs sharing; the fallback equals a variant that never chose; gates do not add texts for rare cases and **Deshacer** covers mistakes until saving. The trigger to revisit is listed in [Out of this version](#out-of-this-version). | A sentence on the photo's removal («La usan 3 variantes; mostrarán la principal.»); blocking the removal of a chosen photo until its choices are cleared. |

## Decided unless objected

Accepted as is by the review gate in round 2; listed so the founder can confirm them in the pull request.

- **Elegir foto** lives in the variants table's selection bar (web button after **Editar precio de compra**; mobile in the **⋮** menu) and applies to the selected rows, including those hidden by **Filtrar por valor**; the choice is pending and saved with the product, never at once.
- The mobile selection heading becomes «Selecciona variantes para cambiar su precio, stock o foto a la vez»; the web bar has no heading to change.
- With no photos to choose, **Elegir foto** stays enabled and the chooser explains «Este producto no tiene fotos para elegir. Agrégalas en «Fotos».».
- The web variant modal and the mobile inline editor do not show or change the photo in this version.
- The chooser offers only uploaded, unmarked photos in their current order, plus «Sin foto» («Se muestra la principal del producto.»); it preselects only an offered choice all selected variants share (nothing when the shared photo is marked); no uploading from the chooser.
- «foto N de T» always counts every thumbnail in «Fotos», the same in rows, chooser and «Fotos».
- Rows show a thumbnail (32 px web inside the combination cell, 40 px mobile) only when the product has photos, a dashed square when the variant has none; the thumbnail is not a control and its information goes in the row's accessible name.
- A chosen photo is followed by identity: **Hacer principal** does not change which photo variants show.
- A choice (saved or pending) pointing to a photo the same form marked «Se eliminará» or «Se quitará» saves the variant without a chosen photo, successfully and without a message.
- A save that chooses a photo removed by another device or not of the product is rejected on that variant's row, form intact, with **Recargar producto** as the remedy; there is no silent fallback for that case.
- New variants start without a chosen photo; generated combinations never copy one.
- Inactive variants keep their chosen photo and cannot be selected to change it until activated.
- The jump target is the first active variant in saved order (out of stock included) matching every selected value that has a chosen photo; choosing only a size jumps too; with no such variant the large photo returns to the primary; a selection that does not change the target leaves the large photo where the buyer swiped.
- The gallery keeps the product's saved order and never reorders; accessible names lose the value suffix.
- Catalog card, store home, «Apariencia de la tienda» preview and the seller's mobile list keep the product's primary; orders still copy nothing about photos.
- Visual search is unchanged: product photos identify the product.
- Every new or changed text goes through the existing locale files in Spanish and Portuguese.
- The value photos built on this branch are removed without migration (no production data), and the option editor returns to its behavior before this branch.
- The meeting point with AI assistant product writes becomes a variant's chosen photo (a product photo identifier or none) and the 12-photo product limit; `fotos_de_valores` and value photos in **Ver producto** no longer have anything to assign or list.
- With one variant selected the chooser hides the bulk line instead of adding a singular form.
- Row thumbnails and chooser tiles reuse the «Fotos» thumbnails' loading and failure look.
- A pending chosen photo is not saved by **Guardar variante** and blocks **Eliminar variante** like any pending product edit.
- A product without options never has a chosen photo.
