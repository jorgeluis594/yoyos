# Customers by document and phone: product definition

**Status:** definition ready to implement (review gate approved; the founder settled the RUC question on 12/12/2026). Today `Customer` exists with no data (only its identity); each WhatsApp contact gets an empty customer, buyer data lives per order (buyer name and phone, billing data with document, name and fiscal address) and the checkout does not ask for a document. This draft complements [Checkout](../checkout.md), [Order view](../order-view.md) and [Orders](../orders.md). On merge it changes these permanent texts: in `docs/order-view.md` «There is no search of saved contacts», «A new sale has no billing data», the **Editar cliente** modal and «Billing data … never changes the customer»; in `docs/checkout.md` the fields of «Tus datos» (personal document and «Necesito factura») and the buyer and billing rules of «Confirmation». Todoist task 6j9572vFX47rm7r3, 12/12/2026.

## Problem and situation

Rosa sells clothes through WhatsApp. Carla bought a dress in October through the checkout link and typed «Carla Ríos» and «977 909 427». In December Carla writes again, the seller sends a new link and Carla types everything again; the seller does not see that Carla already bought, and when she records an in-store sale she types Carla's name and phone by hand because «Cliente» has no search, on the phone and on the web. Each order keeps its own copy and nothing ties them together: the seller cannot tell how many times Carla bought, and the buyer repeats her data in every checkout.

## Goal

Every order is tied to one customer of the business, recognized by identity document or, without one, by phone, and created automatically the first time. The buyer who comes back has their data filled in when typing the document (or the phone), and the seller picks an existing customer on the phone and on the web instead of typing it.

Hypothesis: if it works, returning buyers confirm faster and the share of seller-recorded sales with a customer grows; it would show in the share of orders whose customer has more than one order and in the share of sales not left as «Público general».

## Users and surfaces

| User | Need | Surface |
|---|---|---|
| Buyer who opened the order link from the chat, without an account | Confirm without typing again what they typed last time; ask for a boleta or factura | Checkout (web, brand host) |
| Seller recording a sale on the phone, with the customer waiting | Find the customer by DNI or phone and attach them in seconds; add a new one without leaving the sale | Mobile **Nueva venta** and the pending-sale review (same «Cliente» card) |
| Seller recording or correcting a sale at the desk | The same search and pick; correct a customer's typo without creating a duplicate | Web **Nueva venta** «Cliente» card; web order «Cliente» section and **Editar cliente** |

## First-version scope

