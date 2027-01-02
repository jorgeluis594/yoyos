# «Descuentos» on the web and the savings line of the checkout: product definition

**Status:** definition ready to implement. The review gate approved it in round 1; the founder confirms [its decisions](#questions-decided-by-the-review-gate) in the final pull request. 2027-01-01. Todoist task 6jHpg6qVxcgF2MJ3. Changes the sections «Descuentos» (web) of [discounts.md](../discounts.md) and Amounts of [checkout.md](../checkout.md) when merged. The approved mocks are the six `real-*.png` files named in the task (`lista`, `movil`, `vacia`, `promocion`, `entrega`, `equipo`); they fix the layout and this document fixes the behavior. Where they differ, this document wins: on a phone the state badge is right-aligned. Technical design: `descuentos-lista-con-filtros-duplicar-y-technical.md`, still to be written.

The work has two separate parts that share one final pull request:

1. **«Descuentos»:** list, duplicate, empty state, forms and the sellers' cap.
2. **Savings in the checkout:** the «Ahorras S/ 70.00» line.

## Problem and situation

On 1 January the administrator wants to repeat the Christmas campaign for a New Year live. «Descuentos» is a plain list with no search, so they page through old promotions to find «Campaña navideña». They cannot repeat it: they open it, note its 24 products and choose them again in an empty form. They also cannot tell whether the campaign was used in 5 orders or in 128. The sellers' cap, which is a rule about people, sits under the promotions.

On the other side, a buyer with a promotion, an order discount and a free delivery sees three separate reductions in the checkout and never the whole amount they stopped paying.

## Goal

The administrator finds a discount by name or state, sees how many orders used it, repeats it without choosing its products again, and creates a new one while reading what it will do. The buyer sees in one line how much they save.

Hypothesis: promotions are repeated by duplicating instead of being built again. It would show in how many new discounts share products and value with an earlier one.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator preparing a campaign, on a computer or a phone's browser | Find, repeat, create or switch off a discount | «Descuentos», web |
| Administrator deciding what the sellers may give | See and change the cap next to the people it applies to | «Equipo», web |
| Buyer who opened the order link | Know how much they save before confirming and after | Checkout |

## First-version scope

- Discount list with search, four quick filters, orders that used each discount and an action menu.
- Duplicate, for promotions and free delivery.
- Empty state with two cards.
- Promotion and free delivery forms in cards, with a summary.
- Sellers' cap moved to «Equipo».
- Savings line in the checkout, in every store theme and in the private design.
- Every text in Spanish and Portuguese, in light and dark where the surface has both.

The table, search, quick filters, action menu, cards and fields are the ones Ventas, Productos, Clientes and Equipo already use. A piece that only Ventas has, such as its quick filter, is shared and not copied. Ventas looks and behaves as before.

## Out of this version

- Discount codes, 2x1, an automatic discount on the whole order, customer segments, export, actions on several discounts at once, product photos in the lists and changes in the mobile app. Each needs the founder's request.
- Opening the orders behind the count, and amounts sold per promotion. Trigger: the administrator asks which orders they were.
- Any change to how discounts are calculated or to what an order stores.

## Flow

**Repeat a campaign**

1. The administrator opens «Descuentos» and presses **Terminados** or searches «navideña».
2. In the row's menu they choose **Duplicar**. «Nueva promoción» opens with the name, the 15 % and the 24 products. «Desde» is today and «Hasta» is empty.
3. They change the name to «Live de Año Nuevo» and choose the last day. The summary follows.
4. **Crear promoción** saves it and returns to the list with «Promoción creada.». «Campaña navideña» did not change.

**Alternatives**

- They leave the duplicate without creating it: nothing was saved.
- A product of the original is no longer available: it is marked, and the promotion is not created until they remove it.
- They have no discounts yet: two cards take the place of the list, and each opens its form.

## Screens

### Discount list

**Header:** «Descuentos» with the number of discounts the list holds with the current search and filter, as Ventas does, and **Nuevo descuento**, whose menu offers «Promoción de producto» and «Entrega gratis».

**Columns**

| Column | Content |
| --- | --- |
| «Descuento» | The name, a link that opens the discount. Under it the value: «20 % de descuento», «S/ 10.00 menos por unidad» or «Gratis desde S/ 150.00». The notice «No se aplica a 1 producto» stays under the value |
| «Aplica a» | «3 productos», «1 producto», «3 zonas», «1 zona» or «Todas las zonas» |
| «Fechas» | «1 ene – 5 ene», or «Desde 15 dic · Sin fecha de fin», in today's format without the year |
| «Estado» | «Activo», «Programado», «Apagado» or «Terminado», the same word for both kinds |
| «Pedidos» | How many orders used it ([rule](#orders-that-used-it)); «0» when none |
| Actions | The «…» menu, with an accessible name such as «Acciones de Campaña navideña» |

The order stays: active, scheduled, switched off, ended, and the newest first within each. 20 per page. On a phone each row becomes a block as in `real-movil`, with every value right-aligned, the state badge included.

Under the table or the cards: «Los descuentos no se aplican en la venta en tienda.»

**Menu by state**

| State | Options |
| --- | --- |
| Active, scheduled | **Editar**, **Duplicar**, **Apagar** |
| Switched off | **Editar**, **Duplicar**, **Encender** |
| Ended | **Ver**, **Duplicar** |

**Apagar** asks first and **Encender** does not, both with today's texts. While a switch is being saved, no other one starts.

**Search and quick filters**

- The field says «Buscar por nombre», and «Buscar» on narrow screens. It applies with Enter or the magnifier, as in Ventas. It finds the text anywhere in the name, ignoring case and accents: «ano nuevo» finds «Live de Año Nuevo».
- **Activos**, **Programados**, **Apagados** and **Terminados**: one at a time. Pressing another replaces it, and pressing the chosen one removes it and shows all.
- Each counter is what the list would show with that filter and the current search. With «live» typed and one active and two ended matches, they read 1, 0, 0 and 2, whichever filter is on.
- Search and filter narrow each other. Both, and the page, stay in the address: changing page, reloading and going back keep them. Changing either returns to page 1.
- Opening a discount and returning with **Cancelar**, the «Descuentos» breadcrumb or **Guardar cambios** returns to the same search, filter and page. After creating one, duplicates included, the list opens without search or filter, so the new discount is not hidden by them.

**States**

| State | What is shown |
| --- | --- |
| Loading | The table skeleton |
| No match | «No hay descuentos con estos filtros.» and **Ver todos los descuentos**, which clears search and filter |
| No discounts in the business | The [empty state](#empty-state) |
| Could not load | «No se pudieron cargar los descuentos.» and **Reintentar**. A failed count is also this case: a made-up «0» is never shown |

### Empty state

Shown only when the business has no discount at all. It has no counter, search, filters or **Nuevo descuento**. Under the title: «Elige qué quieres ofrecer a tus clientes.»

| Card | Sentence | Example | Button |
| --- | --- | --- | --- |
| «Promoción de producto» | «Rebaja los productos que elijas entre dos fechas. Ideal para un live o una campaña.» | «Polo básico», ~~S/ 50.00~~ S/ 40.00 | **Crear promoción** |
| «Entrega gratis» | «Regala la entrega cuando la compra llega al monto que definas.» | «Compra desde S/ 150.00», «Entrega gratis» | **Crear entrega gratis** |

Example amounts use the business's currency. The in-store note stays under the cards.

### Promotion form

Titles «Nueva promoción» and «Editar promoción». The breadcrumb reads «Kira Store › Descuentos › Nueva promoción», and its «Descuentos» replaces the «Volver a Descuentos» link.

| Card | Content |
| --- | --- |
| «Rebaja» | «Nombre» with «Solo lo ve tu equipo.»; «Tipo de rebaja», two buttons **Porcentaje** and **Monto por unidad**; the value field with its current label |
| «Productos» | **Elegir productos** and the chosen products with previous and reduced price, their marks and **Quitar** |
| «Fechas» | «Desde» and «Hasta», with «Incluye ambos días completos.» |
| «Resumen» | See [Summary](#summary) |

### Free delivery form

Titles «Nueva entrega gratis» and «Editar entrega gratis», with the same breadcrumb.

| Card | Content |
| --- | --- |
| «Condición» | «Nombre» with its hint; «Compra mínima (PEN)» with «Se cuenta el total de productos, ya con descuentos.» |
| «Zonas» | «Todas las zonas» or «Solo algunas zonas», with the zones to check |
| «Fechas» | «Desde» and «Hasta (opcional)», with «Sin fecha de fin, vale hasta que la apagues.» |
| «Resumen» | See [Summary](#summary) |

A business without zones keeps today's notice and **Ir a Entregas** instead of the form.

### Both forms

- **Cancelar** and **Crear promoción** / **Crear entrega gratis** (**Guardar cambios** when editing) go at the end.
- The summary stays beside the cards. On narrow screens it goes after them and before the buttons.
- Current validations and notices stay: field errors, prices the reduction reaches, the note when editing an active discount, unsaved changes, a change by someone else and an answer that never arrived.
- An ended discount opens read-only, with its summary and «Este descuento terminó y ya no se puede cambiar.» in place of the buttons. It has no **Cancelar**; the person leaves through the «Descuentos» breadcrumb.

### Summary

It changes while the person types. Each line appears only when its data is complete and valid; an incomplete one is absent, with no dash or placeholder.

| Line | Promotion | Free delivery |
| --- | --- | --- |
| Name | «Live de Año Nuevo» | «Entrega gratis en Lima» |
| Value | «20 % de descuento» or «S/ 10.00 menos por unidad» | «Compras desde S/ 150.00» |
| Reach | «3 productos» | «3 zonas» or «Todas las zonas» |
| Dates | «Del 1 al 5 de enero» | «Desde el 15 de diciembre, sin fecha de fin», or as a promotion when it has an end |
| Always | «No se aplica en la venta en tienda» | The same |
| Note, always | «Si un producto tiene varios descuentos, se aplica el mayor.» | «No cubre los envíos que se pagan en destino. El cargo adicional se sigue cobrando.» |

Other dates: «Del 15 de febrero al 1 de marzo», «Solo el 5 de enero», and with different years «Del 20 de diciembre de 2026 al 5 de enero de 2027». A promotion without «Hasta» shows no dates line.

The summary describes what was typed and does not validate it. An amount that reaches a product's price is explained at its field, as today.

### Sellers' cap in «Equipo»

A card after the people and the pending invitations.

- Title «Descuentos que pueden dar los vendedores».
- With a cap: «Hasta 10 % por pedido. Los administradores no tienen tope.» Without one: «Los vendedores no pueden dar descuentos.»
- **Cambiar** opens a dialog, as the other changes of «Equipo» do, with the card's title, the field «Máximo por pedido (%)» holding the current value, «Déjalo vacío para que los vendedores no puedan dar descuentos.», **Cancelar** and **Guardar**.
- Saving closes the dialog, updates the card and shows «Máximo guardado.» as a toast.
- It loads and fails apart from the people. While it loads it shows the web's usual loading skeleton, and it never reads «Los vendedores no pueden dar descuentos.» before the saved value is known. If it fails: «No se pudo cargar el máximo.» with **Reintentar**.

The card leaves «Descuentos» completely, with no link in its place.

### Savings line in the checkout

In the amounts summary, right under the total row: «Ahorras» at the left and «S/ 70.00» in the amounts column, both in the success green of the store's theme. It is smaller than the total, so what is paid stays first.

| Moment | What it shows |
| --- | --- |
| Before confirming, no delivery chosen | Savings on products and the order discount |
| Before confirming, with a delivery chosen | The same plus the delivery when it is free; it changes with each choice, together with the total |
| After confirming, paid included | The order's savings |
| Savings of S/ 0.00 | No line |
| Cancelled order | No line |

It appears once, in that summary. The payment box and the amounts card do not repeat it.

## Rules

### Orders that used it

| Aspect | Behavior |
| --- | --- |
| Promotion | An order counts when the promotion set the price of at least one of its products |
| Once per order | Three products with «Live de Año Nuevo» in one order add 1 |
| Manual discount won | The order does not count if the promotion set no product's price. If it lost on the polo and won on the jean, the order counts |
| Promotion kept but not applied | An order that remembers a promotion which takes nothing off at its current price does not count |
| Order discount | It does not stop a promotion or a free delivery from counting |
| Free delivery | An order counts while it has that free delivery |
| Cancelled orders | Never counted; cancelling one lowers the count |
| Catalog orders the buyer has not confirmed | Not counted until the buyer confirms: before that, the order does not appear in Ventas either |
| Other orders | All count, whatever their payment, delivery or origin |
| Edited orders | The count follows the order as it is now: removing its only product in promotion lowers it |
| Switched-off and ended discounts | Keep their count |
| Duplicate | Starts at 0 and adds nothing to the original |
| Speed | The count must not slow the list in a business with many orders. It is measured with a realistic volume and the result goes in the pull request |

### Duplicate

| Aspect | Behavior |
| --- | --- |
| Copied | Everything but the dates: name as it is, value and products, or minimum and zones |
| Dates | «Desde» today in America/Lima; «Hasta» empty. A promotion still requires it and free delivery does not |
| State | The new one is on, even when the original is switched off |
| Saving | Nothing is stored until **Crear**. The original never changes |
| Leaving | An untouched duplicate closes without asking; with changes it asks, as any form |
| Product no longer available | Marked «Ya no está disponible.»; creating is refused until it is removed |
| Zone switched off | Shown checked as «Callao (desactivada)»; creating is refused until it is unchecked, with «Quita las zonas desactivadas.» at the zones. This applies only with «Solo algunas zonas»: «Todas las zonas» ignores the zones checked before, so none blocks or is stored. Editing an existing free delivery keeps today's behavior |
| Price changed since | Today's rule: an amount that reaches the price of a chosen product is refused, naming it |
| Same name | Allowed, as today |

### Savings

Savings = product reductions + order discount + cost of a delivery given for free.

| Aspect | Behavior |
| --- | --- |
| Product reduction | Struck-through price minus charged price, times the quantity. Promotions and manual discounts both count |
| Price by quantity | Not savings: the struck-through price is already the one the quantity gives |
| Free delivery | Adds what that delivery costs. An option that already cost S/ 0.00 and store pickup add nothing |
| Paid at destination | Adds nothing |
| Additional charge | Adds nothing; it is still charged |
| Who decides | Core gives the amount, for the order and for each delivery choice, as it does with the total. The checkout only shows it: the browser neither adds nor estimates |
| Effect | None on any amount charged, nor on the total the buyer confirms |
| Privacy | Only the amount. Never the promotion's name, the reason or who gave the discount |

Example: 2 jeans at S/ 120.00 with 20 % are S/ 192.00 and save S/ 48.00. An order discount takes off S/ 12.00 and the S/ 10.00 delivery is free. The total is S/ 180.00 and the line reads «Ahorras S/ 70.00». Before choosing the delivery it reads «Ahorras S/ 60.00». If that delivery were paid at destination, it would stay at S/ 60.00.

## When something fails

| Situation | What the person sees | What they can do |
| --- | --- | --- |
| Creating a duplicate is refused | The form intact and the product, zone or field marked | Correct it and create again |
| The original of a duplicate could not be read | «No se pudo cargar el descuento.» | **Reintentar** |
| Creating was not sent, or its answer was lost | Today's notices; a lost answer is verified, and repeating never makes two | Repeat |
| Switching on or off fails, or the discount had ended | Today's toasts; the list shows the real state | **Reintentar** on a failure |
| The switched row no longer matches the filter | It leaves the list, the counters update and the toast says what happened | Remove the filter to see it |
| The cap typed is not valid | «Escribe un porcentaje entero de 1 a 100.» in the dialog | Correct it |
| Another administrator changed the cap | «El máximo cambió mientras lo editabas.» in the dialog, and nothing is saved | **Recargar** brings the current value |
| The cap was not sent | «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.», with what was typed | **Guardar** again |
| The cap's answer was lost | «No sabemos si se guardó. Verificando…»; then the card shows what core has, with no success toast | Change it again if needed |
| A discount or free delivery changed before the buyer confirmed | The existing total-changed notice, with the new total and its savings | Confirm again |

## Who sees and does what

| Actor | Can see and do | Cannot |
| --- | --- | --- |
| Administrator | «Descuentos» complete; the cap in «Equipo» | See or count another business's discounts or orders |
| Seller, warehouse keeper | Nothing new | Open «Descuentos» or «Equipo», or change the cap |
| Buyer | The savings amount of their own order | See the promotion's name, the reason, who gave it or how many orders used it |

Permissions do not change: `discounts.manage` for discounts and for changing the cap, `team.manage` for «Equipo». Only the administrator has them.

## Information that is kept

Nothing new is recorded. The count and the savings come from what each order already stores, so existing orders count from the first day. Caps already saved stay. A duplicate does not remember its original.

## Portuguese texts

New texts only; the ones in use today keep their translation.

| Spanish | Portuguese |
| --- | --- |
| «Descuento», «Aplica a», «Fechas», «Estado», «Pedidos» | «Desconto», «Aplica-se a», «Datas», «Estado», «Pedidos» |
| «Activo», «Programado», «Apagado», «Terminado» | «Ativo», «Programado», «Desligado», «Encerrado» |
| «Activos», «Programados», «Apagados», «Terminados» | «Ativos», «Programados», «Desligados», «Encerrados» |
| «Buscar por nombre» / «Buscar» | «Buscar por nome» / «Buscar» |
| «20 % de descuento» | «20 % de desconto» |
| «S/ 10.00 menos por unidad» | «S/ 10.00 a menos por unidade» |
| «Gratis desde S/ 150.00» | «Grátis a partir de S/ 150.00» |
| «3 productos», «3 zonas», «Todas las zonas» | «3 produtos», «3 zonas», «Todas as zonas» |
| «Duplicar», «Acciones de {nombre}» | «Duplicar», «Ações de {nome}» |
| «No hay descuentos con estos filtros.» / «Ver todos los descuentos» | «Não há descontos com estes filtros.» / «Ver todos os descontos» |
| «Los descuentos no se aplican en la venta en tienda.» | «Os descontos não se aplicam na venda na loja.» |
| «Elige qué quieres ofrecer a tus clientes.» | «Escolha o que você quer oferecer aos seus clientes.» |
| «Rebaja los productos que elijas entre dos fechas. Ideal para un live o una campaña.» | «Dê desconto nos produtos que escolher entre duas datas. Ideal para uma live ou uma campanha.» |
| «Regala la entrega cuando la compra llega al monto que definas.» | «Ofereça a entrega quando a compra atingir o valor que você definir.» |
| «Ejemplo», «Polo básico», «Compra desde S/ 150.00» | «Exemplo», «Camiseta básica», «Compra a partir de S/ 150.00» |
| «Tipo de rebaja», «Condición», «Resumen» | «Tipo de desconto», «Condição», «Resumo» |
| «Incluye ambos días completos.» | «Inclui os dois dias completos.» |
| «Se cuenta el total de productos, ya con descuentos.» | «Conta o total dos produtos, já com descontos.» |
| «Compras desde S/ 150.00» | «Compras a partir de S/ 150.00» |
| «Del 1 al 5 de enero», «Solo el 5 de enero» | «De 1 a 5 de janeiro», «Só em 5 de janeiro» |
| «Desde el 15 de diciembre, sin fecha de fin» | «Desde 15 de dezembro, sem data de término» |
| «No se aplica en la venta en tienda» | «Não se aplica na venda na loja» |
| «Si un producto tiene varios descuentos, se aplica el mayor.» | «Se um produto tiver vários descontos, aplica-se o maior.» |
| «No cubre los envíos que se pagan en destino. El cargo adicional se sigue cobrando.» | «Não cobre os envios pagos no destino. A cobrança adicional continua.» |
| «Quita las zonas desactivadas.» | «Remova as zonas desativadas.» |
| «Descuentos que pueden dar los vendedores» | «Descontos que os vendedores podem dar» |
| «Hasta 10 % por pedido. Los administradores no tienen tope.» | «Até 10 % por pedido. Os administradores não têm limite.» |
| «Los vendedores no pueden dar descuentos.» / «Cambiar» | «Os vendedores não podem dar descontos.» / «Alterar» |
| «El máximo cambió mientras lo editabas.» | «O máximo mudou enquanto você o editava.» |
| «Ahorras» | «Você economiza» |

Amounts follow the format each language already uses in that surface.

## Closed decisions

| Decision | Why |
| --- | --- |
| Discounts can be duplicated; they still cannot be deleted | Campaigns repeat, and an order keeps pointing to what it was given |
| One quick filter at a time, unlike Ventas | A discount has exactly one state, so two together would always be empty or confusing |
| The count includes only what was really applied | A promotion that lost to a manual discount gave nothing |
| The cap lives in «Equipo» | It is a rule about people, not a discount |
| Core gives the savings | The buyer's checkout never estimates, and the line must agree with the total to the cent |
| The price by quantity is not savings | It is a price, not a discount |
| The state badge is right-aligned on a phone | It lines up with the other values |

## Acceptance criteria

**List**

1. With 2 active, 1 scheduled, 1 switched off and 1 ended, the list shows five rows in that order, the title says 5 and the counters 2, 1, 1, 1.
2. **Terminados** leaves «Campaña navideña»; pressing **Activos** replaces the filter and pressing it again shows the five.
3. «ano nuevo» finds «Live de Año Nuevo», and the counters change to count only the matches.
4. With 25 ended discounts, page 2 of **Terminados** keeps the filter; reloading, or opening one and leaving through the «Descuentos» breadcrumb, returns to that page. Opening an active one from its filter and pressing **Cancelar** also returns to where it was.
5. A search without matches says so, and **Ver todos los descuentos** shows all.
6. The menu of an ended discount offers only **Ver** and **Duplicar**. **Apagar** on an active one asks first; with **Activos** on, the row leaves and the counters update.
7. An amount promotion that one product's price does not exceed keeps «No se aplica a 1 producto».
8. A list that cannot be read shows the error and **Reintentar**, never the empty state.

**Count**

9. An order with three products in «Live de Año Nuevo» adds 1; cancelling it takes that 1 away.
10. An order where a manual discount won on its only promoted product adds 0. With a second product where the promotion won, it adds 1.
11. An order that got «Entrega gratis en Lima» adds 1 to it; an edit that loses the free delivery takes it away.
12. Another business's orders and discounts never appear in the list, the search or any counter.

**Duplicate**

13. Duplicating «Campaña navideña» on 01/01/2027 opens its name, 15 % and 24 products, from 01/01/2027 and without an end. Leaving creates nothing.
14. Creating it adds one active discount with 0 orders; the original keeps its dates, state and 128 orders.
15. With one product no longer available, or the zone «Callao» switched off, creating is refused and it is marked; after removing it, it is created. With «Callao» checked, changing to «Todas las zonas» also lets it be created, for all zones.
16. Duplicating a switched-off discount creates one that is on.

**Empty state and forms**

17. A business without discounts sees the two cards and no **Nuevo descuento**; each button opens its form.
18. A new promotion with only a name shows in the summary the name, the in-store line and the note. Typing 20, choosing three products and setting 1 to 5 January adds the other lines; clearing the percentage removes its line.
19. On a narrow screen the summary is between the last card and the buttons.
20. Changing data and leaving still asks; a change by another administrator still refuses the save.

**Cap**

21. A business with a saved 10 % sees it in «Equipo» without doing anything, and «Descuentos» no longer has the card.
22. Emptying the field and saving shows «Los vendedores no pueden dar descuentos.»; 101 is refused in the dialog with what was typed.

**Savings**

23. The jeans example reads S/ 60.00 before choosing a delivery, S/ 70.00 with the free one and S/ 60.00 with one paid at destination. Once confirmed with the free one, it stays at S/ 70.00, also when paid.
24. An order whose only reduction is the price by quantity shows no line; neither does a cancelled order with discounts.
25. An additional charge of S/ 5.00 changes the total and not the savings.
26. The line shows no promotion name, reason or author, and the amount charged is the same as without it.

**Appearance**

27. The six views match the mocks in light and dark, on computer and phone, in Spanish and Portuguese. The savings line reads well in every store theme and in the private design, on phone and computer, in both languages. Screenshots go in the pull request.

## Questions decided by the review gate

The definition raised no questions for the founder. The gate approved the draft in round 1 without blockers and left three suggestions, which the coordinator settled. The review of the technical design settled one more rule, the last of the first table. The founder confirms everything in this section in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Which action does an ended discount offer, being read-only? | None new: it keeps today's controls and the person leaves through the breadcrumb | Coordinator | The breadcrumb already returns to the same search, filter and page | Adding a **Cancelar** button to the read-only view |
| Does a switched-off zone that was checked still block a duplicate after changing to «Todas las zonas»? | No. It neither blocks nor is stored; it blocks only with «Solo algunas zonas» | Coordinator | «Todas las zonas» ignores the individual choices, and a save must not be refused over a zone that is not on screen | Refusing until it is unchecked, whatever the choice of zones |
| What does the cap card show while it loads? | The web's usual loading skeleton. It keeps loading and failing apart from the people, and never says the sellers cannot give discounts before the saved value is known | Coordinator | A business with a cap never reads a false «no cap», and nothing new is designed | Loading and failing together with the rest of «Equipo» |
| Does a catalog order the buyer has not confirmed count for a discount? | No, until the buyer confirms it | Design reviewer | Same condition as Ventas, where that order does not appear yet; counting it would show uses nobody can find | Counting it from the moment the cart is sent |

Decided by the writer and accepted by the reviewer without objections:

| Decision | Reason | Discarded |
| --- | --- | --- |
| After creating, the list opens without search or filter; any other return keeps them | The new discount is visible | Keeping the filter, which could hide it |
| Counters respect the search, and the search applies with Enter or the magnifier | Same as Ventas | Counters of the whole business; searching while typing |
| A duplicate keeps the same name | The task copies everything but the dates | Adding «(copia)» |
| A duplicate starts on even when the original is switched off | It is a new discount | Copying the switched-off state |
| A duplicate with a switched-off zone is not created until it is unchecked; editing an existing free delivery keeps today's behavior | The task asks it of duplicates | Applying it to edits too |
| The count follows the order as it is now | It shows what was really given | A count that never goes down |
| If the count cannot be read, the list shows its error | A false 0 would mislead | Showing 0 |
| The dates of the list show no year | Same as today and as the mock | Adding the year |
| **Cambiar** opens a dialog, and the card goes after the pending invitations | The other changes of «Equipo» work the same way | Editing inside the card |
| «Ahorras» at the left and the amount in the amounts column, once, in the amounts summary | Amounts stay aligned | Repeating it in the payment box |
