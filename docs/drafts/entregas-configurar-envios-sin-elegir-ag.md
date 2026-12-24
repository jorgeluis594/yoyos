# Delivery options by courier, with dispatch days: product definition

**Status:** definition ready to implement; the review gate approved it in round 2 and answered its question (the founder confirms it in the pull request). 2026-12-24. Todoist task `6jFWqpX4pHc6h3xV`, whose decisions are the founder's and closed; its approved mockup shows both screens, and the task text wins where they differ. Changes [delivery.md](../delivery.md), [checkout.md](../checkout.md), [order-view.md](../order-view.md), [orders.md](../orders.md) and [dispatch-preparation.md](../dispatch-preparation.md) when merged. [Discounts](../discounts.md) is already in the product and is respected as it is. Replaces the task «Días de entrega configurables y selección de fecha en el checkout».

## Problem and situation

A store in Lima ships to provinces through Shalom. To raise a price from S/ 10.00 to S/ 12.00 the seller opens the whole zone, scrolls past its places and every option, and saves everything together. To add Shalom they tick agencies one by one, although the store does not control which agencies Shalom opens; an agency they forgot is one the buyer never sees.

Later a buyer asks in the chat to change home delivery to agency. In the web panel the seller sees only the saved rate until they pick the district again, the district is lost when they change method, and every agency of the option comes in one list, including ones in other departments. The buyer's checkout shows only nearby agencies, so the two do not match. Which day the package leaves is agreed in the chat and remembered, or not: only the mobile app has a place to write it.

## Goal

The seller sets up a delivery option in a few steps by choosing a courier, never agencies. Buyer and seller see the same options, the same nearby agencies and the same dispatch days.

Hypothesis: sellers change prices without help and buyers stop asking «¿qué día sale mi pedido?». It would show in more pending orders with a scheduled dispatch date.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator setting up or correcting deliveries | Add or change one option without touching the rest | Configuración → Entregas, web and mobile |
| Buyer who opened the order link from the chat | Pick a nearby agency and a dispatch day, and know when it arrives | Checkout (web) |
| Seller correcting a delivery with the customer in the chat | See every option for the district at once and change only what changed | Order, web and mobile |
| Seller recording a sale | The same steps as in a saved order | Nueva venta, web and mobile |
| Seller with an app installed before this change | Keep working without updating | Installed mobile app |

## First-version scope

- An agency option («envío a agencia») is a courier plus a price. It offers every active agency of that courier, by proximity.
- One proximity rule, decided and enforced by the server, for checkout, saved orders and Nueva venta.
- Dispatch days and transit time on each home and agency option.
- Dispatch day chosen by the buyer in the checkout, and chosen or changed by the seller in the order, on web and mobile.
- The configuration page reorganized, with one option edited at a time.
- The delivery form of saved orders and Nueva venta reorganized: district, option, agency or address, day, recipient.
- Conversion of existing options, and defined behavior for installed apps.
- Every text in Spanish and Portuguese.

The web and the app have the same rules, order and texts. The label sender stays editable on the web only, as today.

**Meeting point with «Sucursales y almacenes»:** store pickup keeps the single pickup point it has today. This feature adds no days or transit time to it.

## Out of this version

Closed by the task:

- Maps or distance in kilometres, time slots, cut-off time, holidays, capacity per day, loading Olva's agencies, shipment tracking and other countries.
- Without holidays, a store that ships on Fridays offers Friday 25/12/2026. The seller corrects the day in the order or agrees another in the chat.

Also left out:

- Leaving out one agency of a courier. Trigger: a store shows that its courier refuses packages for a listed agency.
- Dispatch days for store pickup. Trigger: a store asks for pickup by appointment.
- A warning per department without agencies. Shalom has active agencies in all 25 departments, so the case has no example today.

## Flow

### Setting up

1. The administrator opens Configuración → Entregas and presses **Agregar envío** in the zone «Provincias».
2. They choose «Agencia». Courier shows «Shalom». They type the price 12, mark Tuesday and Thursday, and choose «4 días».
3. **Guardar envío**. The row shows «Shalom · Agencia», the days M and J, «Llega en 4 días» and S/ 12.00.
4. To change the price, they press that row, type 14 and save. The zone and its other options are not opened or changed.

### Buying

