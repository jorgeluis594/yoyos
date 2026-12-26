# Stock per warehouse with a selector: product definition

**Status:** definition ready to implement. Complements [products.md](../products.md) («Stock per warehouse») and [branches.md](../branches.md), which describe today's select and list. Todoist `id:6jG7f4cf44qJW363`.

## Problem and situation

A business with several warehouses sees, on each variant, a «Stock por almacén» list with one line per warehouse, plus a loose «Almacén» select above the card. With three warehouses the list is long; with fifteen it pushes the prices off the screen, once per variant. The select also starts in the main warehouse, so the first figure read on the product is not the product's stock but one warehouse's.

## Goal

Whoever manages products reads the total stock at a glance and reaches any warehouse's count from one control whose size does not depend on how many warehouses there are.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Who manages products | Read the total, then correct one warehouse's count | Product page, web and app; variants screen in the app |
| Who sells or keeps a warehouse, without permission to edit products | Know where the units are | Read-only product, web and app |
| Who counts stock | Choose the warehouse and add variants without scrolling | «Nuevo ajuste», web and app |

## First-version scope

- One selector of warehouses with search on the product screens, with and without variants. The loose select and the «Stock por almacén» list disappear.
- «Nuevo ajuste»: the warehouse beside «Agregar variante» on the web, above it at full width in the app.
- «Sucursales»: «Nuevo almacén» is a secondary button.
- Spanish and Portuguese.

## Out of this version

Movements, the product list, how stock is deducted or reserved, permissions, turning branches on, and the limit of 20 warehouses do not change. Editing the counts of several warehouses in one save is not offered: a save names one warehouse.

## Flow

1. The product opens in «Todos los almacenes»: every variant and the total show the sum of the person's warehouses. Stock is read-only.
2. Opening the selector shows «Todos los almacenes» and each warehouse with the product's units, a search and a scroll.
3. Choosing «Miraflores» changes list, total and stock field to Miraflores, and the field can be edited.
4. **Guardar** replaces the count in Miraflores only. The screen stays in Miraflores.

## Screens

**Product on the web:** the selector is inside «Precio y stock», above the list of variants; without variants, above the stock field.

**Product in the app:** with variants the selector is at the top of «Variantes»; without variants, in «Inventario», above the stock. The product screen of a product with variants has no selector: its stock figures name the warehouse chosen in «Variantes» when there is one.

| State | Stock field | Under it | Total |
| --- | --- | --- | --- |
| «Todos los almacenes» | «Stock total», 80, read-only | «Elige un almacén para cambiarlo» | «Stock total» 120 |
| «Miraflores» | «Stock en Miraflores», 5, editable | «80 en todos los almacenes» | «Stock en Miraflores» 7 |

**Open selector:** a search «Buscar almacén», which ignores accents and capitals, over a list with a fixed maximum height that scrolls. The figures are the saved ones and add up the same variants as the total. No match: «Ningún almacén con ese nombre».

**Nuevo ajuste:** web, warehouse and «Agregar variante» in the same row, stacked on narrow screens; app, both at full width, warehouse first.

## Rules

| Aspect | Behavior |
| --- | --- |
| Start | «Todos los almacenes» every time a product is opened. After saving, the chosen warehouse stays. |
| Save from «Todos los almacenes» | Prices, names, photos and the rest are saved; no stock and no warehouse are sent. |
| Save with a warehouse chosen | The typed counts replace those of that warehouse; the others do not change. |
| Switching with unsaved counts | Asks first: «¿Descartar el stock sin guardar?». «El stock que escribiste para Miraflores no se guardó y se va a descartar. Lo demás que cambiaste se conserva.» **Seguir editando** / **Descartar y cambiar**. |
| Switching with other unsaved changes | They stay, without asking: they do not belong to a warehouse. |
| Several variants selected | In «Todos los almacenes» stock is read-only with the same help. With a warehouse chosen, the value applies to that warehouse. |
| «Nueva» variant on a saved product | Its initial stock enters the chosen warehouse. In «Todos los almacenes» it is 0 and read-only. An initial stock typed for a warehouse counts as an unsaved count when switching. |
| New product | The selector has no «Todos los almacenes» and no figures, and starts in the main branch's warehouse, or in the first of the person's when that one is not theirs. The initial stock enters the warehouse chosen when saving; the field names it. Switching keeps the number. |
| Deactivating or deleting a variant | Its answer adds up every warehouse, so it never replaces the count shown for the chosen one. |
| One warehouse, or branches off | No selector and no warehouse texts: the screens before branches. The warehouses counted are the person's: who is assigned to a single one of several edits that one, and the save names it. |

