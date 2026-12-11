# Photos per option value: product definition

**Status:** draft with open questions. Extends [Products · Photos](../products.md#photos) (up to 8 ordered photos per product, the first is the primary) and [Public catalog · Product page gallery](../public-catalog.md#product-page-gallery). Options, values and variants already exist ([Products · Model](../products.md#model)). Todoist task 6j8fM8rmFMmWM6PV, 2026-12-10. The technical design goes in `docs/drafts/fotos-por-variante-technical.md`.

## Problem and situation

A seller of blouses in five colors uploads one photo per color to the product today, because photos belong only to the product. A buyer opens the link from WhatsApp, picks «Rojo / M» and the large photo keeps showing the blue blouse that happens to be first. The buyer either swipes through every photo looking for the red one or writes «¿cómo se ve la roja?» in the chat, and the seller answers by sending the photo she already uploaded. The seller has no way to say «Rojo se ve así».

## Goal

The seller attaches photos to each value of an option («Rojo», «Azul») in the same product form, on web and mobile. In the catalog product page, choosing a variant jumps the large photo to that value's first photo at once, and the gallery keeps every photo with the chosen value's photos first.

Hypothesis: if it works, buyers stop asking in the chat how a color looks before ordering, and sellers of clothing and footwear load photos per color; it would show in the share of products with options that have value photos.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller creating or editing a product with colors, from the phone or the computer | Say which photos show each color while she types the values | Product form, option editor (web and mobile) |
| Buyer who opened the catalog link from the chat and is choosing a variant | See the color she chose without searching through the gallery | Public catalog product page |

## First-version scope

- Photos per **option value**: «Rojo» has its photos and every combination with «Rojo» («Rojo / S», «Rojo / M») shows them. Never per combination.
- A photo picker next to each value in the option editor of the product form, on web and mobile, with the same behavior as the product's «Fotos» field: upload, order of addition, **Hacer principal**, remove with **Deshacer**, failures and retry.
- Any option can carry value photos, and more than one option of a product can; the [featured value rule](#rules) decides which one the page follows.
- Public catalog product page: the gallery shows the product's photos plus every shown value's photos; selecting values reorders it and jumps the large photo to the featured value's first photo.
- Value photos identify the product in [visual search](../image-product-search.md) like any other photo of the product.
- Every other surface keeps showing the product's primary: catalog card, cart, checkout, the seller's product list, orders (see question 2).
- Meeting point with task 6j86F9W4gwq4jHM3 (on hold: tapping a thumbnail changes the large photo instead of opening the lightbox): this feature changes which photos the gallery receives, their order and the large photo after a selection; it does not define what a tap on a thumbnail does. Whatever thumbnails do at the time applies to value photos too.

## Out of this version

- Filtering the gallery to only the chosen value's photos. Trigger: buyers ask for it.
- Photos per combination («Rojo / M» different from «Rojo / S»). Trigger: a real case that per-value photos cannot express.
- Videos per value. Trigger: product videos exist.
- Reordering by drag in any photo field; **Hacer principal** stays the only way to change order. Trigger: the drag task for product photos.
- Choosing a value's photos from the product's photos already uploaded (instead of uploading them). Trigger: sellers report uploading the same photo twice.
- Cart and checkout thumbnails per variant, unless question 2 says otherwise.
- Recognizing the variant (not only the product) from a buyer's photo in [message-to-order](../message-to-order.md). Trigger: photo-to-variant identification is defined.
- Resized photos for the gallery. Real risk, flagged: the gallery downloads originals (up to 10 MB each); a product with 8 colors and 3 photos each has 24 value photos plus the general ones, so the page weight grows with this feature on mobile data. It is already a [known risk](../public-catalog.md#known-risks); this feature makes it larger. Trigger: resized image variants ([Images](../images.md)).

## Flow

Seller, web or mobile:

1. In the product form, she adds the option «Color» with the values «Rojo», «Azul» and «Negro».
2. Next to «Rojo» she taps the photo button, which opens «Fotos de Rojo», and adds two photos from the computer, the gallery or the camera. They start uploading at once.
3. She closes it with **Listo**; the button next to «Rojo» now shows the first photo and «2». She repeats it for «Azul». «Negro» stays without photos.
4. She saves the product with **Guardar producto** / **Guardar cambios**. Value photos are saved with everything else, all or nothing.

Alternatives:
- She saves while a value photo is still uploading or failed: nothing is sent and the form points at that value (see [When something fails](#when-something-fails)).
- She removes the value «Azul» (unsaved: «Se quitará»; saved: «Se eliminará»): its photos go with it; **Deshacer** brings the value back with its photos.
- She leaves the form with value photo changes: «¿Descartar cambios?».

Buyer, public catalog product page:

1. She opens the blouse: the large photo is the product's primary and the thumbnails show every photo, the product's first.
2. She chooses «Rojo»: the large photo changes at once to Rojo's first photo and the thumbnails show Rojo's photos first, then the product's, then Azul's.
3. She chooses «M»: Talla has no photos, so nothing moves.
4. She chooses «Azul»: the large photo jumps to Azul's first photo and Azul's photos move first.
5. She chooses «Negro», which has no photos: the large photo returns to the product's primary and the product's photos are first again.

## Screens

**Option editor, value row (web and mobile):**
- Each named value row gets a square photo button before the value's text field: web 32 px, mobile 44 pt. Without photos it is a dashed square with the photo icon; with photos it shows the value's first photo and a small counter «2». While any of its photos is uploading it carries a small spinner; with a failed or rejected photo, a warning icon. The empty last field «Agregar otro valor» has no photo button until it has a name.
- Accessible name: «Fotos de Rojo, 2 fotos» / «Fotos de Rojo, sin fotos» / «Fotos de Rojo, 1 foto no se subió».
- A value marked «Se quitará» or «Se eliminará» keeps its button dimmed and disabled; **Deshacer** on the value enables it again with its photos as they were.
- The collapsed option summary does not change.
- Product without options: no value photos; the product's «Fotos» field is the only one.

**«Fotos de Rojo» (web dialog, mobile full screen without the tab bar):**
- Title «Fotos de Rojo», with the value's current typed name.
- Web: the same «Fotos» box as the product (grid of 4 × 3, 2×2 first cell, actions on the photo, status line, photo viewer). Mobile: the same photo strip and its sheets. Same 8 places, thumbnail states, marks, texts, failures, focus and announcements as [Products · Photos](../products.md#photos), with these value texts:
  - Hint without photos (web tile, mobile sheet): «Hasta 8 fotos de Rojo. La primera se muestra cuando el comprador elige Rojo.»
  - Counter and limit texts as in the product field («2 de 8 fotos», «8 de 8 fotos. Llegaste al máximo.»).
- **Listo** closes it (web also Escape and the dialog's **Cerrar**; mobile also Android back and the iOS swipe). Nothing is applied or discarded on closing: the value's photo list is part of the form, uploads in progress keep running after closing, and the row button reflects their state. There is no **Cancelar** that reverts; changes are reverted with **Deshacer** on each photo or by discarding the form.
- Focus returns to the value's photo button on close.

**Product form, save and discard:**
- **Guardar producto** / **Guardar cambios** (web) and **Guardar** (mobile) stay enabled while value photos upload or failed. Pressing it sends nothing and says «Espera a que terminen de subir las fotos de Rojo.» or «Reintenta o quita las fotos de Rojo que no se subieron.» (web next to the option, mobile as the form-level message), opens the option editor on that option if collapsed, scrolls to the value and moves focus to its photo button. The product's own «Fotos» field is checked first, then options in order, then values in order; the first problem found is the one shown.
- «¿Descartar cambios?» also counts value photos: a value's list to save differs from the loaded one, or any value photo is uploading or failed. Discarding drops uploads in progress.

**Public catalog product page gallery:**
- Receives the product's photos and the photos of every value shown on the page, in the [gallery order](#rules). Values not shown (all their variants inactive) bring no photos.
- Counts by total photos: one photo in total looks as today's single photo, none in total shows the neutral block with the initial, two or more show the large photo with the thumbnail row.
- When the featured value changes, the large photo shows the first photo of the new order at once, without animation, and the thumbnail row scrolls to show it with `aria-current`. When a selection does not change the featured value, the large photo and the row stay where the buyer left them.
- Thumbnails of value photos keep the gallery's look; there is no label per value on the thumbnail. Their accessible names add the value: «Ver foto 1 de 12, Rojo». The lightbox steps through the same order, with the same indicator («1 de 12»).
- The large photo is never filtered or framed differently for value photos; themes apply as today.
- Loading: the large photo loads first, eagerly; thumbnails off-screen in the row load when they are about to scroll into view.

## Rules

| Aspect | Behavior |
| --- | --- |
| Owner of the photos | A photo belongs either to the product (general photos) or to one value of one option. Every variant with «Rojo» shows Rojo's photos; there is no assignment per variant. |
| Limit per value | Up to 8 photos per value, the same limit as the product's general photos and independent of them: the product keeps its 8 places and each value has 8 of its own. Core rejects a save with more from any client. |
| Order and first photo | Inside a value, the same rules as product photos: order of addition, the first unmarked one is «Principal» (the one the page jumps to), **Hacer principal** is the only way to reorder. |
| Files and uploads | The [image rules](../images.md#rules) and the upload rules of product photos. The limit of 2 photo jobs at a time and the 2-minute timeout are per form, shared by the product field and every value: 3 photos uploading for «Rojo» and 2 for the product still run 2 at a time. |
| Saving | Value photos are saved with the product, all or nothing, and only when the form changed them: each value's list is compared with its loaded list, as product photos are. A form that did not touch Azul's photos leaves them as they are in core. |
| Value renamed or reordered | Keeps its photos. Options reordered keep them too, and change which option is featured first (rule below). |
| Value removed or deleted | Its photos leave the product with it, in the same save. The value dropped by a save because it has no variants left (change combination, delete variant) also loses its photos; the confirmation that already says the value is dropped adds «y sus fotos» when it has photos. Files are not erased ([Images](../images.md)). |
| Option deleted | The photos of its only value leave with it. |
| New option on a product with photos | The product's general photos stay general; no photo moves to a value. |
| Value created by **Cambiar combinación** | Starts without photos. |
| Featured value | On the catalog product page, the featured value is the selected value of the **first option, in the seller's saved order, whose selected value has photos**. Example: options Color, Talla; Rojo and M both have photos; «Rojo / M» features Rojo. With Talla before Color, it features M. The seller decides by ordering options. If no selected value has photos, there is no featured value. |
| Gallery order | Without a featured value: the general photos in their order, then each shown value's photos, options in saved order and values in saved order. With a featured value: its photos first, then the general photos, then the other values' photos in the same order. Nothing is filtered. Example: general [G1, G2], Rojo [R1, R2], Azul [A1]: no selection → G1 G2 R1 R2 A1; «Rojo» → R1 R2 G1 G2 A1; «Azul» → A1 G1 G2 R1 R2. |
| Large photo on selection | When a selection changes the featured value (none → Rojo, Rojo → Azul, Azul → none), the large photo jumps to the first photo of the new order: the featured value's first photo, or the product's primary when there is none. Selecting a value of an option without photos, or another value of an option behind the featured one, does not move it. |
| Product without general photos | The gallery shows only value photos, in the order above; without a selection the large photo is the first value photo of that order. What the card, cart and checkout show is question 1. |
| Initial state | The page opens with no featured value, as today the page opens with nothing selected. A product with a single variant has nothing to select and shows general photos first. |
| Where value photos are shown | Only the seller's option editor and the public catalog product page gallery with its lightbox. The card, cart, checkout, the seller's product list, the «Apariencia de la tienda» preview and orders show the product's primary (see question 2). |
| Visual search | Value photos are photos of the product: they are indexed and identify the product, not the variant, as general photos do. |
| Current, not copied | Orders copy nothing about photos; every view shows the current photos. |
| Parity | Web and mobile apply the same limit, order, marks, texts and save rule. Core is the source of truth. |
| Concurrency | As product photos: value photo changes never invalidate another form's variants; between two forms that both changed the same value's photos, the last save wins. What happens to value photos when the value itself was deleted by another device is resolved by the product's existing concurrency rule. To be resolved in implementation: how this fits `structureVersion`. |
| Existing products | No conversion: every existing value starts without photos and every existing photo stays general (there is no production data). |

## When something fails

Each value's photo field has exactly the failures, texts and remedies of [Products · Photo failures](../products.md#photo-failures) (weight, dimensions, format, preparation, upload, retry of an unreadable file), shown inside «Fotos de Rojo», plus the row button's warning icon. The product save adds:

| Situation | What the seller sees | What she can do |
| --- | --- | --- |
| Save succeeds | The usual save outcome; value buttons show the saved first photos | Continue |
| Save while a value photo uploads or failed | «Espera a que terminen de subir las fotos de Rojo.» / «Reintenta o quita las fotos de Rojo que no se subieron.», focus on Rojo's photo button, nothing sent | Wait, retry or remove, then save |
| Save rejected for more than 8 photos in a value (another client) | «Rojo puede tener hasta 8 fotos. Quita alguna y guarda de nuevo.» next to the option (web) or as the form-level message (mobile), focus on Rojo's photo button, form intact | Remove photos and save |
| Save rejected because a value photo no longer exists, belongs to another business or is repeated | That thumbnail in «Fotos de Rojo»: «No pudimos usar esta foto. Quítala o súbela de nuevo.»; Rojo's button shows the warning; message «No pudimos usar una foto de Rojo. Quítala o súbela de nuevo.», focus on Rojo's photo button. Without a usable value: «No pudimos usar una de las fotos. Quítala o súbela de nuevo.» | Remove or re-upload |
| No connection or answer in doubt on save | The product form's existing texts; nothing about photos is assumed saved | The form's existing remedy |
| Catalog: a value photo URL cannot be resolved | The photo is left out of the gallery and reported, as with general photos; if it was the featured value's only photo, that value counts as without photos | Nothing for the buyer |
| Catalog: the large photo fails to load after a jump | The gallery's existing failure behavior for that photo | Nothing new |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller (any user of the company) | Value photos of her company's products in the form | Add, remove, make first, per value, on web and mobile | Attach photos of another company to her values (rejected as an unusable photo) |
| Buyer with the catalog link | Photos of the shown values of an offered product | Choose variants and browse the gallery | See photos of values not shown (all variants inactive) or of hidden products |

## Information that is kept

- Per value: its ordered list of photos, until the value or the photo is removed. Account data of the company; nothing on the phone.
- Nothing copied into orders, carts or checkouts: photos are presentation and always current.
- No history of former photos; removed files keep their public address, as today.

## Vocabulary

- **Fotos generales** (in this document): the product's own photos, today's «Fotos» field. The interface keeps calling the field «Fotos»; it does not introduce the term.
- **Fotos de Rojo**: the photos of a value, named in the interface by the value's name.
- **Featured value** (document only, not shown): the selected value whose photos the product page puts first.

## Closed decisions

| Decision | Why |
| --- | --- |
| Photos are assigned to the option value, never to a combination | Founder, 2026-12-08: 8 colors × 5 sizes are 40 combinations but 8 photo sets; the Shopify model, and the per-combination one is the painful path guides advise against. |
| The value picker lives in the same product form, next to each value | Founder request: the seller loads everything in one place. |
| A value without photos falls back to the general photos | Founder: a value without photos never breaks the page. |
| The gallery shows every photo, the featured value's first; it does not filter | Founder: v1 jumps and reorders; filtering waits for buyers asking for it. |
| Up to 8 photos per value | Same limit as product photos (task scope). |
| With several options with photos, the first option in saved order decides | Deterministic and controlled by the seller with the order she already manages; «last option touched» would jump away from the color when choosing a size. |
| Only the product page changes for buyers; card, cart and checkout keep the primary | Founder decision of 2026-10-27 that only the product page shows more than the primary. |

## Acceptance criteria

1. On web, in a new product, the seller adds «Color: Rojo, Azul», opens «Fotos de Rojo», adds 2 photos and saves: the product opens and Rojo's button shows its first photo and «2».
2. On mobile, in a saved product, the seller opens «Fotos de Azul», takes 1 photo with the camera, taps **Listo** and **Guardar**: the product is saved and the web shows the same photo on Azul.
3. With a Rojo photo still uploading, **Guardar cambios** sends nothing, says «Espera a que terminen de subir las fotos de Rojo.» and focuses Rojo's photo button; once the upload ends, saving succeeds.
4. In «Fotos de Rojo» with 8 photos, the add tile is gone and «8 de 8 fotos. Llegaste al máximo.» shows; the product's own «Fotos» field still allows its 8.
5. The seller marks the value «Azul» «Se eliminará» (no orders, no stock) and saves: Azul and its photos are gone from the form and the catalog; before saving, **Deshacer** restores Azul with its photo.
6. The seller renames «Rojo» to «Rojo vino» and saves: the photos stay on the value and the dialog title is «Fotos de Rojo vino».
7. A form that did not touch Azul's photos saves after another device added a photo to Azul: Azul keeps the other device's photo.
8. Buyer, product with general [G1, G2], Rojo [R1, R2], Azul [A1], Talla without photos: the page opens on G1 with thumbnails G1 G2 R1 R2 A1; choosing «Rojo» shows R1 large at once with thumbnails R1 R2 G1 G2 A1; choosing «M» moves nothing; choosing «Azul» shows A1 with A1 G1 G2 R1 R2; choosing «Negro» (no photos) shows G1 with G1 G2 R1 R2 A1. No reload.
9. Buyer swipes to G2 after choosing «Negro», then chooses «M»: the large photo stays on G2.
10. Product with options Color and Talla, both with photos for «Rojo» and «M»: «Rojo / M» features Rojo; after the seller moves Talla before Color, «Rojo / M» features M.
11. A value whose variants are all inactive is not shown and its photos are not in the gallery or the lightbox.
12. The catalog card, the cart line and the checkout thumbnail of a product whose «Rojo» has photos show the product's primary, whichever variant was chosen (unless question 2 changes it).
13. A product with one general photo and no value photos looks exactly as today; a product with no photos at all shows the neutral block with its initial.
14. A buyer photo of the red blouse identifies the product in message-to-order even when the red photo exists only as a value photo.

## Open items and questions

Questions (answer with the option number):

1. A product with value photos but no general photos has no primary today, so its catalog card, cart line, checkout thumbnail and the seller's mobile list show the placeholder.
   (1) Fall back to the first value photo (first option in saved order with photos, first value with photos, its first photo) wherever the primary is shown, and the form says so. Recommended: the seller who only uploads per color still gets a card with a photo; no new field.
   (2) Keep the placeholder; the seller must add a general photo for the card. No change outside the product page, but a catalog with color-only photos looks empty.

2. The cart and the checkout show one line per variant, today with the product's primary, so «Rojo / M» and «Azul / M» of the same blouse show the same photo.
   (1) Keep the product's primary in the cart and the checkout. Recommended: the task bounds the change to the product page; the line already names its combination.
   (2) Show the line's featured value photo (falling back to the primary) in the cart and the checkout. The buyer sees each color she ordered; it extends this feature to the cart, the checkout and open checkout links.

Decided unless objected:
- With several options with photos, the page follows the first option in saved order whose selected value has photos; selecting a value of an option behind it does not move the photo.
- Selecting a value without photos when nothing else is featured returns the large photo to the product's primary; a selection that does not change the featured value leaves the large photo where the buyer swiped.
- Value photos are uploaded in «Fotos de Rojo»; there is no choosing from the product's already uploaded photos, so the same photo uploaded in both places appears twice in the gallery.
- The picker is a photo button before each value in the option editor that opens «Fotos de Rojo» (web dialog, mobile full screen) with the same field as the product; **Listo** closes without applying or discarding, uploads keep running.
- Each value has 8 places of its own; the upload queue (2 at a time) is shared by the whole form.
- Removing or deleting a value removes its photos in the same save; **Deshacer** restores them; the automatic drop of a value without variants says «y sus fotos» in its confirmation.
- Value photos of values not shown in the catalog (all variants inactive) are left out of the gallery.
- Value photo thumbnails carry the value in their accessible name («Ver foto 1 de 12, Rojo»), with no visible label per value.
- Off-screen thumbnails load as they approach view; the large photo loads first.
- Value photos are indexed for visual search and identify the product, not the variant.
- The collapsed option summary does not change.
