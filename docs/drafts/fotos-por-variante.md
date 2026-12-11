# Photos per option value and variant editing in the product form: product definition

**Status:** definition ready to implement. Approved by the review gate in round 3 (2026-12-10), which decided the open questions and accepted the «Decided unless objected» list (see [Questions decided by the review gate](#questions-decided-by-the-review-gate)); the founder confirms them in the pull request. Extends [Products · Photos](../products.md#photos) (up to 8 ordered photos per product, the first is the primary) and [Public catalog · Product page gallery](../public-catalog.md#product-page-gallery). Options, values and variants already exist ([Products · Model](../products.md#model)). Founder addenda of 2026-12-08 in the same task: the saved variant opens in a modal inside the web product form, and **Cambiar combinación** is removed. Todoist task 6j8fM8rmFMmWM6PV, 2026-12-10. The technical design goes in `docs/drafts/fotos-por-variante-technical.md`.

## Problem and situation

A seller of blouses in five colors uploads one photo per color to the product today, because photos belong only to the product. A buyer opens the link from WhatsApp, picks «Rojo / M» and the large photo keeps showing the blue blouse that happens to be first. The buyer either swipes through every photo looking for the red one or writes «¿cómo se ve la roja?» in the chat, and the seller answers by sending the photo she already uploaded. The seller has no way to say «Rojo se ve así».

On the web, the same seller who wants to fix the price of «L / Azul» taps the row and lands on a separate variant page; if the product form had unsaved edits she is first asked to discard them, and she must come back to the product afterwards. That page also offers **Cambiar combinación**, which re-maps an existing variant to other values: it adds rules (orders keep the old text, values left without variants are dropped, a new value is appended) for a correction the seller makes just as well by deactivating the variant and creating the right one.

## Goal

The seller attaches photos to each value of an option («Rojo», «Azul») in the same product form, on web and mobile. In the catalog product page, choosing a variant jumps the large photo to that value's first photo at once, and the gallery keeps every photo with the chosen value's photos first. On the web, editing a saved variant happens in a modal over the product form, without leaving it, and a variant's combination can no longer be changed.

Hypothesis: if it works, buyers stop asking in the chat how a color looks before ordering, and sellers of clothing and footwear load photos per color; it would show in the share of products with options that have value photos.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller creating or editing a product with colors, from the phone or the computer | Say which photos show each color while she types the values | Product form, option editor (web and mobile) |
| Seller fixing one variant's price, SKU or stock from the computer | Edit it without leaving the product or losing other edits | Web product form, variant modal |
| Buyer who opened the catalog link from the chat and is choosing a variant | See the color she chose without searching through the gallery | Public catalog product page |

## First-version scope

- Photos per **option value**: «Rojo» has its photos and every combination with «Rojo» («Rojo / S», «Rojo / M») shows them. Never per combination.
- A photo picker next to each value in the option editor of the product form, on web and mobile, with the same behavior as the product's «Fotos» field: upload, order of addition, **Hacer principal**, remove with **Deshacer**, failures and retry.
- Any option can carry value photos, and more than one option of a product can; the [featured value rule](#rules) decides which one the page follows.
- Public catalog product page: the gallery shows the product's photos plus every shown value's photos; selecting values reorders it and jumps the large photo to the featured value's first photo.
- Value photos identify the product in [visual search](../image-product-search.md) like any other photo of the product.
- Web product form: clicking a saved variant opens its editor in a modal inside the form; the separate variant page disappears ([Variant modal](#variant-modal-web)).
- **Cambiar combinación** is removed from every surface: button, dialog, flow and texts. A seller who needs another combination deactivates the variant and adds the new one ([Removing «Cambiar combinación»](#removing-cambiar-combinación)).
- Every other surface keeps showing the product's primary: catalog card, cart, checkout, the seller's product list, orders, whatever variant was chosen.
- Meeting point with task 6j86F9W4gwq4jHM3 (on hold: tapping a thumbnail changes the large photo instead of opening the lightbox): this feature changes which photos the gallery receives, their order and the large photo after a selection; it does not define what a tap on a thumbnail does. Whatever thumbnails do at the time applies to value photos too.

## Out of this version

- Filtering the gallery to only the chosen value's photos. Trigger: buyers ask for it.
- Photos per combination («Rojo / M» different from «Rojo / S»). Trigger: a real case that per-value photos cannot express.
- Videos per value. Trigger: product videos exist.
- Reordering by drag in any photo field; **Hacer principal** stays the only way to change order. Trigger: the drag task for product photos.
- Choosing a value's photos from the product's photos already uploaded (instead of uploading them). Trigger: sellers report uploading the same photo twice.
- Cart and checkout thumbnails per variant, and a primary taken from value photos when the product has no general photos. Trigger: buyers confuse cart lines, or sellers report catalogs with color-only photos.
- Any replacement for changing a variant's combination. Trigger: sellers report that deactivate-and-create loses something they need.
- Recognizing the variant (not only the product) from a buyer's photo in [message-to-order](../message-to-order.md). Trigger: photo-to-variant identification is defined.
- Resized photos for the gallery. Real risk, flagged: the gallery downloads originals (up to 10 MB each); a product with 8 colors and 3 photos each has 24 value photos plus the general ones, so the page weight grows with this feature on mobile data. It is already a [known risk](../public-catalog.md#known-risks); this feature makes it larger. Trigger: resized image variants ([Images](../images.md)).

## Flow

Seller, web or mobile:

1. In the product form she opens the option editor (web: the option inside the Variants card; mobile: the «Opciones» screen) and adds «Color» with the values «Rojo», «Azul» and «Negro».
2. Next to «Rojo» she taps the photo button, which opens «Fotos de Rojo», and adds two photos from the computer, the gallery or the camera. They start uploading at once.
3. She goes back to the option editor (web **Cerrar**; mobile the header back arrow). The button next to «Rojo» shows the first photo and «2», with a spinner while they upload. She does the same for «Azul». «Negro» stays without photos.
4. When the uploads end she presses the option editor's **Listo** (web: the option's; mobile: the «Opciones» header). The options, values and value photos go into the form as pending edits.
5. She saves the product with **Guardar producto** / **Guardar cambios** (web) or **Guardar** (mobile). Value photos are saved with everything else, all or nothing.

Alternatives:
- She presses the option editor's **Listo** while a value photo is still uploading or failed: nothing is applied and the editor points at that value ([Value photos and the option editor](#value-photos-and-the-option-editor)).
- She leaves an open option without applying it, with value photo changes in it (web: **Eliminar** on the option, **Editar** on another option, leaving or reloading the page; mobile: **X** or back on «Opciones»): «¿Descartar cambios?» asks first; **Descartar** drops the photos added there with the rest of that edit, uploads included, and **Seguir editando** keeps them.
- She removes the value «Azul» (unsaved: «Se quitará»; saved: «Se eliminará»): its photos go with it; **Deshacer** brings the value back with its photos.
- She leaves the product form with applied value photo changes: «¿Descartar cambios?».

Buyer, public catalog product page:

1. She opens the blouse: the large photo is the product's primary and the thumbnails show every photo, the product's first.
2. She chooses «Rojo»: the large photo changes at once to Rojo's first photo and the thumbnails show Rojo's photos first, then the product's, then Azul's.
3. She chooses «M»: Talla has no photos, so nothing moves.
4. She chooses «Azul»: the large photo jumps to Azul's first photo and Azul's photos move first.
5. She chooses «Negro», which has no photos: the large photo returns to the product's primary and the product's photos are first again.

Seller, web, editing a saved variant:

1. On the product page of «Blusa» she clicks «L / Azul» in «Variantes del producto». A modal opens over the form; the URL and the form behind it do not change, and other unsaved edits of the form stay as typed.
2. She changes **Precio de venta** from S/ 45.00 to S/ 42.00 and presses **Guardar variante**: «Variante guardada.»; the row in the table shows S/ 42.00.
3. She closes the modal with **Cerrar** and keeps editing the product.

Seller who typed «L / Azul» when she meant «L / Rojo»:

1. She opens «L / Azul» and presses **Desactivar variante** (or **Eliminar variante** when it never had orders and its stock is 0).
2. In «Variantes del producto» she adds «L / Rojo» with **Agregar L / Rojo** from the uncreated combinations, or by adding the value «Rojo» if it does not exist, and saves the product.
3. Orders that already have «L / Azul» keep that text, as every order keeps the combination it copied.

## Screens

**Option editor, value row (web and mobile):**
- Each named value row gets a square photo button before the value's text field: 44 px on mobile and on web below the `sm` breakpoint (phone-width browsers), 32 px on web from `sm` up, the web control size of the product screens. Without photos it is a dashed square with the photo icon; with photos it shows the value's first photo and a small counter «2». While any of its photos is uploading it carries a small spinner; with a failed or rejected photo, a warning icon. The empty last field «Agregar otro valor» has no photo button until it has a name. Clearing the name of a value that already has a row keeps its photo button and its photos; the empty name is a name error that blocks **Listo** as today, and «Fotos de Rojo» is titled «Fotos de este valor» while the name is empty.
- With a failed or rejected photo, the value row also shows one visible line under the value field, in the error color, with the product strip's wording and singular and plural forms. Web: «1 foto no se subió. Ábrela para ver por qué.» / «2 fotos no se subieron. Ábrelas para ver por qué.», and for a photo the save rejected «No pudimos usar una foto. Ábrela para quitarla o subirla de nuevo.». Mobile, as the product strip: «1 foto no se subió. Tócala para ver por qué.» / «2 fotos no se subieron. Tócalas para ver por qué.» and «No pudimos usar una foto. Tócala para quitarla o subirla de nuevo.». The icon is never the only sign. Uploading alone shows no line; a value with photos both uploading and failed shows the spinner and the failure line.
- Accessible name: «Fotos de Rojo, 2 fotos» / «Fotos de Rojo, sin fotos» / «Fotos de Rojo, 1 foto no se subió».
- A value marked «Se quitará» or «Se eliminará» keeps its button dimmed and disabled; **Deshacer** on the value enables it again with its photos as they were.
- The collapsed option summary (web) and the options summary in the mobile product form do not change. They never need an upload or failure state: the option editor applies only with every value photo uploaded.
- Product without options: no value photos; the product's «Fotos» field is the only one.

**«Fotos de Rojo» (web dialog, mobile full screen without the tab bar):**
- Title «Fotos de Rojo», with the value's current typed name.
- Web: the same «Fotos» box as the product (grid of 4 × 3, 2×2 first cell, actions on the photo, status line, photo viewer). Mobile: the same photo strip and its sheets. Same 8 places, thumbnail states, marks, texts, failures, focus and announcements as [Products · Photos](../products.md#photos), with these value texts:
  - Hint without photos (web tile, mobile sheet): «Hasta 8 fotos de Rojo. La primera es la principal de Rojo.» (It promises nothing about the catalog, because with several options with photos the first option decides.)
  - Counter and limit texts as in the product field («2 de 8 fotos», «8 de 8 fotos. Llegaste al máximo.»).
- It has no **Listo** and no **Cancelar**: it is a view of one value inside the option editor, not a separate edit. Web closes it with **Cerrar**, Escape or a click outside; mobile with the header back arrow, Android back or the iOS swipe. Closing applies and discards nothing: the changes stay in the option editor's working copy, uploads keep running there and the row button shows their state. They are applied by the option editor's **Listo** and dropped by leaving it without applying ([Value photos and the option editor](#value-photos-and-the-option-editor)).
- Focus returns to the value's photo button on close.

**Product form, save and discard:**
- The product save never meets a value photo uploading or failed: the option editor applies only when all its value photos are uploaded, and on web **Guardar** stays disabled while an option editor is open, as today («Pulsa «Listo» en la opción…»). The product's own «Fotos» field keeps its blocked-save behavior.
- «¿Descartar cambios?» on the product form also counts value photos: an applied value list that differs from the loaded one. Discarding the form drops them.
- A save rejected for a value photo is in [When something fails](#when-something-fails).

**Variant modal (web):** see [Variant modal](#variant-modal-web).

**Public catalog product page gallery:**

- Receives the product's photos and the photos of every value shown on the page, in the [gallery order](#rules). Values not shown (all their variants inactive) bring no photos.
- Counts by total photos: one photo in total looks as today's single photo, none in total shows the neutral block with the initial, two or more show the large photo with the thumbnail row.
- When the featured value changes, the large photo shows the first photo of the new order at once, without animation, and its thumbnail (first in the row) takes `aria-current`. When a selection does not change the featured value, the large photo and the row stay where the buyer left them.
- While the jumped-to photo loads, the large photo shows the gallery's existing loading state for a photo not yet loaded (the neutral photo surface) and then the photo; a photo that fails shows the gallery's existing failure state. Nothing new.
- The jump has no screen-reader announcement in v1: focus stays on the selector the buyer used, and the large photo's accessible name changes («Ver foto 1 de 12, Rojo»). Today's gallery announces nothing when the large photo changes either; the only live region is the lightbox's indicator.
- Thumbnails of value photos keep the gallery's look; there is no label per value on the thumbnail. Their accessible names add the value: «Ver foto 1 de 12, Rojo». The lightbox steps through the same order, with the same indicator («1 de 12»).
- The large photo is never filtered or framed differently for value photos; themes apply as today.
- Loading: as today. The first large photo loads first, eagerly; thumbnails are requested after it loaded or failed and wrap onto more lines as today. More photos means more downloads ([Out of this version](#out-of-this-version)).

### Value photos and the option editor

Ownership rule: **changes to a value's photos (added, removed, made first) are part of the option edit**, exactly like a value's name. While the option is open they live in its working copy (web: the open option's buffer; mobile: the «Opciones» screen's working copy); its **Listo** moves them into the form as pending edits. Any other way out of an open option that would drop value photo changes asks the existing «¿Descartar cambios?» first («Se perderán los cambios que no guardaste.», **Descartar** / **Seguir editando**): no exit drops uploaded or uploading value photos silently. No control is added to the option editor. The product save writes the applied edits to core. Nothing about value photos is ever pending in two places.

Removing a value itself, or undoing that, keeps acting where it acts today on each platform: on web the value's trash icon and **Deshacer** mark the value in the form at once, not in the buffer; on mobile in the «Opciones» working copy. The value's photos follow the value: marked with it, restored with its **Deshacer**, removed when the product is saved.

| Level | Action | Effect on value photos |
| --- | --- | --- |
| «Fotos de Rojo» (web dialog; mobile screen stacked on «Opciones») | **Cerrar**, Escape, click outside (web); back arrow, Android back, iOS swipe (mobile) | Returns to the option editor; changes and running uploads stay in the working copy. No confirmation. |
| Option editor, web (one option open) | **Listo** with every value photo uploaded | Applies the option, its values and their photos to the form; the option collapses. |
| Option editor, web | **Listo** with a value photo uploading or failed | Applies nothing. Next to the value: «Reintenta o quita las fotos de Rojo que no se subieron.» when any is failed or rejected, otherwise «Espera a que terminen de subir las fotos de Rojo.»; focus to Rojo's photo button. **Listo** stays enabled, as today on web and as the product's **Guardar** does with photos. |
| Option editor, web | **Eliminar** on a new option (not yet applied) | Without value photo changes, as today: the option disappears. With value photo changes: «¿Descartar cambios?»; **Descartar** drops the option and its photos, cancelling uploads; **Seguir editando** keeps the editor open. |
| Option editor, web | **Eliminar** on an option already in the form | Today's refusal comes first: when the removal is refused (a saved option with several values, or the last active value), it asks nothing, drops nothing and the editor stays open with today's notice, value photo changes included. When the removal is allowed and there are no unapplied value photo changes, as today: the option is marked «Se quitará» or «Se eliminará» and the editor closes; photos applied before stay with the marked option and come back with **Deshacer**. When it is allowed and there are unapplied value photo changes: «¿Descartar cambios?» first; **Descartar** drops those changes, cancelling uploads, then marks the option as today. On an unsaved product whose only option it is, today's «¿Quitar las opciones?» confirmation is the only question and also covers the photos. |
| Option editor, web | **Editar** on another option | With unapplied value photo changes in the open one: «¿Descartar cambios?»; **Descartar** drops them and opens the other option; **Seguir editando** stays. Without them, as today: the other option opens at once and typed names and values of the open one are dropped without a prompt. This difference is deliberate: the prompt protects uploads, and this feature does not change how typed names behave. |
| Product page, web | Leave, the form's **Cancelar**, **Recargar producto**, or close or reload the tab with an open option holding value photo changes | The product form's discard guard counts them as changes: «¿Descartar cambios?» (the browser's own warning when closing or reloading the tab). **Descartar** drops them and cancels uploads. |
| «Opciones», mobile | Header **Listo** with every value photo uploaded | Applies every option, value and value photo to the form and returns to it. |
| «Opciones», mobile | Header **Listo** with a value photo uploading or failed | A deliberate exception to today's rule that the header **Listo** is disabled while an option has errors: photo states keep it enabled, because an upload ends on its own and a disabled button would not say why; option errors keep disabling it as today. Pressing it applies nothing; «Opciones» gains a message line at its top that says «Reintenta o quita las fotos de Rojo que no se subieron.» when any is failed or rejected, otherwise «Espera a que terminen de subir las fotos de Rojo.»; the screen expands Rojo's option if collapsed, scrolls to Rojo and accessibility focus goes to its photo button. The option card's own **Confirmar** inside «Opciones» (named so that only one «Listo» is on screen) only collapses its card, as today, and does not wait for uploads. |
| «Opciones», mobile | **X** or Android back | As today, with any change asks «¿Descartar cambios?» (the screen's existing guard already covers option edits); value photo changes count as changes. **Descartar** drops them, cancelling uploads, and returns to the form; **Seguir editando** stays. Without changes it leaves at once. |
| Product form, both | **Guardar** | Saves the applied value photos with everything else, all or nothing. |
| Product form, both | Leave or cancel with applied value photo changes | «¿Descartar cambios?», as for any other change. |

Reopening the option editor after **Listo** starts a new working copy from the form's pending state: photos applied before are there, kept or marked as they were.

## Rules

| Aspect | Behavior |
| --- | --- |
| Owner of the photos | A photo belongs either to the product (general photos) or to one value of one option. Every variant with «Rojo» shows Rojo's photos; there is no assignment per variant. |
| Limit per value | Up to 8 photos per value, the same limit as the product's general photos and independent of them: the product keeps its 8 places and each value has 8 of its own. Core rejects a save with more from any client. |
| Order and first photo | Inside a value, the same rules as product photos: order of addition, the first unmarked one is «Principal» (the one the page jumps to), **Hacer principal** is the only way to reorder. |
| Files and uploads | The [image rules](../images.md#rules) and the upload rules of product photos. The limit of 2 photo jobs at a time and the 2-minute timeout are per form, shared by the product field and every value: 3 photos uploading for «Rojo» and 2 for the product still run 2 at a time. |
| Ownership while editing | See [Value photos and the option editor](#value-photos-and-the-option-editor): they follow the option editor's apply and discard, and the option editor applies only with every value photo uploaded. |
| Saving | Value photos are saved with the product, all or nothing, and only when the form changed them: each value's list is compared with its loaded list, as product photos are. A form that did not touch Azul's photos leaves them as they are in core. |
| Value renamed or reordered | Keeps its photos. Options reordered keep them too, and change which option is featured first (rule below). |
| Value removed or deleted | Its photos leave the product with it, in the same save. The value dropped by a save because it has no variants left (deleting a variant) also loses its photos; the confirmation that already says the value is dropped adds one sentence when it has photos: «“Azul” se quitará de Color porque no le quedan variantes. También sus fotos.» Files are not erased ([Images](../images.md)). |
| Option removed or deleted | The photos of every value of the option leave with it, the value the variants keep included (they lose that attribute and its photos; general photos stay). |
| Removal texts | When the affected values have photos, the existing removal lines add one sentence. Value line: «Rojo se eliminará al guardar con 3 variantes y sus QR. También sus fotos.» / «Rojo se quitará al guardar. También sus fotos.». Option line: «Color se eliminará al guardar. Las variantes pierden «Rojo» y conservan todo lo demás, salvo las fotos de sus valores.» / «Color se quitará al guardar. Quedan las combinaciones con «Rojo». También se quitan las fotos de sus valores.». Without photos the lines are as today. |
| New option on a product with photos | The product's general photos stay general; no photo moves to a value. |
| Featured value | On the catalog product page, the featured value is the selected value of the **first option, in the seller's saved order, whose selected value has photos**. Example: options Color, Talla; Rojo and M both have photos; «Rojo / M» features Rojo. With Talla before Color, it features M. The seller decides by ordering options. If no selected value has photos, there is no featured value. |
| Gallery order | Without a featured value: the general photos in their order, then each shown value's photos, options in saved order and values in saved order. With a featured value: its photos first, then the general photos, then the other values' photos in the same order. Nothing is filtered. Example: general [G1, G2], Rojo [R1, R2], Azul [A1]: no selection → G1 G2 R1 R2 A1; «Rojo» → R1 R2 G1 G2 A1; «Azul» → A1 G1 G2 R1 R2. |
| Large photo on selection | When a selection changes the featured value (none → Rojo, Rojo → Azul, Azul → none), the large photo jumps to the first photo of the new order: the featured value's first photo, or, when there is none, the first photo of the order without a featured value (the product's primary, or the first value photo when the product has no general photos). Selecting a value of an option without photos, or another value of an option behind the featured one, does not move it. |
| Product without general photos | The product has no primary: the catalog card, cart, checkout, store home and the seller's mobile list show their placeholder, as for a product without photos. The product page gallery shows only value photos, in the order above; without a selection the large photo is the first value photo of that order (Rojo's first, when Color is the first option and Rojo its first value with photos). The seller adds a general photo in «Fotos» to give the card a photo. |
| Initial state | The page opens with no featured value, as today the page opens with nothing selected. A product with a single variant has nothing to select and shows general photos first. |
| Where value photos are shown | Only the seller's option editor and the public catalog product page gallery with its lightbox. The card, cart, checkout, store home, the seller's product list, the «Apariencia de la tienda» preview and orders show the product's primary, whatever variant was chosen. |
| Repeated image | The same image may appear only once in the whole product: core rejects a save that lists it twice in one list, in the general list and a value list, or in two values, like a repeat inside one list. The forms never send it, because every photo of a value is uploaded in that value. |
| Visual search | Value photos are photos of the product: they are indexed and identify the product, not the variant, as general photos do. |
| Current, not copied | Orders copy nothing about photos; every view shows the current photos. |
| Parity | Web and mobile apply the same limit, order, marks, texts and save rule. Core is the source of truth. |
| Concurrency | As product photos: value photo changes never invalidate another form's variants; between two forms that both changed the same value's photos, the last save wins. What happens to value photos when the value itself was deleted by another device is resolved by the product's existing concurrency rule. To be resolved in implementation: how this fits `structureVersion`. |
| Existing products | No conversion: every existing value starts without photos and every existing photo stays general (there is no production data). |

## Variant modal (web)

Web only. Mobile already edits a saved variant inline in its row ([Products · Mobile inline variant editor](../products.md#mobile-inline-variant-editor)) and does not change. The modal brings the web to the same model: one product screen, variants edited inside it.

| Aspect | Behavior |
| --- | --- |
| Opening | Clicking the combination of a saved row in «Variantes del producto» (today a link to the variant page) opens the modal. A «Nueva» row keeps its existing unsaved-variant dialog. A row marked «Se quitará» or «Se eliminará» (by itself, its value or its option) does not open it: its combination is plain text, as mobile rows so marked do not expand. While a web option editor is open the combinations are plain text and do not open the modal, as **Guardar** is disabled then; they open again after the option's **Listo**. A product without options has no rows and does not change. Opening never asks «¿Descartar cambios?»: the form's pending edits stay pending. |
| Title | The saved combination, «L / Azul», with «Variante de Blusa» under it (the saved product name); «Desactivada» as text when inactive. A value or product rename pending in the form does not change it until the product is saved. No **Cambiar combinación**. |
| Content | Today's variant page content, unchanged: **Precio de venta** with the volume prices link, **Precio de compra**, **SKU**, the QR with **Imprimir**, **Desactivar variante** / **Activar variante** and **Eliminar variante** or the first reason it cannot be deleted (orders, then stock, then only variant). |
| Stock | Read-only, as today, with «El stock se cambia en la tabla de variantes del producto.». Stock is edited in the table behind the modal and saved with **Guardar cambios**. |
| Volume prices | The link opens the volume prices view inside the same modal, as the unsaved-variant dialog does today, and returns to it with its typed values. |
| Saving | **Guardar variante** saves at once only the fields that differ from what Yoyos last answered for the variant. It is disabled until a field differs and while a value is invalid. It saves what the modal shows. A price of this variant pending in the form (a bulk price) shows in the modal's field and is saved with **Guardar variante**, then stops being pending; the variant's stock pending in the table, and every other pending edit, stay pending for **Guardar cambios**: the row keeps the typed stock and the form keeps counting it as a change («¿Descartar cambios?», **Guardar cambios**). «Variante guardada.» shows inside the modal and the table row shows the answered price, purchase price, volume prices and SKU. |
| Status and delete | **Desactivar variante**, **Activar variante** and **Eliminar variante** keep today's confirmations and are saved when confirmed. **Eliminar variante** is offered only without pending product edits; otherwise its place says «Guarda o descarta los cambios del producto para eliminar esta variante.». Deleting closes the modal, says «Variante eliminada.» and the form shows the product as core left it (it can reload it because nothing is pending): the row is gone and, when it was a value's last variant, the value and its photos are gone from the option and the uncreated combinations are recomputed. |
| Closing | **Cerrar**, Escape or a click outside. With typed values not saved, it asks «¿Descartar cambios?» (**Descartar** / **Seguir editando**) about the modal's values only; the form is never discarded from the modal. Focus returns to the row's combination. The modal is not a browser history entry: the back button leaves the product page as today. |
| Actions in flight | The pressed button shows «Guardando…», «Desactivando…», «Activando…» or «Eliminando…»; the other actions and closing are disabled until the answer. |
| Printing | **Imprimir** prints the variant's label through the browser print dialog, as today. |
| Old variant address | `/products/:productId/variants/:variantId` leads to the product page, without opening the modal. A variant or product of another company behaves as non-existent, as today. |
| Concurrency | Not a structural write: last write wins for each field, and only changed fields are sent, as on mobile. |

| Situation | What the seller sees | What she can do |
| --- | --- | --- |
| Save succeeds | «Variante guardada.» in the modal; the row shows the answered values; the modal stays open | Keep editing or close |
| Known refusal | Modal intact, each field with its reason, the same texts as the [mobile inline editor](../products.md#mobile-inline-variant-editor) | Correct and save again |
| No connection | «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.»; nothing sent | Save again |
| In doubt | «No se pudo confirmar si se guardó la variante. Inténtalo otra vez.», never «Variante guardada.» | Save again: the values replace the stored ones |
| Variant or product deleted elsewhere | «Esta variante ya no existe.» with **Recargar producto** | Reload (asks «¿Descartar cambios?» if the form has pending edits) |

## Removing «Cambiar combinación»

| Aspect | Behavior |
| --- | --- |
| What goes away | The **Cambiar combinación** button of the web variant page, its dialog («Cambiar combinación de L / Azul», «Otro valor…», «Otro valor de Talla», «Los pedidos anteriores conservan «L / Azul».», «Guardar combinación»), its success, failure and in-doubt texts, and the operation itself in core, for every client. Mobile had a change-combination sheet until 2026-11-06 (commit ebb4e7e7); today docs/products.md says core keeps the operation for the web and for installed apps. That sentence goes away with the operation: there is no production data, so installed apps of that age need no support. To be resolved in implementation: removing the endpoint and contract in place, without versioning. |
| Combination of a saved variant | Fixed from creation. It changes only by renaming a value or an option, which renames it in every variant as today. |
| Getting another combination | Deactivate the variant (or delete it when it meets the deletion conditions) and create the right one: **Agregar** on an uncreated combination, or a new value. The new variant has its own QR; printed labels of the old one keep pointing to it. |
| Orders | Unchanged: every order keeps the combination text it copied, so nothing is lost. |
| Values left without variants | Dropped on save as today; the triggers are the editor save and deleting a variant. |
| Values created outside the option editor | None any more: a value is only created in the option editor. |

## When something fails

Each value's photo field has exactly the failures, texts and remedies of [Products · Photo failures](../products.md#photo-failures) (weight, dimensions, format, preparation, upload, retry of an unreadable file), shown inside «Fotos de Rojo», plus the row button's warning icon. The product save adds:

| Situation | What the seller sees | What she can do |
| --- | --- | --- |
| Save succeeds | The usual save outcome; value buttons show the saved first photos | Continue |
| Option editor **Listo** while a value photo uploads or failed | «Espera a que terminen de subir las fotos de Rojo.» / «Reintenta o quita las fotos de Rojo que no se subieron.» (web next to the value; mobile as «Opciones» form-level message), focus on Rojo's photo button, nothing applied | Wait, retry or remove, then **Listo** |
| Save rejected for more than 8 photos in a value (another client) | «Rojo puede tener hasta 8 fotos. Quita alguna y guarda de nuevo.» Web: next to the option, which opens in the option editor with focus on Rojo's photo button. Mobile: the product form-level message, with focus on it; the seller opens «Opciones», where Rojo's row shows the warning. Form intact | Remove photos, **Listo**, save |
| Save rejected because a value photo no longer exists, belongs to another business or is repeated | Message «No pudimos usar una foto de Rojo. Quítala o súbela de nuevo.» Web: next to the option, which opens in the option editor with focus on Rojo's photo button. Mobile: the product form-level message with focus on it; in «Opciones», Rojo's row shows the warning and «No pudimos usar una foto. Tócala para quitarla o subirla de nuevo.». Inside «Fotos de Rojo» the thumbnail says «No pudimos usar esta foto. Quítala o súbela de nuevo.». Without a usable value: «No pudimos usar una de las fotos. Quítala o súbela de nuevo.» at the form level. Form intact | Remove or re-upload, **Listo**, save |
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
| A saved variant is edited in a modal inside the web product form | Founder addendum 2026-12-08: simpler navigation, no separate variant page. |
| **Cambiar combinación** does not exist | Founder addendum 2026-12-08: it complicates more than it helps; deactivate and create covers it and orders keep their text. |
| With several options with photos, the first option in saved order decides | Deterministic and controlled by the seller with the order she already manages; «last option touched» would jump away from the color when choosing a size. |
| Only the product page changes for buyers; card, cart, checkout and store home keep the primary, which is only the first general photo | Founder decision of 2026-10-27 that the primary is the product's first photo and only the product page shows more; review gate 2026-12-10 (questions 1 and 2). |
| Value photo changes follow the option editor's apply and discard | One owner for pending changes; the option editor already works on a copy on web and mobile (founder decision 2026-11-18 on the web option **Listo**). |
| The web variant modal keeps the variant page content, stock read-only | Founder addendum asks to move the page into a modal, not to change it; stock is edited in the table. |
| **Guardar variante** in the modal saves at once | Today's variant page and the mobile inline editor do so; review gate 2026-12-10 (question 3). |

## Acceptance criteria

1. On web, in a new product, the seller adds «Color: Rojo, Azul», opens «Fotos de Rojo», adds 2 photos, closes it, presses the option's **Listo** once they uploaded and saves: the product opens and, reopening the option, Rojo's button shows its first photo and «2».
2. On mobile, in a saved product, the seller opens «Opciones», then «Fotos de Azul», takes 1 photo with the camera, goes back, taps the header **Listo** and then **Guardar**: the product is saved and the web shows the same photo on Azul.
3. Web, with a Rojo photo still uploading, the option's **Listo** applies nothing, says «Espera a que terminen de subir las fotos de Rojo.» next to Rojo and focuses Rojo's photo button; **Guardar cambios** stays disabled with «Pulsa «Listo» en la opción…»; once the upload ends, **Listo** applies and **Guardar cambios** saves.
4. Mobile, with a Rojo photo still uploading, the «Opciones» header **Listo** stays on «Opciones», shows «Espera a que terminen de subir las fotos de Rojo.» at the top and moves accessibility focus to Rojo's photo button; once the upload ends, **Listo** returns to the form and **Guardar** saves.
5. Mobile, the seller adds 2 photos to «Rojo» in «Opciones» (one still uploading) and taps **X**: «¿Descartar cambios?»; **Descartar** returns to the form, the upload is cancelled and Rojo has no photos; **Seguir editando** keeps both.
6. Web, in a new option not yet applied, the seller adds a photo to «Rojo» and presses **Eliminar**: «¿Descartar cambios?»; **Seguir editando** keeps the option with the photo; **Descartar** removes the option and the photo and cancels its upload.
7. Web, with an applied option «Color», the seller opens it, adds a photo to «Rojo» and follows a link out of the product page (or reloads the tab): «¿Descartar cambios?» (the browser's warning on reload); with **Descartar** the photo is gone and its upload cancelled.
8. Web, with a photo added to «Rojo» in the open «Color», the seller presses **Editar** on «Talla»: «¿Descartar cambios?»; **Seguir editando** keeps «Color» open with the photo.
9. Web, the seller marks the value «Azul» with its trash icon while «Color» is open: the value is marked «Se eliminará» in the form at once with its photos, and **Deshacer** restores both, without pressing **Listo**.
10. Mobile, with a Rojo photo uploading and another failed, the «Opciones» header **Listo** is enabled and pressing it shows «Reintenta o quita las fotos de Rojo que no se subieron.» at the top of «Opciones»; with a name error in another option the header **Listo** is disabled as today.
11. A saved product where the seller only marked one of Rojo's photos «Se eliminará» and applied it: leaving the product form asks «¿Descartar cambios?»; marking and then **Deshacer** on the same photo leaves without asking.
12. Web, a Rojo photo fails («Pesa más de 10 MB.»): Rojo's row shows the warning icon and «1 foto no se subió. Ábrela para ver por qué.» (mobile: «Tócala para ver por qué.»); the option's **Listo** says «Reintenta o quita las fotos de Rojo que no se subieron.».
13. In «Fotos de Rojo» with 8 photos, the add tile is gone and «8 de 8 fotos. Llegaste al máximo.» shows; the product's own «Fotos» field still allows its 8.
14. The seller marks the value «Azul» «Se eliminará» (no orders, no stock, 1 photo): its line reads «Azul se eliminará al guardar con 2 variantes y sus QR. También sus fotos.»; after saving Azul and its photos are gone from the form and the catalog; before saving, **Deshacer** restores Azul with its photo.
15. The seller renames «Rojo» to «Rojo vino» and saves: the photos stay on the value and the dialog title is «Fotos de Rojo vino».
16. The seller clears the name of «Rojo», which has 2 photos: the photo button and the photos stay, the dialog reads «Fotos de este valor» and **Listo** shows the name error as today.
17. A form that did not touch Azul's photos saves after another device added a photo to Azul: Azul keeps the other device's photo.
18. Buyer, product with general [G1, G2], Rojo [R1, R2], Azul [A1], Talla without photos: the page opens on G1 with thumbnails G1 G2 R1 R2 A1; choosing «Rojo» shows R1 large at once with thumbnails R1 R2 G1 G2 A1; choosing «M» moves nothing; choosing «Azul» shows A1 with A1 G1 G2 R1 R2; choosing «Negro» (no photos) shows G1 with G1 G2 R1 R2 A1. No reload.
19. Buyer swipes to G2 after choosing «Negro», then chooses «M»: the large photo stays on G2.
20. Product with options Color and Talla, both with photos for «Rojo» and «M»: «Rojo / M» features Rojo; after the seller moves Talla before Color, «Rojo / M» features M.
21. A value whose variants are all inactive is not shown and its photos are not in the gallery or the lightbox.
22. The catalog card, the cart line and the checkout thumbnail of a product whose «Rojo» has photos show the product's primary, whichever variant was chosen.
23. A product with one general photo and no value photos looks exactly as today; a product with no photos at all shows the neutral block with its initial.
24. Web, product «Blusa» with a pending name change: clicking «L / Azul» opens the modal without asking to discard; changing the price to S/ 42.00 and pressing **Guardar variante** saves it; closing the modal, the name change is still pending and **Guardar cambios** saves it.
25. Web, a bulk price of S/ 39.00 pending on «L / Azul»: the modal shows S/ 39.00 in **Precio de venta**; **Guardar variante** saves it and the price is no longer pending.
26. Web, «L / Azul» has a stock of 12 typed in the table and not saved; the seller saves a price of S/ 42.00 from the modal: the row shows S/ 42.00 and still the typed 12, leaving the page asks «¿Descartar cambios?», and only **Guardar cambios** saves the 12.
27. Web, while the option «Color» is open in its editor, the combinations of the variants table do not open the modal; after **Listo** they do.
28. Web, the seller types a SKU in the modal and presses Escape: «¿Descartar cambios?»; **Descartar** closes the modal and the SKU is not saved; the form's other edits remain.
29. Web, with the form's edits pending, the modal shows «Guarda o descarta los cambios del producto para eliminar esta variante.» instead of **Eliminar variante**.
30. Web, saving in the modal with no connection shows «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.» and keeps the typed values.
31. Opening `/products/<id>/variants/<variantId>` shows the product page.
32. No screen on web or mobile offers **Cambiar combinación**, and core no longer accepts changing a saved variant's combination.
33. Web, the seller deletes the only variant with «Azul» (no orders, stock 0) and Azul has photos: the confirmation says «“Azul” se quitará de Color porque no le quedan variantes. También sus fotos.»; after it, the form shows «Color» without «Azul», Azul's photos are gone and the uncreated combinations no longer list Azul.
34. Web, with «Azul» marked «Se eliminará», the rows «S / Azul» and «M / Azul» show their combination as plain text and do not open the modal; with «Azul» renamed to «Azul marino» and not saved, «M / Azul» opens with the title «M / Azul».
35. The web modal shows stock read-only with «El stock se cambia en la tabla de variantes del producto.».
36. The seller deactivates «L / Azul» and adds «L / Rojo» with **Agregar**: the old orders still read «L / Azul» and the new variant has a new QR.
37. Mobile, a save rejected because a Rojo photo no longer exists shows «No pudimos usar una foto de Rojo. Quítala o súbela de nuevo.» at the top of the form with the form intact; in «Opciones», Rojo's row shows the warning and «No pudimos usar una foto. Tócala para quitarla o subirla de nuevo.»; on web the option opens with focus on Rojo's photo button.
38. A product with no general photos and photos only on «Rojo» [R1, R2] and «Azul» [A1]: the catalog card and the cart show the placeholder with the initial; the product page opens on R1 with thumbnails R1 R2 A1; choosing «Azul» shows A1.
39. A value photo whose address cannot be resolved is left out of the gallery and reported; if it was Azul's only photo, choosing «Azul» returns the large photo to the first photo of the order without a featured value, as for a value without photos.
40. A save listing the same image in the general photos and in «Rojo» is rejected like a repeated photo.
41. A buyer photo of the red blouse identifies the product in message-to-order even when the red photo exists only as a value photo.

## Questions decided by the review gate

The founder confirms these answers in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. What does a product with value photos but no general photos show where the primary is shown? | Keep the placeholder; the primary is only the first general photo. The product page opens on the first value photo of the gallery order. | Coordinator, on reviewer disagreement (UX/UI reviewer chose the fallback, product reviewer the placeholder); review gate 2026-12-10, approved in round 3 | Founder decision of 2026-10-27 fixes the primary as the product's first photo; the task bounds the change to the product page, and a gate does not add cross-surface scope. The remedy is one upload in «Fotos». | The first value photo as primary on card, store home, cart, checkout, preview and mobile list. |
| 2. Do cart and checkout lines show the variant's value photo? | No: the product's primary. | Both reviewers; review gate 2026-12-10 | Task bounded to the product page; the line already names its combination. | The line's featured value photo in cart and checkout. |
| 3. Does **Guardar variante** in the web modal save at once? | Yes, only the variant's changed fields. | Product reviewer, with the UX/UI reviewer agreeing in rounds 2 and 3; review gate 2026-12-10 | Today's variant page and the mobile inline editor do so; no mix of immediate and pending actions in one modal. | **Listo** applying to the form, saved with **Guardar cambios**. |

## Decided unless objected

Accepted as is by the review gate in round 3; listed so the founder can confirm them in the pull request.

- Value photo changes belong to the option edit: they live in the option's working copy and its **Listo** applies them (only with every value photo uploaded). No control is added: every other exit that would drop them (web **Eliminar** on the option, **Editar** on another option, leaving or reloading the page; mobile **X** or back on «Opciones») asks the existing «¿Descartar cambios?» first, and **Descartar** cancels uploads.
- On mobile, value photo states keep the «Opciones» header **Listo** enabled (option errors still disable it) and «Opciones» gains a message line at its top.
- With both uploading and failed photos, the failed message wins («Reintenta o quita…»), because waiting does not solve it.
- Clearing a value's name keeps its photos; the dialog is titled «Fotos de este valor» until it has a name.
- While a web option editor is open, the variants table's combinations do not open the modal.
- **Editar** on another web option prompts only for value photo changes; typed names are dropped silently as today.
- A refused **Eliminar** on a saved web option asks nothing and keeps the editor open, value photo changes included.
- After deleting a variant from the modal, the form shows the product as core left it (value and photos gone when it was the value's last variant).
- «Fotos de Rojo» has no **Listo**: web **Cerrar** and mobile back return to the option editor without applying or discarding.
- The value photo button is 44 px on mobile and on phone-width web, 32 px on web from `sm` up; a failed or rejected value photo also shows a text line under the value («Ábrela/Ábrelas» on web, «Tócala/Tócalas» on mobile).
- The value hint is «Hasta 8 fotos de Rojo. La primera es la principal de Rojo.».
- Removal lines of values and options add «También sus fotos.» (or «salvo las fotos de sus valores» / «También se quitan las fotos de sus valores.») only when photos are affected.
- The jump of the large photo has no screen-reader announcement; while the new photo loads, the gallery's existing loading state shows.
- Core rejects the same image twice anywhere in one product (general and value lists together).
- Rows marked «Se quitará» or «Se eliminará» do not open the web variant modal; its title is the saved combination even with a rename pending.
- Opening the modal never asks to discard the form; closing it with typed values asks only about the modal's values.
- **Eliminar variante** in the modal needs no pending product edits, as on mobile.
- The old variant address leads to the product page without opening the modal; the modal is not a history entry.
- With **Cambiar combinación** gone, a value is only created in the option editor, and a different combination is obtained by deactivating (or deleting) and adding the right one.
- With several options with photos, the page follows the first option in saved order whose selected value has photos; selecting a value of an option behind it does not move the photo.
- Selecting a value without photos when nothing else is featured returns the large photo to the first photo of the order without a featured value; a selection that does not change the featured value leaves the large photo where the buyer swiped.
- Value photos are uploaded in «Fotos de Rojo»; there is no choosing from the product's already uploaded photos, so the same picture uploaded in both places is two photos and appears twice in the gallery.
- Each value has 8 places of its own; the upload queue (2 at a time) is shared by the whole form.
- Value photos of values not shown in the catalog (all variants inactive) are left out of the gallery.
- Value photo thumbnails carry the value in their accessible name («Ver foto 1 de 12, Rojo»), with no visible label per value.
- Value photos are indexed for visual search and identify the product, not the variant.
- The collapsed option summary does not change.