1. On Thursday 24/12/2026 a buyer in Surquillo opens the order link and chooses «Envío a agencia».
2. They see the 2 Shalom agencies in Surquillo and choose one.
3. The store ships on Tuesdays and Thursdays, with 2 days of transit. «Día de despacho» offers mar 29 dic, jue 31 dic, mar 5 ene and jue 7 ene, with the first one selected and «Llega aproximadamente el jue 31 dic».
4. They choose jue 31 dic, see «Llega aproximadamente el sáb 2 ene» and confirm.
5. The seller opens the order and reads «Despacho: jue 31 dic · llega aprox. sáb 2 ene».

### Correcting an order

1. The seller presses **Editar** in «Entrega». The district is filled, every option for it is listed with its price, and the saved one is selected.
2. They choose «Motorizado». The district stays; the address and the day are asked.
3. **Listo**, then **Guardar cambios**. In the app, the delivery screen's save button does both.

### Alternative paths

- **San Isidro** has no agency: the buyer sees the 137 of the province of Lima, a notice and a search field.
- **No dispatch days:** no day is asked and no arrival date is shown.
- **The day stops being available** while the checkout is open: the confirmation is refused and the days are shown again.
- **The seller leaves the form halfway:** **Cancelar** restores the last state; nothing is saved.

## Screens

**Configuración → Entregas (web and mobile):**

One page in this order.