## When something fails

| Situation | What the person sees | What they can do |
| --- | --- | --- |
| Per-warehouse figures loading | The total is already on screen; the selector lists the warehouses with a placeholder where each figure goes, and none can be chosen yet | Wait; edit the rest |
| Per-warehouse figures not read | «No pudimos cargar el stock por almacén.» No figure is shown as 0 and no warehouse can be chosen | **Reintentar**; edit and save the rest |
| Save rejected or uncertain | The messages of today; the typed counts and the chosen warehouse stay | As today |
| Access to the chosen warehouse was lost | «Ya no tienes acceso a este almacén.» The typed count stays on screen: it is not sent to another warehouse | Choose another, which first asks to discard that count |

## Who sees and does what

| Actor | Sees | Can do |
| --- | --- | --- |
| Manages products | Their warehouses and the sum of those | Edit the count of a chosen one |
| Assigned to some warehouses | Only those, in the list and in every sum, including «Todos los almacenes» | The same, on those |
| Without permission to edit products | The same selector, with the stock as text | Choose a warehouse to read it; «Elige un almacén para cambiarlo» is not shown |

## Closed decisions

| Decision | Why |
| --- | --- |
| Opens in «Todos los almacenes» and not in the main warehouse | The first figure read must be the product's stock |
| The sum is read-only | A sum cannot be split back into warehouses |
| Figures in the selector are the saved ones | They answer where the units are, not what is being typed |

## Acceptance criteria

1. A product with 80 M and 40 L in three warehouses opens with 80, 40 and total 120, read-only, and «Elige un almacén para cambiarlo».
2. Choosing Miraflores (5 and 2) shows 5, 2 and total 7; the field is «Stock en Miraflores» with «80 en todos los almacenes» under it.
3. Typing 9 in Miraflores and choosing Principal asks first. **Seguir editando** stays in Miraflores with the 9; **Descartar y cambiar** shows Principal's 30, and saving leaves Miraflores at 5 and Principal at 30.
4. Changing a price in Miraflores and choosing Principal keeps the new price without asking.
5. Changing a price in «Todos los almacenes» and saving changes no count in any warehouse.
6. A person with Miraflores and Principal sees only those two and their sum.
7. With one warehouse, or branches off, there is no selector and stock is edited as before branches.
8. With 3 or 20 warehouses the closed screen is the same; the open list scrolls and searches.
9. A failed read of the figures shows the message with **Reintentar**, never a 0, and prices can still be saved.
10. Deactivating a variant with Miraflores chosen leaves its 5 on screen.

## Questions decided by the review gate

The coordinator decided them on 2026-12-25 with option 1 in all nine, for Jorge to confirm in the pull request.

1. Switching warehouse with unsaved counts: (1) ask, then discard only the counts, recommended; (2) block the selector until saving or discarding, as today; (3) keep counts per warehouse and save them all, which needs a server change.
2. Switching with other unsaved changes: (1) keep them without asking, recommended; (2) ask to discard everything.
3. Save from «Todos los almacenes»: (1) saves the rest and sends no stock nor warehouse, recommended; (2) demands a warehouse first.
4. Several variants selected in «Todos los almacenes»: (1) stock visible, read-only, with the help, recommended (in the app, «Editar stock» is disabled with the help); (2) hidden.
5. New product: (1) starts in the main branch's warehouse, no «Todos los almacenes», and switching keeps the typed number, recommended because nothing is saved yet and the field names where it goes; (2) switching asks and clears it, as on a saved product.
6. «Nueva» variant in «Todos los almacenes»: (1) 0 and read-only until a warehouse is chosen, recommended; (2) its initial stock enters the main warehouse.
7. Person without permission to edit: (1) the same selector with the stock as text, recommended; (2) only the sum, losing where the units are.
8. Loading and failure of the per-warehouse figures: (1) the total stays, no warehouse can be chosen, message with **Reintentar** inside the selector and also under it when closed, recommended; (2) block the whole card.
9. Search without results: (1) «Ningún almacén con ese nombre», recommended; (2) also a button to clear the search.