- A customer per business with: personal identity document (DNI, carné de extranjería or pasaporte, with its number) and/or phone, name, last delivery address and last billing data (document, name or razón social, fiscal address). Phones in the canonical international format already used. Within one business there are never two customers with the same document nor two with the same phone.
- Automatic resolution of the customer the first time the buyer of an order without a customer is saved: checkout confirmation, a new customer typed in a new sale, sales from the installed app that does not know customers, WhatsApp orders once identified. Once an order has its customer, only the seller changes it ([Identity rules](#identity-rules)).
- Checkout: optional personal «Documento» in «Tus datos», and a separate «Necesito factura» with «RUC», «Razón social» and «Dirección fiscal (opcional)» that go only into the order's billing data; autocomplete from the document, or of the name from the phone when there is no document.
- Mobile and web: search by document or phone, pick from results, or **Nuevo cliente** with name, phone and optional document, in the new sale and (web) in **Editar cliente**.
- Visible outcome on the order whenever the customer's current name or phone differ from the order's copy («Datos actuales del cliente»), so no customer outcome is silent.
- Company isolation: a business's customers are never seen, searched or autocompleted from another business or another business's link.
- Meeting point with the next task (Clientes screen, list and detail): this task leaves each customer with its data and its orders tied; that screen only reads and edits them.

## Out of this version

- Lookup in RENIEC, SUNAT or any document provider (closed decision 1).
- Rate limit of public routes, including the checkout lookup: task 6j954XqVGgmV6mW3 (closed decision 10). **Deferred risk, flagged for the final pull request:** until that task ships, someone holding a pending checkout link can try documents or phones one by one and read names and phones of that business's customers (a DNI is 8 digits). This feature depends on 6j954XqVGgmV6mW3 to close it.
- Merging customers that already exist duplicated (one empty customer per WhatsApp contact): resolved forward, no automatic backfill. Existing customers are filled when the buyer buys again.
- Several addresses per customer, tags, segments, email, notes, extra fields.
- Customers identified by RUC or named by a razón social (founder, gate question 4): a RUC is only billing data of an order.
- Search by name: the founder's scope searches by document or phone; the empty state says so. Trigger: sellers asking for it, or the Clientes screen.
- Prefilling a new sale's delivery from the customer's last address (gate answer to question 2). The address stays on the customer for the Clientes screen.
- The Clientes screen (list and detail) and editing a customer outside an order: next task. It also brings how many times a customer bought (order count) and correcting a customer's document; this task shows no count on orders or search results, and **Editar cliente** shows the customer's document without editing it.
- The agency recipient's document following the buyer's document: the recipient keeps today's behavior. Trigger: sellers asking for it.
- Editing an order's customer on mobile: the mobile saved order does not edit its customer today; corrections are made on the web.

## Flow

**Buyer at checkout (usual path).**

1. The buyer opens the link. «Tus datos» shows «Documento (opcional)» (type, DNI by default, and number) with «Opcional. Para tu boleta y para completar tus datos.», then «Nombre», «Teléfono» and the checkbox «Necesito factura», with whatever the seller already entered prefilled.
2. The buyer types «45678912» and leaves the field. With a valid format, Yoyos looks for a customer of this business with that document. If found, it fills «Nombre» and «Teléfono» only where they are empty and shows «Completamos tus datos de tu última compra. Puedes corregirlos.».
3. With the document empty, the same happens when the buyer leaves «Teléfono» with a valid number: if a customer has that phone, only «Nombre» is filled when empty. A typed document that matched nobody means no phone lookup, so the same phone never fills differently depending on an unknown document.
4. Checking «Necesito factura» shows «RUC», «Razón social» (both required) and «Dirección fiscal (opcional)». They are the receipt's data only: no lookup runs on the RUC, nothing is filled from it, and «Documento» stays the buyer's personal document, still optional.
5. The buyer corrects what they want, chooses the delivery and presses **Confirmar pedido**.
6. On confirming, an order without a customer is tied to the resolved customer, existing or new ([Identity rules](#identity-rules)). An order that already has its customer (picked by the seller, typed at save or a known WhatsApp contact) stays with it. In both cases the customer takes the name and phone the buyer confirmed (the phone only when no other customer has it); the order keeps its own copy as today.

- Lookup fails or does not answer: nothing is filled and nothing is shown; the buyer types by hand.
- The buyer leaves before confirming: no customer is created or changed.

**Seller in a new sale (mobile or web, usual path).**

1. The seller opens «Cliente · opcional»: on mobile **Agregar cliente** opens the «Cliente» sheet; on the web the card shows the search field.
2. They type «977909» or «4567». Results show name and identifiers.
3. They pick «Carla Ríos». The card shows her name, phone and document, and «Facturación: RUC 20601234567 · Comercial Kira S.A.C.» when she has billing data.
4. They save the sale. The order is tied to Carla and copies her name and phone, and takes her last billing data. Carla is not changed.

- No results: **Nuevo cliente** opens the form with what was typed placed in the matching field. On **Usar cliente**, if a customer already has that document or phone, the form says so and offers to use that customer. Otherwise it returns to the sale; the customer is created when the sale is saved.
- No connection (mobile): search shows its error and **Nuevo cliente** stays available; the sale goes to the pending queue as today and the customer is resolved when it syncs.

**Seller correcting an order's customer (web Editar cliente).**

1. The modal shows the order's customer on top as a line, not as fields («Carla Ríos · DNI 45678912 · +51 977 909 427») with **Cambiar cliente**; below, «Nombre» and «Celular» of this order's buyer, as today, opened with the order's copy; then «Datos de facturación» of this order. The only document input is the one in «Datos de facturación».
2. **Guardar** always writes what the fields show into this order. Into the customer it writes only a field the seller changed: correcting Carla's phone corrects Carla. A save that touches only «Datos de facturación» never changes the customer's name or phone.
3. If a changed «Celular» belongs to another customer, **Guardar** is refused under the field: «Este celular ya es de Rosa Díaz.» with **Cambiar a Rosa Díaz**. Choosing it moves the order to Rosa and keeps the typed fields as the order's copy; Carla keeps her data and her other orders, and Rosa is not changed.
4. **Cambiar cliente** opens the same search and **Nuevo cliente** as the new sale; picking moves the order to the picked customer, replaces «Nombre» and «Celular» with the picked customer's, keeps what was typed in «Datos de facturación», and changes neither customer.
5. An order without a customer has two valid paths: pick from the search (or **Nuevo cliente**), or just type «Nombre» and «Celular» and press **Guardar**, which resolves the customer by phone in the same save. The fields never wait for a pick.

## Screens

**Checkout · «Tus datos»** (web, brand host):
- Order of fields: «Documento (opcional)» with type selector (**DNI**, **Carné de extranjería**, **Pasaporte**), «Número» and the helper «Opcional. Para tu boleta y para completar tus datos.»; then «Nombre» (the person buying), «Teléfono»; then the checkbox «Necesito factura», which shows «RUC», «Razón social» and «Dirección fiscal (opcional)»; then the existing «Otra persona recibe el pedido». The document goes first because it is what finds the customer, and the helper says why it is asked.
- Prefill from this order's billing data entered by the seller: a personal document goes to «Documento»; a RUC checks «Necesito factura» with its RUC, razón social and fiscal address. Name and phone as today. The customer lookup never fills an address, a RUC or a razón social.
- Lookup trigger: one rule for both fields, on leaving the field with a valid format. While it runs, «Buscando tus datos…» shows under the field; **Confirmar pedido** stays enabled and confirms what is on screen.
- Format errors show on leaving the field and again on confirming, next to the number: «El DNI tiene 8 dígitos.» and «El RUC tiene 11 dígitos y empieza con 1 o 2.» (existing texts; the RUC one also for an empty RUC with «Necesito factura» checked) and «Usa solo letras y números, hasta 12.» (carné and pasaporte, new). With «Necesito factura» and an empty razón social on confirming: «Escribe la razón social.». The form keeps everything typed.
- Autocomplete note «Completamos tus datos de tu última compra. Puedes corregirlos.» under «Teléfono» only when at least one field was actually filled; announced politely to screen readers; it disappears when the buyer edits a filled field.
- Confirmed order: «Datos del comprador» keeps its two lines (name · phone, delivery); the document is not shown in the payment step.

**Customer search** (same behavior in the mobile «Cliente» sheet, the web new sale «Cliente» card and the web **Cambiar cliente**):
- Field «Buscar por documento o celular», focused on open. Search starts at 3 characters, 250 ms after the last keystroke (initial value, adjustable); a new search replaces the previous one and only the latest result is shown.
- Matching: the typed digits or letters match the start of the document number, or the start of the phone without country code or with it («977» and «+51977» find +51 977 909 427; «4567» finds DNI 45678912). Spaces are ignored.
- Each result: the name, then «DNI 45678912 · +51 977 909 427» with only what the customer has. Mobile rows are at least 48 dp; each row's accessible name is «Carla Ríos, DNI 45678912, celular +51 977 909 427». Tapping or Enter picks it.
- States, announced politely: nothing typed «Busca por documento o celular.» with **Nuevo cliente**; 1 or 2 characters «Escribe al menos 3 caracteres.»; searching «Buscando…» keeping previous results; no results «No hay clientes con «4567». Busca por documento o celular.» with **Nuevo cliente**; error «No se pudo buscar. Revisa tu conexión.» with **Reintentar** and **Nuevo cliente**; at 20 results, as the last row of the list, «Mostrando los primeros 20. Escribe más para afinar.». The business has no customers yet: «Todavía no tienes clientes. Se crean solos con cada venta.» with **Nuevo cliente**.
- Web keyboard: ↓ ↑ move through results, Enter picks, Esc closes the results keeping the text.

**«Nuevo cliente» form** (same fields on mobile and web):
- «Nombre» (required), «Celular» (country selector, Peru by default, required), «Documento (opcional)» with type (**DNI**, **Carné de extranjería**, **Pasaporte**) and «Número». What was typed in the search goes to «Número» as DNI when it is 8 digits, to «Celular» when 9 digits starting with 9, else nowhere.
- **Usar cliente** validates in place (name and phone required, document formats as in checkout). When online, it checks whether a customer already has that document or phone: «Ya existe Carla Ríos con ese celular.» (or «…con ese documento.») with **Usar Carla Ríos**; the typed data are discarded only if the seller chooses it. **Volver a buscar** returns to the search keeping the form.
- A picked customer without a phone opens the same form titled «Completar cliente» with its name and document filled, so the seller adds the phone the order needs. The name and phone go to this order only; the customer is not changed, the form makes no duplicate check and offers no switch. The customer gets its phone later from its own checkout confirmation.

**Mobile · «Cliente · opcional» card** (new sale and pending-sale review):
- Without customer: «Agregar cliente» and «Sin cliente: la venta queda como Público general.».
- With a customer: «Carla Ríos · +51 977 909 427», a second line with the document («DNI 45678912») and, when the order will take billing data, «Facturación: RUC 20601234567 · Comercial Kira S.A.C.». A new customer not yet saved shows «Nuevo cliente» as the second line.
- Tapping opens the sheet with the customer on top, **Cambiar cliente** (focuses the search) and **Quitar cliente**.
- Closing the sheet discards only what is in it; the sale stays intact. The recipient prefill keeps its current rule: it follows the customer while it is empty or equal to the previous customer.
- The pending-queue row shows the typed customer name; once synced, the sale shows the customer it was tied to.

**Web · new sale «Cliente» card:**
- Replaces the typed «Nombre» and «Celular» with the customer search. Picking shows the same three lines as the mobile card with **Cambiar cliente** and **Quitar cliente**. **Nuevo cliente** opens the form inside the card.
- A WhatsApp order keeps its mark and offers no **Quitar cliente**; without a customer it shows «Cliente del chat de WhatsApp. Busca o agrega su cliente si lo conoces.».

**Web · saved order «Cliente» section and Editar cliente:**
- The section adds, under name and phone, when the customer's current name or phone differ from this order's copy, «Datos actuales del cliente: Carla R. Ríos · +51 988 111 222». A customer without phone reads «Datos actuales del cliente: Carla Ríos · sin celular». It is information, not an error: a phone not stored on the customer, an existing customer matched with other data, or a customer that changed after this order.
- **Editar cliente** modal: customer line on top as in [the flow](#flow) (customer and **Cambiar cliente**), then «Nombre» and «Celular» of this order, then «Datos de facturación» of the order as today; without a customer, the customer search and **Nuevo cliente** instead of the line, with «Nombre» and «Celular» still typeable (both paths, [flow](#flow) step 5). «Cliente» and «Datos de facturación» are separate headings: the line says who the customer is, the billing data say what the receipt carries (a DNI customer with RUC billing is the normal factura case). Picking a customer while the order has no billing data fills «Datos de facturación» with the customer's last billing data, visible before **Guardar**.
- Conflict on **Guardar** (changed «Celular» only): «Este celular ya es de Rosa Díaz.» under the field, with **Cambiar a Rosa Díaz**; nothing is saved until the seller corrects the field or chooses the switch.
- **Guardar** closes the modal and shows «Cliente guardado.» when the order stays with the same customer and «Pedido asignado a Rosa Díaz.» when it moved, both with the one mechanism the screen uses for web success notices, the success toast (founder rule), announced politely; if «Cliente guardado.» shows inline today, both move to the toast.
- Removing the customer stays as today: emptying «Nombre» and «Celular» unties the order (no **Quitar cliente** button in the modal), refused on an order the buyer confirmed.

**Mobile · order detail:** shows the same «Datos actuales del cliente: …» line under the customer, with the same rule, as information; no editing (corrections are made on the web).

## Identity rules

| Aspect | Behavior |
|---|---|
| What identifies a customer | First its document (type and number), then its phone. The name never identifies. |
| Document | One per customer, always personal: DNI, carné de extranjería or pasaporte, in one field with its type. Same formats as billing data. Two documents are the same when type and number match; letters compare without case. |
| RUC and factura | A RUC never identifies a customer and never renames one (founder, gate question 4). The RUC, razón social and fiscal address of a factura go only into the order's billing data (and so into the customer's last billing data). Carla (DNI 45678912) asking for a factura with RUC 20601234567 stays Carla. |
| Customer name | The buyer's name. A razón social never becomes a customer's name, from billing data or from autocomplete. |
| Phone | Canonical international format («+51977909427»). Search accepts it with or without +51 and with spaces. |
| Uniqueness | Within a business, at most one customer per document and one per phone. |
| Resolution with personal document D and phone P | 1. A customer has D → it is the customer. 2. Else a customer has P and no document → D is added to it (founder decision 5, without exception). 3. Else a customer has P with another document → a new customer with D and no phone. 4. Else → a new customer with D and P. |
| Resolution with phone P and no document | A customer has P → it is the customer. Else → a new customer with P. |
| Document and phone point to different customers | The document wins; the order goes to the document's customer. They are not merged: P stays with its customer and the document's customer keeps its own phone. |
| Which customer an order belongs to | Set once, the first time the buyer of an order without a customer is saved (resolution): checkout confirmation, a new sale with a typed **Nuevo cliente**, a sale from the installed app that sends only name and phone, a WhatsApp order whose buyer is saved, name and phone typed in **Editar cliente** of an order without a customer. A WhatsApp order still tied to its contact's empty customer counts as without a customer. After that only the seller changes it: pick, **Cambiar cliente**, **Cambiar a …**, emptying the customer. A checkout confirmation never moves an order that already has its customer. Resolution uses only the personal document and the phone, never a RUC. |
| What updates the customer | One rule for the customer's name, phone and document: a save writes only the buyer's own data. The checkout confirmation writes the name and phone as confirmed (the buyer is the source); the phone only when no other customer has it, otherwise the confirmation still succeeds and the seller sees «Datos actuales del cliente». **Editar cliente** writes only a field the seller changed, and a changed phone of another customer is refused. A customer without document takes the personal document confirmed at checkout when no other customer has it. Picking, «Completar cliente», and an existing customer matched at save (typed **Nuevo cliente** offline, installed app) write nothing into them. The last delivery address and last billing data are outside this rule and follow their own rows. |
| Correction vs switch (web Editar cliente) | Editing «Nombre» or «Celular» corrects the order and the same customer. A changed phone that belongs to another customer is refused with the switch offer; it never moves the order silently and never leaves a duplicate behind. **Cambiar cliente** and **Cambiar a …** switch without changing either customer. |
| Customer without phone picked | The order needs name and phone, so the seller adds them in «Completar cliente»; they stay on the order only, with no duplicate check. |
| Removing the customer | **Quitar cliente** in a new sale, or emptying «Nombre» and «Celular» in **Editar cliente** as today (unconfirmed order), unties the order: «Público general»; a WhatsApp order goes back to its chat contact's customer and «Cliente del chat de WhatsApp». The customer is kept. |
| Last delivery address | When an order of the customer gets a home delivery (by the seller or the buyer), its address and district become the customer's delivery address. Agency and store pickup do not change it. Never shown to the buyer. |
| Last billing data | When any order of the customer saves billing data (picked customers included), its document (personal or RUC), name or razón social and fiscal address become the customer's last billing data. They never change the customer's own document or name. |
| Billing in seller flows | The order's billing data stay its own, edited in «Datos de facturación» as today. Picking a customer fills them with the customer's last billing data when the order has none, visible on the card or modal. |
| Billing from the checkout | «Necesito factura» checked: the order's billing data become that RUC with the razón social and fiscal address on screen, or, with the fiscal address empty, the customer's last fiscal address for that same RUC (never shown to the buyer). Unchecked with a personal document: that document with the buyer's name and no fiscal address. Unchecked with the document empty: the order keeps the seller's billing data, except a seller's RUC, which is removed because the buyer unchecked the factura. In every case the customer is resolved by the personal document, or by phone without one. |
| WhatsApp order | Starts tied to the chat contact's customer, as today. When its buyer is saved: if the resolved customer is another one and the contact's customer has no document and no phone, the contact moves to the resolved customer so later chat orders go there; otherwise only the order moves. If none is found and the contact's customer has no document and no phone, that customer takes the data instead of creating another. |
| Who writes the customer | Only order saves (and later the Clientes screen). The WhatsApp contact never writes customer data. |
| Issued orders and receipts | A customer change never rewrites another order's copy nor an issued boleta or factura. |
| Latest wins | A field the seller changes in an older order's **Editar cliente** updates the customer. Accepted: the seller is correcting that customer. Saving an older order without changing «Nombre» or «Celular» never reverts the customer's newer data. |

## When something fails

| Situation | What the user sees | What they can do |
|---|---|---|
| Checkout confirmed | The payment step, as today. The customer is resolved (order without customer), updated or created in the same confirmation. | Pay. |
| Checkout: document or RUC with wrong format, or factura without razón social | Error next to the field; nothing is saved and the form keeps everything. | Correct and confirm again. |
| Checkout: lookup fails, times out or answers late | Nothing; a late answer is ignored if the buyer already typed in a field it would fill, changed the document or phone, or confirmed. | Type by hand. |
| Checkout: the typed phone belongs to another customer (document wins) | Buyer: nothing, so the page never reveals whose phone it is. Seller: «Datos actuales del cliente» on the order. | Seller corrects in Editar cliente if needed. |
| Checkout: confirmation not sent or in doubt | As today; repeating returns the existing result and never creates two customers. | Retry. |
| New sale: **Nuevo cliente** whose document or phone exists (online) | «Ya existe Carla Ríos con ese celular.» with **Usar Carla Ríos**. | Use that customer or correct the field. |
| New sale saved offline with a **Nuevo cliente** that exists at sync | The sale is tied to the existing customer, which is not changed; the synced sale shows that customer and «Datos actuales del cliente» with its data. | Correct on the web if needed. |
| Search fails | «No se pudo buscar. Revisa tu conexión.» with **Reintentar**; **Nuevo cliente** available. | Retry or create. |
| Sale save rejected (stock, total) | As today; the picked or new customer stays in the card. | Correct and save. |
| Web Editar cliente: changed phone of another customer | Refused under the field with **Cambiar a Rosa Díaz**. | Correct or switch. |
| Web Editar cliente saved | «Cliente guardado.» or «Pedido asignado a Rosa Díaz.» in the success toast. | — |
| Web Editar cliente not sent, in doubt, changed elsewhere, order cancelled | The existing texts of [Order view](../order-view.md). | As today. |

The customer is resolved inside the same save as the order: an order is never saved without its customer, and a customer is never created by a save that failed.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
|---|---|---|---|
| Seller of the business | Their business's customers in search results and on their orders: name, document, phone | Search, pick, create through a sale, correct or switch through an order | See or search another business's customers |
| Buyer with a pending checkout link | For an exact personal document: that customer's name and phone. For an exact phone: the name | Confirm with their data, which updates their customer | See addresses, a document from a phone, other customers, or anything once the order is confirmed or cancelled |
| MCP assistant | No customer document or address; phones only as last 3 digits, as today | — | — |

- The checkout lookup works only with an exact match and only while the checkout is pending. Risk closed: an old, confirmed or cancelled link cannot be used to read customers. Remaining risk: enumeration through one live link, closed by task 6j954XqVGgmV6mW3 (see [Out of this version](#out-of-this-version)).
- The lookup answers the same "no match" for a non-existent customer and for another business's customer.
- Write risk, accepted with the founder's scope (the buyer's correction stays on the customer): whoever holds a pending link can type a known DNI or phone and overwrite that customer's name, and its phone when free, once per pending link. Issued orders and receipts are not affected. Task 6j954XqVGgmV6mW3 limits how many tries a link gets; it is listed next to the read risk in the final pull request.

## Information that is kept

- **Customer (account data of the business):** document, phone, name, last delivery address, last billing data. Only the latest version; no history.
- **Order (what was agreed, copied):** buyer name and phone, billing data and delivery, as today, plus which customer it belongs to. They never change because the customer changes.
- **Shown current, not copied:** «Datos actuales del cliente».
- **Not kept:** searches, lookup results, the autocomplete note.
- **What existed:** current customers stay without data and fill on the next sale; current orders keep their customer link or none; nothing is converted. There are no businesses in production, so no transition is designed.

## Vocabulary

- **cliente:** a person who buys from the business, recognized by personal document or phone. Shown as «Cliente».
- **documento:** the customer's personal identity document (DNI, carné de extranjería, pasaporte). Shown as «Documento». A RUC is not a documento of the customer.
- **datos de facturación:** the order's billing data (personal document or RUC, name or razón social, fiscal address); prefilled from the customer's last billing data, kept on the order.
- **Necesito factura:** the checkout checkbox that asks the RUC, razón social and fiscal address for the order's billing data.
- **celular / teléfono:** the same data. The seller's screens say «Celular»; the checkout says «Teléfono», as today.
- **Nuevo cliente:** the only name of the action and form that adds a customer; **Usar cliente** confirms it; «Completar cliente» is the form for a customer missing a phone.
- **Público general:** an order without customer.
- **contacto:** the WhatsApp chat's person; not a customer, but points to one.

## Closed decisions

| Decision | Why |
|---|---|
| No RENIEC or document provider; the customer is what the buyer types | No cost per lookup. |
| Document first, phone as fallback, in search and creation | The document is stable; phones change. |
| Document optional at checkout | A sale without document must end as today. |
| One personal document field with its type (DNI, carné, pasaporte) | Reuses billing types and formats. |
| Phone match without document gets the document; document wins over phone; no merges | One buyer, one customer, without destroying data. |
| A RUC never identifies nor renames a customer; it goes only into the order's billing data, and the buyer is still asked for the optional personal document (founder, 12/12/2026) | A customer is a person; the factura's company is receipt data. |
| Addresses taken from the last order, never asked again | No address form for customers. |
| Autocomplete returns only name and phone; no address to the buyer | Limits what a link can reveal. |
| Customers never rewrite issued orders or receipts | Each keeps its own copy. |
| «Agregar cliente» becomes search-and-pick with create, on mobile and web | Typing a returning customer is the daily waste; same operation on both platforms. |
| Public rate limit is another task (6j954XqVGgmV6mW3) | Kept out of this scope; the exposure is recorded as a deferred risk. |
| An order's customer is set once and afterwards only the seller changes it; a save writes into the customer only the buyer's own data (name, phone, personal document), and **Editar cliente** only what the seller changed | No silent moves, no duplicates from typos and no newer data reverted. |
| The customer is resolved in the same save as the order, never in a separate step | Offline queue and in-doubt saves never create orphans or duplicates. |

## Acceptance criteria

1. Carla buys through a WhatsApp chat order, confirms it at checkout with +51 977 909 427 and no document; later the seller records a mobile sale picking «Carla Ríos» from the search: both orders are tied to one customer.
2. A checkout without document is confirmed with «Luis Paredes» and +51 911 222 333: the order ends as today and a customer with that phone and name exists.
3. A buyer types DNI 45678912 of an existing customer «Carla Ríos» with empty name and phone and leaves the field: both fill and the note appears; she changes the name to «Carla R. Ríos» and confirms: the customer's name is «Carla R. Ríos».
4. A buyer types DNI 45678912, already tied to «Carla Ríos», with name «Ana Torres» and phone +51 900 000 001: no new customer is created; the order goes to that customer and its name becomes «Ana Torres».
5. A customer with +51 977 909 427 and no document; a checkout arrives with that phone and DNI 45678912: the same customer now has DNI 45678912.
6. DNI 45678912 belongs to customer A and +51 977 909 427 to customer B; a checkout arrives with both: the order goes to A, B keeps its phone, A keeps its own phone, the buyer sees nothing different and the seller sees «Datos actuales del cliente» with A's phone on the order.
7. Carla is a customer with +51 977 909 427 and no document; a checkout on an order without a customer arrives with that phone, DNI 45678912 and «Necesito factura» with RUC 20601234567 «Comercial Kira S.A.C.»: the order goes to Carla, Carla now has DNI 45678912 and is still «Carla Ríos», and the order's billing data are that RUC with that razón social; no other customer is created.
8. A buyer checks «Necesito factura» and leaves «Razón social» empty: «Escribe la razón social.» and nothing is confirmed.
9. The seller entered billing RUC 20601234567 «Comercial Kira S.A.C.» with a fiscal address; the checkout opens with «Necesito factura» checked and those data; the buyer confirms without changes: they stay. On an order whose seller billing is DNI 45678912, a buyer empties «Documento» and confirms: the order keeps the seller's billing data and the customer is resolved by phone.
10. The seller searches «4567» in mobile **Nueva venta**, picks «Carla Ríos» and saves: the order shows her name and phone and is tied to her; the same search on the web new sale finds her too.
11. The seller searches «999888777», gets «No hay clientes…», taps **Nuevo cliente**: «Celular» shows 999 888 777; with name «Rosa Díaz» and **Usar cliente** the sale saves with a new customer.
12. Online, the seller types **Nuevo cliente** «Rosa Díaz» with Carla's phone: «Ya existe Carla Ríos con ese celular.» with **Usar Carla Ríos**.
13. Offline, the seller creates «Rosa Díaz» with Carla's phone and saves: at sync the sale is tied to Carla, Carla is still «Carla Ríos», and the sale shows «Datos actuales del cliente: Carla Ríos · +51 977 909 427».
14. On the web, the seller opens **Editar cliente** of an order of Carla (no document) and fixes her phone from +51 977 909 472 to +51 977 909 427, which nobody else has: «Cliente guardado.», the order stays with Carla and Carla's phone is corrected; no new customer exists.
15. The same correction to a phone that belongs to Rosa Díaz: «Este celular ya es de Rosa Díaz.» with **Cambiar a Rosa Díaz**; choosing it shows «Pedido asignado a Rosa Díaz.», and Carla keeps her data and her other orders.
16. A picked customer with last billing data RUC 20601234567 «Comercial Kira S.A.C.»: the card shows «Facturación: RUC 20601234567 · Comercial Kira S.A.C.» and the saved order shows the same billing data.
17. A WhatsApp chat order with an empty contact customer is confirmed at checkout with Carla's existing phone: the order goes to Carla, and the next order from that chat starts tied to Carla.
18. An order with an issued boleta for «Carla Ríos»; Carla later confirms another order as «Carla R. Ríos»: the first order and its boleta still say «Carla Ríos».
19. The seller of business A cannot find business B's customer by its DNI, and B's checkout link autocompletes nothing for A's customer.
20. A confirmed or cancelled checkout link autocompletes nothing.
21. A buyer types a phone of an existing customer with no document typed: only «Nombre» fills; the customer's document is not revealed.
22. The lookup answers after the buyer already typed «Nombre»: «Nombre» keeps what the buyer typed.
23. A customer's order gets a home delivery to «Av. Arequipa 123, Lince»: the customer's delivery address is that one; the checkout of their next order does not show it.
24. The installed mobile app that does not know about customers keeps creating sales with name and phone, and those are tied to a customer by phone.
25. **Quitar cliente** on an unconfirmed manual sale leaves it as «Público general» and the customer still exists with its other orders.
26. The seller picks «Carla Ríos» (DNI 45678912, last billing data RUC 20601234567) in a new sale and shares the link; the buyer keeps the RUC, changes «Nombre» to «Carla R. Ríos» and confirms: the order stays with Carla, its billing data are that RUC, Carla's name is «Carla R. Ríos» and her document is still DNI 45678912.
27. Carla's last billing data are RUC 20601234567 «Comercial Kira S.A.C.»; a buyer types DNI 45678912 at checkout: «Nombre» fills with «Carla Ríos», never with the razón social, and «Necesito factura» is not filled. In **Editar cliente** of a factura order of Carla the seller corrects the razón social only: «Cliente guardado.», no conflict, and Carla is still «Carla Ríos».
28. An October order of Carla holds +51 977 909 427; Carla later confirmed another order with +51 988 111 222; the seller adds billing data to the October order and saves: Carla keeps +51 988 111 222.

## Questions decided by the review gate

| Question | Answer | Who decided | Reason | Discarded alternatives |
|---|---|---|---|---|
| 1. Does the web get customer search-and-pick in this task? | (1) Yes: web new sale «Cliente» and **Editar cliente** get the same search and **Nuevo cliente**. | Both reviewers (UX and product) | Guide 2.6: daily seller operation on both platforms, same results; one way to choose a customer on the web. | (2) Web keeps typed fields and only ties the order at save. |
| 2. Does picking a customer prefill the delivery with the last address? | (1) No: the address stays on the customer for the Clientes screen. | Both reviewers | A prefilled delivery needs a district and a fresh quote, its own design; the recipient prefill already carries name and phone. | (2) Prefill «Domicilio» and re-quote. |
| 3. How is the public checkout lookup protected without a rate limit? | Exact match only, only while the checkout is pending, returning name and phone (closed decision 7); no limiter here. The enumeration (read) and overwrite (write) exposures are a deferred risk depending on task 6j954XqVGgmV6mW3, listed in the final pull request. | Coordinator, confirmed by both reviewers | The founder already decided it: decision 10 keeps the rate limit in its own task and decision 7 fixes the returned data. | A limiter on this lookup; returning a masked phone; releasing only after 6j954XqVGgmV6mW3. |
| 4. Does a RUC identify a customer (a RUC customer named by its razón social)? | No. A RUC never identifies nor renames a customer; RUC, razón social and fiscal address go only into the order's billing data. The customer's document is always personal (DNI, carné de extranjería, pasaporte), still asked (optional) when the buyer wants a factura, through a separate «Necesito factura». Founder decision 5 applies without exception: a personal document arriving for a phone-only customer without document is added to it. Autocomplete never puts a razón social into a customer's name. | Founder (Jorge, 12/12/2026; Todoist decision 4 and scope 1 updated) | A RUC customer turned phone-only person customers into companies on the main channel and made the same buyer land on different customers depending on the order (product gate r3 blocker). | The earlier gate answer «a RUC is its own customer, named by its razón social» (replaced); adding a RUC to a phone-only customer; asking only one document field with RUC as a type. |

## Deferred items with real risk

- Rate limit of the public checkout lookup and confirmation: existing task 6j954XqVGgmV6mW3. Until it ships, a pending link allows trying documents or phones one by one (read risk) and overwriting one customer's name, and its phone when free, per pending link (write risk). Listed in the final pull request.

## Open items and questions

No open questions.

Decided (confirmed by the review gate and the founder):
- The checkout asks «Documento (opcional)» first in «Tus datos» (DNI, carné de extranjería or pasaporte; DNI by default), with «Opcional. Para tu boleta y para completar tus datos.».
- A factura is asked through the checkbox «Necesito factura» with «RUC», «Razón social» (both required) and «Dirección fiscal (opcional)»; they go only into the order's billing data, no lookup runs on the RUC, and the personal document is still asked as optional.
- A RUC never identifies nor renames a customer; there are no RUC customers and a razón social never becomes a customer's name.
- Autocomplete fills only empty «Nombre» and «Teléfono», never overwrites seller prefill or buyer typing, never fills a razón social; the lookup runs on leaving the document or phone with a valid format, the phone lookup only with the document empty.
- Two documents are the same when type and number match.
- A personal document arriving for a customer that has the phone and no document is added to it (founder decision 5, no exception).
- Document of one customer and phone of another: the order goes to the document's customer and the phone is not moved; the seller sees «Datos actuales del cliente» on the order, the buyer sees nothing.
- A new document with a phone owned by a customer with another document creates a customer with the document and no phone.
- An order's customer is set once, when the buyer of an order without a customer (or with only its contact's empty customer) is first saved; afterwards only the seller changes it. A checkout confirmation never moves an order that already has its customer.
- A save writes into the customer only the buyer's own name, phone and personal document (checkout as confirmed, phone only when free; **Editar cliente** only changed fields). Picking, «Completar cliente» and a customer matched at save write nothing into them. The last delivery address and last billing data follow their own rows for every order of the customer.
- **Editar cliente** shows the customer as a line with **Cambiar cliente**, then «Nombre» and «Celular» of the order (opened with the order's copy), then «Datos de facturación», the only document input; the customer's document is not edited there (Clientes screen). Without a customer, picking and typing name and phone are both valid.
- A changed «Celular» of another customer is refused with **Cambiar a …**; switching keeps the typed fields as the order's copy and changes neither customer.
- «Cliente guardado.» and «Pedido asignado a …» use the one success mechanism of the web screen, the success toast, announced politely.
- Removing the customer in **Editar cliente** stays as today: emptying «Nombre» and «Celular».
- The saved order shows «Datos actuales del cliente» as information when the customer's current name or phone differ from the order's copy, on web and mobile; an empty phone reads «sin celular»; it is the only outcome notice.
- At checkout, «Necesito factura» unchecked with the document empty keeps the seller's billing data, except a seller's RUC, which is removed.
- The write risk of a pending link is accepted and listed with the read risk.
- **Quitar cliente** unties the order; a WhatsApp order goes back to its contact's customer.
- A WhatsApp contact whose customer is empty moves to the customer identified at checkout; empty customers are not deleted or merged.
- A new customer is created when the sale is saved (also from the offline queue), not on **Usar cliente**; online, **Usar cliente** warns when the document or phone already exists.
- Search by document or phone prefix (with or without +51), from 3 characters (with «Escribe al menos 3 caracteres.» below that), 250 ms after typing, up to 20 results (initial values).
- A picked customer without phone opens «Completar cliente»; what it takes stays on the order only.
