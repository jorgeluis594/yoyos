# Photos per option value through AI assistants: product and technical design

**Status:** design closed, not implemented. It waits for fotos-por-variante to reach `main` (branch `jorgeluis594/fotos-por-variante-picker-en-el-formular`, draft `docs/drafts/fotos-por-variante.md` and `docs/drafts/fotos-por-variante-technical.md` on that branch, task 6j8fM8rmFMmWM6PV). Todoist task 6j8fQR9m3wWmqhQ3. This is slice 2 of the product configuration through assistants; slice 1 shipped and is described in [AI assistants · Product write tools](../assistants.md#product-write-tools), [Products · Writes by AI assistants](../products.md#writes-by-ai-assistants) and [Images · Link imports](../images.md#link-imports). Everything already shipped is defined there and is not repeated here. When this merges, its rules are rewritten into those documents and this draft is deleted.

## Problem and goal

With slice 1 the owner of Tienda Rosa creates «Blusa lino» from the supplier's list and photo links, and all photos are general. She still opens each color in Yoyos to say which photo is «Rojo». The goal is that she says «pon cada foto en su color» to her assistant and each existing photo of the product lands on its color, with the same save rules as fotos-por-variante.

Until this ships, the shipped tools treat every photo as general ([AI assistants · Product write rules](../assistants.md#product-write-rules)). Once fotos-por-variante is in `main` and before this ships, value photos made from the form exist and the shipped tools do not see them: **Ver producto** lists only general photos, `fotos` refuses a value photo identifier as «Esa foto no es de …», and a link whose photo was moved to a value from the form is not resolved, so `agregar_fotos` or `fotos` with that link downloads it again as a new image and the same picture appears twice in the product, against «repeating an edit never duplicates photos». No value photo is ever lost: the shipped patch omits value photo lists, which means untouched. Value photos are never listed without `fotos` being able to move them back, because the two parts ship together.

## Scope

- **Ver producto** lists the photos of each option value next to the general ones, so the assistant can look at them and refer to each by identifier.
- `fotos` can take a value photo back to the general photos.
- **Editar producto** gains `fotos_de_valores`: assign the product's photos to option values.
- The audit records value photo changes.

## Out of this version

- A new photo directly into a value: a new photo first enters by link as a general photo and is then assigned, so a link inside a value list is refused. Trigger: owners asking for it.
- More than 8 photos per value, or more than one product's photos in a value: as fotos-por-variante.

## Flow

**Put each photo on its color**

1. «Pon cada foto en su color.»
2. The assistant reads **Ver producto**: options Color (Rojo, Azul) and Talla, and 3 general photos, each with its place, identifier and address. It looks at each photo.
3. It proposes «La 2.ª foto general → Rojo; la 3.ª → Azul; la 1.ª queda general (principal)», showing the photos, and asks for her yes.
4. It calls **Editar producto** with `fotos_de_valores`. The answer names the photos of each value and the general photos left, by place. In the catalog, choosing «Rojo» jumps the large photo to that photo, as fotos-por-variante defines.

## Tools

- **Ver producto** lists the photos of each value after the general ones. Places: «1.ª foto de Rojo (principal de Rojo)», «2.ª foto de Rojo»… (with the option when two options share the value's name: «1.ª foto de Talla: M»), in the gallery order of fotos-por-variante without a selected value (general photos in order, then each value's photos, options and values in saved order). Photos of values whose variants are all inactive are listed too, marked «valor sin variantes activas». Each entry keeps the shipped shape `{ id, lugar, direccion }` with `nota?` for that mark.
- **Editar producto** adds `fotos_de_valores`: one or more values, each `valor` («Rojo», or «Color: Rojo» when two options share the name) with its complete new ordered list of photo identifiers of this product, 0 to 8 (1 to 60 entries, no duplicated value). The tool description says it and that a value list takes only identifiers, never links.

## Rules

| Aspect | Behavior |
| --- | --- |
| Value photos before and after this slice | A photo belongs to the general photos or to one value, and an image appears once in the product (fotos-por-variante). As soon as value photos exist, **Ver producto** lists them, and the identifier of a value photo in `fotos` moves it from its value to the general photos at that position; the value's other photos close up and its next one becomes the value's principal, which the answer says. `fotos_de_valores` moves in the other direction: each identifier listed for a value leaves the general photos or the other value where it was and takes its place in this value, in the order sent; a photo a value had and its new list leaves out goes back to the end of the general photos, unless `fotos` was sent in the same call, in which case the general list is exactly `fotos` and a photo in no list is removed. Value lists take only identifiers. Example: general [A, B, C]; `fotos_de_valores` Rojo [B], Azul [C] → general [A], Rojo [B], Azul [C]; then Rojo [] → general [A, B]. |
| Value checks | The value must exist in the product with that name (ignoring case, accents and surrounding spaces); an unknown value answers the product's options and values. A name shared by two options without `Opción: valor` answers «Blusa lino tiene "M" en Talla y en Color. Indica cuál, por ejemplo "Talla: M".». A product without options answers «Blusa lino no tiene opciones: todas sus fotos son generales.». A value whose variants are all inactive accepts photos, as in the form. A value list of more than 8 photos, a link inside it, or a photo of another product is refused with its remedy. |
| Principal | Assigning the principal (the first general photo) to a value names the new principal; assigning every general photo warns that the card will show the initial, as the shipped principal rule says. |
| Answer | Names each photo that moved with its place before and after («antes 2.ª foto general, ahora 1.ª foto de Rojo»), the photos of each value and the general photos left. |
| Audit | One `value_photos` change per changed value, `before` and `after` as «<option>: <value> → id, id». |
| Forms | The forms keep **Hacer principal** as their only way to reorder; an assistant may move photos between the general photos and values. The difference is accepted on purpose. |

Fotos-por-variante sections of [Products · Photo rules](../products.md#photo-rules) that this slice makes true for the forms only, once fotos-por-variante is merged and its own text lists them: «Order and first photo» and «Repeated image» («every photo of a value is uploaded in that value»).

## Technical design

**Read.** `readPhotoSources` (the one raw `ProductPhoto JOIN Image` statement of [AI assistants · Product writes](../assistants.md#product-writes)) is extended to return value photos with their option and value, so **Ver producto** stays at 12 statements. The product snapshot already loads value photos after fotos-por-variante (`ProductOptionValue.photoIds`). `photo-places.ts` emits `value` placements (`{ kind: "value"; option; value; position; ambiguousValue; valueActive }`), marks `ambiguousValue` when two options share the value name and `valueActive: false` when no active variant uses the value; `orderPhotos` follows the gallery order. `readProductForWrite` returns value placements too, so links and identifiers of value photos resolve as existing photos.

**Listing cap.** **Ver producto** lists at most 40 photos in total: every general photo first, then value photos in gallery order; past 40 it adds `fotos_sin_listar` (a number) and the sentence «Hay N fotos más de valores que no se listan.», and the unlisted ones are still found by link in edits. For a product with more than 40 photos this departs from «every photo». Two budgeted samples stay under 24 KB: today's 60-variant product with 8 general photos and no description, and a 30-variant product with a 1,000-character description, 8 general photos and 32 value photos at maximum label length (4 values × 8 photos, one principal per value, the «valor sin variantes activas» note on one value); if that sample goes over, it loses variants, never label length. A real product larger than both is sent complete above 24 KB, as today's 100-variant product is; its worst case (100 variants and 40 photos) is about 50 KB.

**Write.** `planProductPatch` gains value lists: for each named value, its new list; an identifier taken from the general list or another value leaves it there (the source value's list is recomputed without it); a photo a value had and its new list omits is appended to the general list unless `fotos` was sent, in which case the general list is exactly `fotos` and a photo in no list is removed. `fotos` naming a value photo identifier moves it to the general list and removes it from its value. Value resolution reuses the variant combination matcher's value matcher. The patch sends `photoIds` only for values whose list changed (others untouched), so no value photo is lost. `checkProductImages` across lists and the limit of 8 per value are enforced by the product save as for the form; the form's rule «an image appears once in the product» is the same one.

**Input.** `fotos_de_valores: { valor: string; fotos: uuid[] (0–8) }[]` (1–60 entries, no duplicated value) in `edit-product-tool.ts` and its texts; `photo-entries.ts` resolves value photo identifiers as existing; `write-diff-product.ts` records `value_photos`.

**Files:** `features/products/infrastructure/photo-sources.ts`, the snapshot read in `features/products/infrastructure/repository.ts`, `readProductForWrite`, `features/assistants/domain/photo-places.ts`, `domain/product-projection.ts`, `presentation/tools/products-tools.ts` and `products-texts.ts` (T13); `features/products/domain/product-patch.ts`, `application/edit-product-for-assistant.ts`, `features/assistants/presentation/tools/edit-product-tool.ts`, `edit-product-texts.ts`, `domain/photo-entries.ts`, `domain/write-diff-product.ts` (T14).

## Plan

### T13. Value photos in Ver producto (read)

**Scope:** value placements in `readPhotoSources` (the one statement), the snapshot read and `readProductForWrite`; `photo-places.ts` value labels; the «valor sin variantes activas» note; the 40-photo cap with `fotos_sin_listar` and its sentence; the 30-variant value-photo sample.
**Out of scope:** any write.
**Acceptance criteria:** acceptance criterion 4 below with a photo on «Rojo» made from the form; the statement count unchanged (12 by id and by SKU); a product with 8 general and 40 value photos lists 40 and says «Hay 8 fotos más de valores que no se listan.».
**Depends on:** fotos-por-variante merged to `main`. Ships with T14 in the same pull request, so value photos are never listed without `fotos` being able to move them back.

### T14. `fotos_de_valores` and value photo moves (write)

**Scope:** `planProductPatch` value lists, `fotos` moving value photos back, the input `fotos_de_valores`, value checks and texts, `value_photos` audit.
**Out of scope:** the form.
**Acceptance criteria:** acceptance criteria 13, 19 and 20 below.
**Depends on:** T13.

## Tests

Unit (core):

- T13: `test("Ver producto lists value photos after the general ones in gallery order")`; `test("marks photos of a value without active variants")`; `test("lists at most 40 photos and counts the value photos left out")`; `test("Ver producto output with 30 variants, a 1,000-character description and 40 photos stays within 24 KB")`; `test("labels a value photo with its option when two options share the value name")`.
- T14: `test("assigns general photos to values and leaves the rest general")`; `test("returns a photo left out of its value list to the end of the general photos")`; `test("removes a photo left out of every list when fotos is sent in the same call")`; `test("moves a value photo to the general photos with fotos and names the value's new principal")`; `test("refuses a link inside a value list")`; `test("refuses a ninth photo for a value")`; `test("refuses an ambiguous value without Opción: valor")`; `test("refuses value photos on a product without options")`.

Integration (real database, require fotos-por-variante): T13 `test("Ver producto lists a value photo made from the form")`; T14 `test("fotos_de_valores moves photos between general and value lists in one save")`.

## Acceptance criteria

4. **Ver producto** on a product with 3 general photos and, once value photos exist, a photo on «Rojo» made from the form, lists «1.ª foto general (principal)», «2.ª», «3.ª» and «1.ª foto de Rojo (principal de Rojo)», each with identifier and address. A product with more than 40 photos lists 40 and says how many value photos it left out.
13. With fotos-por-variante merged, `fotos` that includes the identifier of Rojo's first photo moves it to the general photos at that place; the answer says Rojo's next photo is now its principal.
19. With general [A, B, C] and Color (Rojo, Azul), `fotos_de_valores` Rojo [B], Azul [C] leaves general [A], Rojo [B], Azul [C]; the answer names B as «antes 2.ª foto general, ahora 1.ª foto de Rojo»; in the catalog, choosing «Rojo» shows B large; then Rojo [] returns B as the last general photo.
20. Assigning A (the principal) to Azul names the new principal; assigning every general photo warns that the card will show the initial; a value list of 9 photos, a link inside a value list, or «M» present in Talla and Color without `Opción: valor` is refused with its remedy.

## Decided

- Value photos are listed and movable only when fotos-por-variante is in `main`; T13 and T14 ship together in whichever pull request merges second (the first one after fotos-por-variante reaches `main`).
- **Ver producto** lists at most 40 photos (every general photo first, then value photos in gallery order) and counts the rest; write answers and **Ver producto** past their budgeted samples are sent complete, never truncated.
- Assigning photos moves them between the general photos and values, by identifier; a photo belongs to the product or to one value, and an image appears once per product (fotos-por-variante).
- The forms keep **Hacer principal** as their only reorder; the assistant may set any order and move photos between the general photos and values.