1. **Formas de entrega:** «Recojo en tienda», «Entrega a domicilio» and «Envío a agencia», each with its switch, which saves at once as today. Store pickup shows its name and address with **Editar**, which opens name, address and instructions with **Guardar** and **Cancelar**. Turning it on without a saved point opens those fields, and it turns on when they are saved. The [coverage](../delivery.md#delivery-methods) warnings stay under their switches; **Ir a zonas y tarifas** becomes **Ir a zonas y envíos**.
2. **Zonas y envíos,** with **Agregar zona**. Each zone is a card with its name, its places and **Editar zona**; then one row per option and **Agregar envío**.
3. **Remitente del rótulo** (web only), with the name and optional phone it has today.

- **Option row:** name, «Domicilio» or «Agencia», dispatch days, transit time and price. The price reads «S/ 12.00», «Gratis» or «Se paga en destino»; «Pago en destino» and the extra fee go under it. Without dispatch days the row says «Sin días de despacho». A disabled option says «Desactivado»; a disabled zone, «Desactivada». The days are also read in words by screen readers. Transit time reads «Llega el mismo día», «Llega en 1 día» or «Llega en 2 días», here and wherever it is shown. The whole row opens the editor.
- **States:** no zones, «Aún no tienes zonas. Agrega una para definir a dónde envías y cuánto cuesta.» with **Agregar zona**; zone without options, «Esta zona aún no tiene envíos.» with **Agregar envío**; loading; load error with **Reintentar**, never shown as an empty list.
- **One editor open at a time.** Opening another, or leaving, with unsaved changes asks «Tienes cambios sin guardar» with **Seguir editando** and **Descartar cambios**.

**Option editor (opens under its row; a screen or sheet in the app):**

- **New option only:** «Domicilio» or «Agencia». The type of a saved option cannot change, as today.
- **Home:** «Nombre». **Agency:** «Courier», listing only active couriers with active agencies, today Shalom. The option takes the courier's name.
- «Tarifa (S/)» and «Pago en destino», with today's rules: empty is allowed only with «Pago en destino», and 0 is free.
- «Días de despacho»: seven buttons, L M X J V S D, any number of them, or none. Each is announced by its full name, «Lunes» to «Domingo», and as selected or not. On a phone each is at least 44 pt, in two rows when seven do not fit.
- «Tiempo de entrega», shown while there is at least one dispatch day: «El mismo día», 1 to 7 days, 10 or 15 days.
- «Cargo adicional»: folded when unused, open when it has data or an error. Today's rules.
- **Guardar envío**, **Cancelar** and, on a saved option, the «Activo» switch, which is saved with the button.
- A new option starts with Monday to Friday marked and «1 día».
- **Errors,** next to their field and with everything typed kept: «Escribe un nombre.», «Escribe la tarifa. Solo puede quedar vacía con pago en destino.», «Ingresa un importe no negativo con hasta dos decimales.», «Completa el nombre y el monto.», «Elige un courier.» and «Esta zona ya tiene un envío con el nombre Shalom.».

**Zone editor:**

- «Nombre de la zona», «Lugares», the «Activa» switch, **Guardar zona** and **Cancelar**. It never shows options.
- Places are chips with a remove button. One search field finds departments, provinces and districts from two letters, ignoring case and accents, and each result says what it is: «Miraflores · distrito, Lima». Up to six results; «Sin resultados» otherwise.
- Adding a whole department or province absorbs the places inside it, as today. The notice about districts shared with another active zone stays.
- Errors: «Escribe un nombre.» and «Agrega al menos un lugar.».

**Delivery of an order (saved order and Nueva venta, web and mobile):**

1. **District:** Departamento, Provincia, Distrito, with the whole country, as today.
2. **Envío:** one list with the home options, then agency options, then «Recojo en tienda», each with its price, «Pago en destino», extra fee and free delivery as today. An option with dispatch days adds its transit time. A saved delivery that is no longer offered comes first, as [below](#a-saved-delivery-that-is-no-longer-offered). Store pickup is listed even before a district is chosen, because it needs none.
3. **Agencia** or **Dirección** with its reference. Agencies show name, address and district.
4. **Día de despacho,** when the option has dispatch days or the order has a day: one button per available day, the saved day when it is not among them, and **Sin día**, which leaves or clears it. With a day and a transit time, «Llega aproximadamente el jue 31 dic».
5. **Recibe:** «Igual que el cliente», name, phone and, for agency, the identity document with the types accepted today.

- **States:** consulting options; error with **Reintentar**, never shown as no options; «No hay envíos para Surquillo.», with store pickup still available when it is on. With every method turned off, today's text and its link to the settings, or whom to ask when the seller cannot configure them.
- **Leaving it undefined:** while the order has no saved delivery, **Dejar por definir** empties the form. A saved delivery can be changed but not removed, as today.
- **Missing data on Listo or save,** next to each field: «Elige un envío.», «Elige una agencia.», «Escribe la dirección.» and «Escribe el documento de quien recibe.». Name, phone and district keep today's errors.
- **Nueva venta, delivered or shipped on saving:** the day is hidden and not saved, because nothing is left to dispatch. Unchecking it shows the day again. In the app, the «Despacho» row of a new sale and this day are the same value.
- **Summary:** «Despacho» shows «jue 31 dic · llega aprox. sáb 2 ene», or only the day without an arrival date. The web shows this row whenever the order has a day; the app keeps showing it always, with its day picker.
- One option for the district, or one agency in the list, is selected by itself when nothing is saved.

**Agency list (checkout and order):**

- Outside the district it says «No hay agencias en San Isidro. Estas son las de la provincia de Lima.» or «Estas son las del departamento de …».
- With more than 8 agencies a search field appears, «Buscar entre 137 agencias», matching name, address and district without case or accents. No match: «Ninguna agencia coincide. Prueba con otro nombre o distrito.». A chosen agency stays chosen while searching.

**Checkout:**

- Methods, covered places and the flow of today stay. «Día de despacho» comes after the agency or the address.
- A home option or agency whose option has dispatch days shows its transit time.
- Confirming without a day, when one is needed, marks «Elige un día de despacho.».
- The confirmed order, and the summary of a kept delivery, show the day and arrival date.

## Rules

### Options and agencies

| Aspect | Behavior |
| --- | --- |
| Agencies offered | Every active agency of the option's courier. Loading or retiring an agency in the catalog reaches every store without anyone editing anything |
| Proximity | Agencies in the destination district; if none, in its province; if none, in its department. Levels are never mixed. Surquillo: its 2. San Isidro: the 137 of the province of Lima |
| No agency in the department | The agency option is not offered for that district |
| Who decides | The server returns only the agencies that apply and their level, never the catalog, and applies the same rule when saving. An agency outside them is refused, for buyer and seller |
| Several agency options for one district | The rule applies to each option by its courier. The seller chooses the option first. The checkout keeps its single list, at the nearest level among them, with each agency once at the lowest price. The days and transit time shown are those of the option that gives that price |
| Courier without active agencies | Cannot be chosen. A saved option whose courier loses them stays saved, is not offered, and its row says «Sin agencias disponibles» |
| Names | Unique within a zone, ignoring case, as today. Only the name is compared: next to a converted «Shalom centro» a new «Shalom» is allowed; next to any option named «Shalom», home or agency, it is not. A converted option keeps the name it had, also when edited; changing its courier gives it that courier's name |
| Coverage | A district has agency coverage when an active zone with an active agency option covers it and that courier has an active agency in its department |
| Saving an option or a zone | Changes only that option, or only the zone's name, places and switch |

### Dispatch days and arrival

| Aspect | Behavior |
| --- | --- |
| Days offered | The option's weekdays within the next 14 days, from tomorrow, in Lima time. On 24/12/2026 that is 25/12/2026 to 07/01/2027 |
| Arrival date | Dispatch day plus transit time in calendar days. Thursday 31/12/2026 plus 2 is Saturday 02/01/2027 |
| Buyer | Must have a day when the option has dispatch days; the first is preselected. The server accepts only a day offered at the moment of confirming |
| Seller | Sees the same days, the first preselected when choosing an option. The day is not mandatory: **Sin día** leaves it empty or clears a saved one, on web and app. The app's day picker in the order detail still accepts any date, also a past one, and clears it |
| Saved day outside the list | Shown first and selected when editing. It changes only when the seller chooses another day, or another option that does not ship that day |
| Saved delivery without a day | The form selects **Sin día**; saving something else does not add one. Choosing one of the option's days also copies its current transit time when the order has none |
| Where it is kept | In the order's scheduled dispatch date, the one that already exists. Filters, labels, courier files and assistants that use it need no new rule |
| What the order copies | The transit time agreed with the delivery. The arrival date is always the scheduled day plus that copied time, so changing the day moves it and changing the settings does not |
| Settings change while the checkout is open | If only the transit time changed, the order keeps the one the buyer saw. If the day is no longer offered, the confirmation is refused |
| Changing to an option without dispatch days, or to store pickup (web, updated app and checkout) | A day with an arrival date belonged to the previous delivery, so it is cleared with it. The seller sees «Se quitará el día de despacho: jue 31 dic.» before saving. A day the seller noted by hand, without an arrival date, stays, and the seller can clear it with **Sin día** |
| Changing the delivery from an installed app | It sends no day, so the saved day stays, with the new option's transit time or, if it has none, without an arrival date |
| No dispatch days | No day, transit time or arrival date for buyer or seller; the option sells as today |
| Shipping on another day | Does not change the scheduled day or the arrival date. Known limit: in an order shipped late the buyer keeps seeing an arrival date that may have passed. The seller can move the day before shipping |

### Editing the delivery of an order

| Aspect | Behavior |
| --- | --- |
| Changing the option | Keeps the district, address, recipient and document typed. The day stays if the new option ships that day; otherwise its first day is selected and, if the replaced day was noted by hand, the seller sees «El día de despacho cambia de mié 30 dic a jue 31 dic.» before saving. An option without days follows [the rule above](#dispatch-days-and-arrival) |
| Changing the district | Lists its options again. The chosen one stays if it is still offered; the agency is chosen again unless it still applies |
| Only the recipient, document, address text, reference or day changes | Nothing is quoted. Agency, price, extra fee and copied transit time stay, also when the agency no longer follows the proximity rule or its option was turned off |
| Only the day changes | The delivery keeps its author, including «Elegida por el comprador» |
| Saved agency outside the current list | Shown first as «Agencia actual» and selected while district and option do not change. Choosing another applies the current rule |
| Saved price different from today's | The saved option shows the price agreed in the order. Changing district, option or agency quotes again, and the new price and total are shown before saving |
| Returning to what was saved | Counts as no change |
| Order with a boleta, factura or nota de venta | Changing only the day does not ask for confirmation. The rest asks as today |
| What blocks editing | As today: shipped, delivered or cancelled |

The app gets this same behavior. Today it asks for the option and agency again on every edit.

#### A saved delivery that is no longer offered

It applies to home, agency and store pickup when the option, its zone or its method was turned off, its zone no longer covers the district, or its courier has no agency for it. Options and zones are never deleted.

| Aspect | Behavior |
| --- | --- |
| What the list shows | The saved delivery first, selected, with the price agreed and «Entrega actual · Ya no se ofrece». The options offered today follow. If there are none, «No hay envíos para …» shows under it |
| What can be edited | Recipient, document, address text, reference and day. Saving keeps option, agency, price, extra fee and transit time, without quoting |
| Agency | Only the saved one is shown, as «Agencia actual». Another agency requires choosing an option offered today |
| Days | Those the option has configured now, even if it is turned off, plus the saved day and **Sin día** |
| Choosing another option or district | It is a new delivery at today's price. The saved one can be chosen again until saving, by returning to its district |
| After saving another | The previous one can no longer be chosen |
| Options cannot be read | The saved delivery stays selected with its saved day, and the recipient can still be corrected and saved |

### Existing options

| Option today | After the change |
| --- | --- |
| Agencies of one courier | Becomes that courier, with the same name, price, «Pago en destino», extra fee and active state |
| Agencies of several couriers | One option per courier, each with the same price, «Pago en destino», extra fee and active state. The original keeps its name; the others take their courier's name, with a number when the zone already uses it: «Shalom 2» |
| No agencies | Turned off. It asks «Elige un courier.» before it can be turned on |
| Home | Unchanged |
| Several active options of one courier for the same places | All stay active with their price; see [the question decided](#questions-decided-by-the-review-gate) |

- No existing option gets dispatch days or transit time.
- An option with 3 chosen agencies now offers all of its courier's, so it also reaches places in its zone that had none. This is the founder's decision.
- Saved orders do not change: agency, price, day and total stay, and none gets an arrival date.
- A quotation made before the change follows the new rule when saved. If its agency no longer applies, it is refused and quoted again.
- The courier filter in Ventas keeps finding earlier and later orders under one entry per courier.

### Installed apps

| Action in an installed app | Behavior |
| --- | --- |
| Reading the settings | Works. Each agency option appears with its courier's agencies as if all were chosen. Dispatch days are not shown |
| Saving a price, name, switch or zone | Works, and keeps the dispatch days and transit time of every existing option |
| Ticking or unticking agencies | Accepted, with no effect on which agencies are offered: the agencies sent only tell the courier. On reload all appear chosen again |
| Sending agencies of another courier | Changes the option's courier. Agencies of several couriers in a changed option are refused, as today |
| Sending an existing option without agencies | Keeps its courier. A new one without agencies is refused, as today |
| Adding an option | Created with the courier of the agencies sent, without dispatch days |
| Quoting | Works, receiving only the nearby agencies, without the notice or the days |
| Assigning a delivery or saving a sale | Works without a day. The order keeps the day it had, and copies the new option's transit time |
| Sending a day with a sale delivered or shipped on saving | Accepted and not kept, the same as on the web |
| Editing only the recipient of an order | As today, it asks for the option and agency again. An agency outside the proximity rule cannot be kept from there; the web and the updated app can keep it |
| Changing the scheduled day | Works, and the arrival date moves with it |
| Settings open during the update | The save is refused as a configuration change and reloaded, as with any change made elsewhere |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Option or zone saved | The editor closes and its row shows the new data | Continue |
| Invalid option or zone | The editor stays open with the field marked | Correct and save |
| Settings changed elsewhere | «La configuración cambió mientras editabas. Revisa los datos actuales y guarda de nuevo.» The draft is kept and the rest is refreshed | Review and save again |
| Settings not sent, or no answer | «No pudimos confirmar si se guardó.» with **Reintentar**; the editor stays open and nothing else can be saved | Retry. If it had been saved, the retry reports a change instead of applying it twice |
| Buyer's day no longer offered | «Ese día de despacho ya no está disponible. Elige otro.» Buyer, agency and address are kept; the days are refreshed, with none selected | Choose and confirm |
| The store added dispatch days while the checkout was open | «La tienda ahora despacha en días fijos. Elige un día de despacho.» The days appear, with none selected; the rest is kept | Choose and confirm |
| The store removed every dispatch day while the checkout was open | «Este envío ya no tiene día de despacho. Revisa tu entrega y confirma de nuevo.» The day and arrival date disappear; the rest is kept | Confirm without a day |
| Buyer's agency or option no longer applies, or the price changed | Today's notices; it is quoted again | Choose or accept the new total |
| Seller's option or agency no longer applies | «Esa opción de entrega ya no está disponible. Elige otra.» Nothing is saved; the rest of the form is kept | Choose another |
| Options cannot be read | «No pudimos consultar los envíos.» with **Reintentar** | Retry; what was typed stays |
| Order save without an answer | Today's handling for web, app and queued sales: it is checked before repeating | As today |

The delivery and its day are saved together or not at all.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Administrator | The settings and every order | Everything here | — |
| Seller | Options, prices, agencies and days when selling | Set and change the delivery and day of an order | Change the settings |
| Buyer with the link | Options, nearby agencies and days for the chosen district; the day and arrival date of their order | Choose them before confirming | See zone names or the store's configuration, or change the day after confirming |

- Permissions do not change. The buyer sees the dispatch day only together with an arrival date; a day the seller noted on an order without transit time stays internal, as today.
- A store never sees or uses another store's options, days or quotations, and another store's order answers as if it did not exist.

## Information that is kept

- **In the settings:** the courier of each agency option, and the dispatch days and transit time of each option. The chosen agencies are no longer kept.
- **In the order:** courier and agency with name and address, price, extra fee, scheduled day and transit time, as agreed.
- **Always current:** the agencies and days offered for a new choice.
- **Not kept:** drafts, the proximity level, and who chose the day.

## Vocabulary

- **Envío:** one way to ship in a zone, with its price; «opción» in earlier texts. The interface says «envío».
- **Courier:** the company that carries the package to an agency.
- **Día de despacho:** the day the store hands over the package. It is the order's existing scheduled dispatch date.
- **Tiempo de entrega:** calendar days from dispatch to arrival.
- **Fecha probable de llegada:** dispatch day plus transit time. It is an estimate, never a promise: «Llega aproximadamente el…».

## Closed decisions

| Decision | Why |
| --- | --- |
| The seller chooses a courier, never agencies | The store does not control which agencies a courier has |
| Proximity is district, then province, then department, never mixed | It shows the nearest agencies without maps |
| One rule, on the server, for checkout and orders | Buyer and seller see the same, and an agency that does not apply cannot be saved |
| Agency selection is removed, not hidden | The engine gets simpler; only what installed apps need remains, marked as such |
| Days and transit time belong to each option | A motorbike and Shalom leave on different days |
| Next 14 days, from tomorrow, Lima time | Enough choice, with no cut-off time to configure |
| The day uses the existing scheduled dispatch date | One date to filter, print and prepare by |
| Existing options get no days | A store that does not set them sells as today |
| Editing only the recipient or the day keeps the saved agency | It was agreed and may already be told to the customer |
| One feature, one final pull request | The rule must change everywhere at once |

## Acceptance criteria

1. An administrator creates a Shalom option without choosing agencies. For a buyer and for a seller, Surquillo offers the same 2 agencies.
2. San Isidro offers the 137 agencies of the province of Lima, with the notice and the search field. None from another province appears.
3. A request with an agency in Arequipa for Surquillo is refused for buyer and seller; nothing is saved.
4. Changing Shalom from S/ 12.00 to S/ 14.00 in «Provincias» changes only that option, without opening the zone.
5. Olva, without agencies, cannot be chosen.
6. On 24/12/2026 an option with Tuesday and Thursday offers 29/12, 31/12, 05/01 and 07/01. At 23:30 in Lima, «tomorrow» is still 25/12.
7. A buyer confirms 31/12 with 2 days of transit. The seller sees 31/12 and 02/01 on web and mobile. Changing the option to 5 days changes neither.
8. The seller moves that order to 05/01: the arrival date becomes 07/01 and the price, agency and «Elegida por el comprador» stay.
9. A buyer confirms a day the store has just removed: it is refused, their data stays and the current days are shown.
10. A store without dispatch days sees no day or arrival date in checkout or orders, and its totals are the same as before.
11. Opening the delivery of a saved order shows every option for its district without touching the district. Changing from «Motorizado» to «Shalom» keeps the district.
12. A saved order has an agency outside the proximity rule. Changing only the recipient, or only the day, saves and keeps that agency and price, on web and in the updated app.
13. An option at S/ 12.00 with «Embalaje» S/ 5.00 paid at destination keeps both after the change. One mixing two couriers becomes two with the same price. One without agencies is turned off. This is checked with data like production's.
14. An installed app opens the settings, changes a price and saves: the dispatch days of every option remain.
15. An installed app quotes Surquillo, receives its 2 agencies and assigns one without a day: the order is saved.
16. A shipped, delivered or cancelled order does not allow changing the delivery or the day.
17. A store cannot read, quote, assign or change another store's options, days or orders.
18. An option saved twice after a lost answer is applied once.
19. A new sale can choose store pickup without a district, and can be saved with the delivery undefined.
20. An order has Shalom with jue 31 dic and arrival sáb 2 ene. The seller changes it to an option without dispatch days, or to store pickup, on web or in the updated app: they see that the day will be cleared and, after saving, the order has no day and leaves the filter for 31/12. The same change from an installed app keeps 31/12.
21. An order has 31/12 noted by hand, without an arrival date. Changing its option to another without dispatch days keeps 31/12, and **Sin día** clears it on web and app.
22. The seller chooses Shalom, selects **Sin día** and saves: the order is saved without a day.
23. A saved option was S/ 12.00 and is now turned off. The seller opens the delivery, sees it selected as «Entrega actual» with S/ 12.00, corrects the phone and saves: option, agency and price stay. The same works for a home option whose zone no longer covers the district, and for changing only the day.
24. In that same order, choosing an option offered today shows its price and new total before saving.
25. A sale marked as delivered on saving is recorded without a scheduled day, also when its option has dispatch days or an installed app sends one.
26. With the checkout open, the store adds dispatch days, or removes them all: the confirmation is refused with its own text, and the buyer's data stays.

## Questions decided by the review gate

The founder confirms them in the final pull request.

1. **Two active options of the same courier cover the same district with different agencies and prices, for example «Shalom centro» at S/ 8.00 and «Shalom periferia» at S/ 12.00. What happens when both offer the same agencies?**
   - **Answer:** both stay active with their price. Decided by the product reviewer and passed on by the coordinator, 2026-12-24.
   - **Reason:** it follows the rule the checkout already applies, changes no configured price, turns off nothing the store had active and adds no mechanism.
   - **Effect the founder must see:** the checkout shows each agency once at the lowest price, so the store collects S/ 8.00 where it collected S/ 12.00, until it turns one option off. The seller sees both options in the order and chooses. The final pull request states this effect and which stores have such options, if any.
   - **Discarded:** leaving only the most expensive option of each zone active. It raises the price for buyers who paid S/ 8.00 and turns off options without the store asking.

## Decided unless objected

The review gate had no objections.

- A new option starts with Monday to Friday and «1 día», as in the mockup. Existing ones start without days.
- The first available day is preselected for the buyer and the seller.
- The day is mandatory for the buyer and optional for the seller, who can still note any date in the app.
- A buyer who keeps the delivery the seller assigned is not asked for a day; they see the one it has when it has an arrival date.
- Transit time counts calendar days and is only asked when there are dispatch days.
- Changing to an option without dispatch days, or to store pickup, clears a day that has an arrival date and keeps one the seller noted by hand. An installed app, which sends no day, keeps the saved one.
- **Sin día** leaves or clears the day in the order form, on web and app.
- A saved delivery no longer offered stays first and selected, at its agreed price, until the seller chooses another.
- A late shipment does not move the arrival date the buyer sees.
- A sale delivered or shipped on saving keeps no scheduled day.
- The buyer sees the dispatch day only when there is an arrival date; a day the seller noted without one stays internal.
- A saved agency outside the rule is kept while district, option and agency do not change. An app not yet updated cannot keep it when editing the delivery.
- Ticking agencies in an installed app is accepted and has no effect, instead of showing an error the seller could not solve there.
- New agency options take the courier's name; converted ones keep the name they had.
- With several couriers in the checkout, one list shows only the nearest level among them. It cannot happen today, because only Shalom has agencies.
- Store pickup can be chosen in an order without a district.
- The pickup point is saved with **Guardar**, as in the mockup, instead of by itself. It keeps its instructions, and the sender its phone, although the mockup does not draw them.
- The checkout keeps its current order and methods; it only gains the day, the transit time and the agency search.

## To be resolved in implementation

- How installed apps are told apart, so they receive only the data they can read.
- How the change is applied to production in safe steps, without a staging environment.
