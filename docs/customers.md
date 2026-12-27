# Customers

A `Customer` is a person who buys from a company, recognized by a personal identity document or, without one, by phone. Every order that has a buyer is tied to one customer of its company, created automatically the first time. The seller picks an existing customer by document or phone on web and mobile instead of typing it, and a returning buyer gets their data filled in at checkout. Reason: a returning buyer retyped everything in every checkout and the seller could not tell that the person had already bought.

Sources of truth:

- Domain rules: `apps/core/src/features/customers/domain/` (`customer.ts`, `resolution.ts`, `customer-updates.ts`).
- Persistence: `apps/core/prisma/schema.prisma` (`Customer`, `Order.customerId`, `Contact.customerId`).
- JSON contracts: `shared/contracts/customers.ts`, `shared/contracts/orders.ts`, `shared/contracts/order-checkout.ts`.
- Screens: [Checkout](checkout.md#buyer-and-recipient) for the buyer, [Order view](order-view.md#cliente) for the web seller, [Orders](orders.md#mobile-sales-flow) for mobile, [Clientes section](#clientes-section-web) for the web list, detail and edit.
- Section contracts: `shared/contracts/customers.ts` (list, detail, edit) and `shared/contracts/orders.ts` (the customer's orders page).

## Scope

- A customer per company has: a personal document (DNI, carné de extranjería or pasaporte, with its number), a phone in canonical international format, a name, the last home delivery address and the last billing data. Within one company there are never two customers with the same document nor two with the same phone.
- No lookup in RENIEC, SUNAT or any document provider: the customer is what the buyer or seller typed. Reason: no cost per lookup.
- Not kept: several addresses, tags, segments, email, notes, extra fields, history of earlier versions.
- A RUC never identifies nor names a customer. The RUC, razón social and fiscal address of a factura are only the order's billing data (and so the customer's last billing data). Reason: a customer is a person; the factura's company is receipt data, and a RUC customer would turn phone-only buyers on the main channel into companies and land the same buyer on different customers depending on the order. A razón social never becomes a customer's name, from billing data or from autocomplete.
- The sale's customer picker searches by document or phone only, not by name. Reason: the new name search belongs to the [Clientes section](#clientes-section-web), and the picker ships on web and in the mobile sheet with its texts.
- Prefilling a new sale's delivery from the customer's last address is not offered. Reason: it needs a district and a fresh quote, its own design. The address stays on the customer for later screens.
- The agency recipient's document does not follow the buyer's document.
- Mobile does not edit a saved order's customer; corrections are made on the web. The mobile order detail shows the customer's current data as information. The Clientes section is web only for now; the mobile screen will reuse its list order, search, detail content, edit rules and texts.
- Existing duplicated customers (one empty customer per WhatsApp contact) are not merged and nothing is converted. They fill when the buyer buys again.

## Identity rules

| Aspect | Rule |
| --- | --- |
| What identifies a customer | First its document (type and number), then its phone. The name never identifies. |
| Document | One per customer, always personal: `national_id`, `foreign_id` or `passport`, in one field with its type. Number stored without spaces and in uppercase; two documents are the same when type and number match, letters compared without case. Formats are the billing ones (DNI 8 digits; carné and pasaporte letters or digits, up to 12), checked by the same shared function; a RUC (`tax_id`) is rejected as a customer document. |
| Phone | Canonical international format («+51977909427»). Search accepts it with or without the dial code and with spaces. |
| Uniqueness | At most one customer per document and one per phone in a company, enforced by unique indexes. Nulls never collide. |
| Name | The buyer's name. Never a razón social. |

### Resolution

With personal document D and phone P, the first rule that applies:

1. A customer has D → it is the customer.
2. A customer has P and no document → D is added to it (without exception). Reason: one buyer, one customer.
3. A customer has P with another document → a new customer with D and no phone.
4. Otherwise → a new customer with D and P.

With phone P and no document: a customer has P → it is the customer; otherwise a new customer with P. When the order's current customer is an empty WhatsApp-contact customer (no document, no phone) and nothing matches, that customer is filled instead of creating another.

- Document and phone pointing to different customers: the document wins. They are not merged: P stays with its customer and the document's customer keeps its own phone. Reason: one buyer, one customer, without destroying data.
- Resolution uses only the personal document and the phone, never a RUC.
- Customers are never merged. Merging is out of scope.

### When an order gets its customer

- Resolution runs once, when the buyer of an order without a customer is first saved: the checkout confirmation, a new sale with a typed **Nuevo cliente**, a sale from an installed app that sends only name and phone, a WhatsApp order whose buyer is saved, and name and phone typed in **Editar cliente** of an order without a customer. A WhatsApp order still tied to its contact's empty customer counts as without a customer.
- After that only the seller changes it: pick, **Cambiar cliente**, **Cambiar a …**, or emptying the customer. A checkout confirmation never moves an order that already has its customer (picked by the seller, typed at save, or a known WhatsApp contact). Reason: no silent moves.
- The customer is resolved in the same transaction as the order: an order is never saved without its customer, and a customer is never created by a save that failed. Reason: the offline queue and in-doubt saves never leave orphans or duplicates; retrying an in-doubt creation returns the saved order before any resolution.
- Picking a customer, **Completar cliente** and a customer matched at save write nothing into the customer's name or phone. Picking while the order has no billing data copies the customer's last billing data into the order, visible before saving.
- Document and phone are the buyer's own data: only order saves and the [Clientes section](#clientes-section-web) edit write them. The WhatsApp contact never writes customer data.

### What updates a customer

One rule for the customer's name, phone and document: a save writes only the buyer's own data.

- **Checkout confirmation:** writes the name and phone as confirmed (the buyer is the source). The phone only when no other customer has it; otherwise the confirmation still succeeds and the seller sees «Datos actuales del cliente». A customer without a document takes the personal document confirmed when no other customer has it.
- **Editar cliente** (web): writes only a field the seller changed against the order's copy; a changed phone that belongs to another customer is refused (see [Order view · Cliente](order-view.md#cliente)). Saving without changing «Nombre» or «Celular» never reverts a customer's newer data. A field the seller changes in an older order updates the customer: the seller is correcting that customer.
- **Last delivery address:** when an order of the customer gets a home delivery (set by the seller or the buyer), its district and address become the customer's. Agency and store pickup do not change it. It is never shown to the buyer. A plain re-save of an order records only the part it wrote, so re-saving an old delivery never rewrites the customer's billing.
- **Last billing data:** when an order of the customer saves billing data (picked customers included), its document (personal or RUC), name or razón social and fiscal address become the customer's last billing data. It never changes the customer's own document or name. The only other writer is the section's edit, which makes it follow a correction of the customer's own document or name ([rule](#editing-a-customer)).
- **Pago favorito:** one of the company's payment methods that the seller chooses for the customer in the order's **Editar cliente** (web only; not shown to the buyer, not in mobile, not in the Clientes section). It opens with the customer's own value, a picked customer brings theirs, and **Nuevo cliente** starts without one. Only a changed choice is sent, and it goes on the customer the order belongs to after the save; «Sin pago favorito» removes it. A method deleted since reads as none and stays stored until the seller picks another; choosing one deleted meanwhile refuses the save with «Ese medio de pago ya no existe. Elige otro y guarda de nuevo.». It changes nothing on the order nor its payments. A private design's checkout may also set it, once, for a customer without one ([Checkout · Private design](checkout.md#private-design)).
- **Editar datos del cliente** (section): writes only the name, phone and document the seller changed, and can remove the phone or the document ([rules](#editing-a-customer)).
- A customer change never rewrites another order's copy nor an issued boleta or factura: each order keeps its own copy of the buyer, billing and delivery.

### WhatsApp contact

- A chat order starts tied to the contact's customer and, when that customer has both a name and a phone, with them copied as its buyer data (for example «Carla Ríos · +51 988 111 222»). Name and phone go both or neither: when the customer has a name and no phone (the Clientes section can remove a phone), is the contact's empty customer, or the contact has no customer, nothing is copied and the order keeps empty buyer data tied to the contact. Reason: a half copy would leave an order whose **Editar cliente** refuses every save («Completa nombre y celular, o deja ambos vacíos.») until the seller invents a phone or deletes the name (rejected: copying only the name, and relaxing the both-or-neither rule). The copy is taken when a new chat order is built, also after a closed one, inside the contact lock and the order transaction; later changes to the customer never rewrite it and show as «Datos actuales del cliente».
- The contact's number and username are contact data, not customer data: they never create, fill or match a customer, never go into the order's buyer data and never make a contact selectable (a contact with a synced number stays excluded from customer search and direct buyer selection, as every LID contact is). Two contacts with the same number stay two contacts. When its buyer is saved and the resolved customer is another one, and the contact's customer has no document and no phone, the contact moves to the resolved customer so later chat orders go there; otherwise only the order moves.
- Emptying the customer of a chat order ties it back to its contact's customer. The customer is kept in every case; empty customers are not deleted or merged.

### Removing the customer

**Quitar cliente** in a new sale, or emptying «Nombre» and «Celular» in **Editar cliente** (refused on an order the buyer confirmed), unties the order: «Público general», or for a WhatsApp order «Cliente del chat de WhatsApp». The customer is kept with its other orders.

## Checkout (buyer)

- «Tus datos» asks first «Documento (opcional)» with a type selector (**DNI** by default, **Carné de extranjería**, **Pasaporte**), «Número» and the helper «Para tu boleta y para completar tus datos.»; then «Nombre», «Celular», the checkbox «Necesito factura» and «Otra persona recibe el pedido». Reason: the document is what finds the customer, and the helper says why it is asked. The document is optional so a sale without one ends as it always did.
- «Necesito factura» shows «RUC» and «Razón social» (both required) and «Dirección fiscal (opcional)». They go only into the order's billing data. No lookup runs on the RUC, nothing is filled from it, and «Documento» stays the buyer's personal document.
- **Prefill from the seller's billing data on the order:** a personal document goes to «Documento»; a RUC checks «Necesito factura» with its RUC, razón social and fiscal address. The customer lookup never fills an address, a RUC or a razón social.
- **Lookup:** on leaving «Documento» with a valid format, Yoyos looks for a customer of the company with that document and fills «Nombre» and «Celular» only where they are empty. With «Documento» empty, on leaving «Celular» with a valid number it fills only an empty «Nombre» from the customer with that phone. A document typed that matched nobody means no phone lookup, so the same phone never fills differently depending on an unknown document. It never overwrites what the seller prefilled or the buyer typed; a late answer is ignored if the buyer already typed in a field it would fill, changed the document or phone, or confirmed.
- While it runs, «Buscando tus datos…» is announced to screen readers only and **Confirmar pedido** stays enabled. Filled fields show no note: the data simply appears and the buyer can correct it. Reason: a note about a previous purchase read oddly to the buyer. If the lookup fails, nothing is filled and nothing is shown.
- **Format errors** show on leaving the field and on confirming, next to the number: «El DNI tiene 8 dígitos.», «El RUC tiene 11 dígitos y empieza con 1 o 2.» (also for an empty RUC with «Necesito factura» checked) and «Usa solo letras y números, hasta 12.» (carné and pasaporte). With «Necesito factura» and an empty razón social: «Escribe la razón social.». The form keeps everything typed and nothing is saved.
- **Order billing on confirming:**
  - «Necesito factura» checked: that RUC with the razón social and fiscal address on screen, or, with the fiscal address empty, the customer's last fiscal address for that same RUC (never shown to the buyer).
  - Unchecked with a personal document: that document with the buyer's name and no fiscal address.
  - Unchecked with the document empty: the order keeps the seller's billing data, except a seller's RUC, which is removed because the buyer unchecked the factura.
  - In a [private design](checkout.md#private-design) that does not ask for the factura: a seller's RUC stays as it is; without one, the rules above apply.
  - In every case the customer is resolved by the personal document, or by phone without one.
- The confirmed order's «Datos del comprador» keeps its [label/value list](checkout.md#what-buyers-see) (name, phone, delivery); the document is not shown in the payment step. The buyer copy of the order keeps `{ name, phone, contactId }`, without the document.
- The no-JavaScript form accepts the optional document and invoice fields; the lookup is a JavaScript-only enhancement. Fields missing in the body (a page opened before the feature) are read as no document and no invoice.

## Customer search and Nuevo cliente

Same behavior in the mobile «Cliente» sheet, the web new sale **Editar cliente** and the web **Cambiar cliente**.

- Field «Buscar por documento o celular», focused on open. Search starts at 3 characters, 250 ms after the last keystroke; a new search aborts the previous one and only the latest result shows. Up to 20 results, most recently updated first.
- Matching: the typed characters match the start of the document number or the start of the phone, without country code or with it («977» and «+51977» find +51 977 909 427; «4567» finds DNI 45678912). Spaces are ignored. Customers without a name (empty contact customers) never appear.
- Each result: the name, then «DNI 45678912 · +51 977 909 427» with only what the customer has. Mobile rows are at least 48 dp; each row's accessible name is «Carla Ríos, DNI 45678912, celular +51 977 909 427». Tap or Enter picks it. On web the results float under the field, as wide as it, in a popup of about five rows that scrolls on its own and sits over the dialog without moving it; ↓ ↑ move through them (the active row stays in view), Enter picks and Esc closes only the results, keeping the text and the dialog. **Nuevo cliente** is a text action with a plus sign under the state message.
- States, announced politely:
  - nothing typed: «Busca por documento o celular.» with **Nuevo cliente**;
  - 1 or 2 characters: «Escribe al menos 3 caracteres.»;
  - searching: «Buscando…» keeping previous results;
  - no results: «No hay clientes con «4567». Busca por documento o celular.» with **Nuevo cliente**;
  - error: «No se pudo buscar. Revisa tu conexión.» with **Reintentar** and **Nuevo cliente**;
  - 20 results: under the list (on web, the popup's last line), «Mostrando los primeros 20. Escribe más para afinar.»;
  - the company has no customers: «Todavía no tienes clientes. Se crean solos con cada venta.» with **Nuevo cliente**.
- **Nuevo cliente** form (same fields on mobile and web): «Nombre» (required), «Celular» (country selector, Peru by default, required), «Documento (opcional)» with type and «Número». What was typed in the search goes to «Número» as DNI when it is a valid 8-digit DNI, to «Celular» when it is a valid phone for the selected country, else nowhere.
- **Usar cliente** validates in place. When online it checks whether a customer already has that document or phone: «Ya existe Carla Ríos con ese celular.» (or «…con ese documento.») with **Usar Carla Ríos**; the typed data are discarded only if the seller chooses it. **Volver a buscar** returns to the search keeping the form. When the check fails or the app is offline it is skipped. Otherwise it returns to the sale; the customer is created when the sale is saved (also from the offline queue), not on **Usar cliente**. If it exists by then, the sale is tied to the existing customer, which is not changed, and the order shows «Datos actuales del cliente».
- A picked customer without a phone opens the same form titled «Completar cliente» with its name and document filled. The name and phone go to this order only: the customer is not changed, there is no duplicate check and no switch offer. The customer gets its phone later from its own checkout confirmation.
- A picked customer saved offline is queued with its id; if it no longer exists at sync, the sale is rejected permanently and shown in the pending review like other rejections.

## Seller screens

- **Mobile «Cliente · opcional» card** (new sale and pending-sale review): without a customer, **Agregar cliente** and «Sin cliente: la venta queda como Público general.». With one: «Carla Ríos · +51 977 909 427», a second line with the document («DNI 45678912») and, when the order will take billing data, «Facturación: RUC 20601234567 · Comercial Kira S.A.C.»; a new customer not yet saved shows «Nuevo cliente» as the second line. Tapping opens the sheet with the customer on top, **Cambiar cliente** and **Quitar cliente**. Closing the sheet discards only what is in it. The recipient prefill follows the customer while it is empty or equal to the previous customer. The pending-queue row shows the typed customer name; once synced, the sale shows the customer it was tied to.
- **[In-store sale](cash-register.md#sale-screen):** «Público general» and **Agregar cliente**, with the same search and **Nuevo cliente**.
- **Web new sale «Cliente» card** is the saved order's card (name or «Público general», phone, document or «Nuevo cliente», «Facturación»); its **Editar** opens **Editar cliente** with the search, **Nuevo cliente** and **Quitar cliente**, which edits only the sale being built. A WhatsApp order keeps its mark and offers no **Quitar cliente**; without a customer it shows «Cliente del chat de WhatsApp. Busca o agrega su cliente si lo conoces.». See [Order view](order-view.md#cliente-new-sale).
- **Saved order «Cliente» section** (web and mobile detail): when the customer's current name or phone differ from the order's copy, it adds «Datos actuales del cliente: Carla R. Ríos · +51 988 111 222» (a customer without phone reads «… · sin celular»). It is information, not an error: a phone not stored on the customer, an existing customer matched with other data, or a customer that changed after this order. It is the only notice of a customer outcome.
- **Editar cliente** and its conflict rules: [Order view · Cliente](order-view.md#cliente).
- Installed mobile apps that do not know customers keep creating sales with name and phone; those are tied to a customer by phone. The order aggregate JSON read by installed apps carries no customer key; current customer data is read through `GET /api/orders/:id/customer`. Reason: the aggregate is a strict contract parsed by installed apps, and an unknown key would break them.

## Security and privacy

| Actor | Can see | Cannot |
| --- | --- | --- |
| Seller of the company | Their company's customers in search and on their orders: name, document, phone | See or search another company's customers |
| Buyer with a pending checkout link | For an exact personal document: that customer's name and phone. For an exact phone: the name | See addresses, a document from a phone, other customers, or anything once the order is confirmed or cancelled |
| MCP assistant | No customer document or address; phones only as last 3 digits | — |

- The checkout lookup works only with an exact match and only while the checkout is pending. A non-existent customer, another company's customer, a confirmed or cancelled order and a failure all answer the same «no match». Reason: an old link cannot be used to read customers, and the page never reveals whose phone it is.
- Known exposure: the public checkout routes have no rate limit. Someone holding a pending link can try documents or phones one by one and read the name and phone of that company's customers, and can overwrite one customer's name (and its phone when free) once per pending link. Issued orders and receipts are not affected. The limit belongs to the public routes as a whole, not to this lookup.
- A confirmation where the typed phone belongs to another customer (the document wins) shows the buyer nothing different. The seller sees «Datos actuales del cliente».
- The sale picker's customer searches use `POST` so documents and phones stay out of URLs and access logs. The Clientes section's search is the exception: it lives in the address, as in «Ventas» (which already holds names and phones), because the section is behind sign-in. The application logger redacts `url`, `originalUrl` and `referer`, and New Relic excludes `request.*` and `url.*`.
- Company isolation is the only protection of the section: a customer of another company answers as non-existent.

## Architecture and concurrency

- **Ownership:** the `customers` feature (`apps/core/src/features/customers/`) owns the customer's data, identity rules and writes, exposed from `customers/composition.ts` (no barrel). `orders` calls those capabilities inside its own transaction. `contacts` keeps only `Contact.customerId` and exposes the contact move from `contacts/composition.ts`. Everything is synchronous; there are no events or jobs.
- **Storage:** columns on `Customer` (`documentType`, `documentNumber`, `name`, `phone`, `lastDelivery`, `lastBilling`, `favoritePaymentMethodId`, `updatedAt`) with CHECK constraints and unique indexes `(companyId, documentType, documentNumber)` and `(companyId, phone)`. Stored JSON (`lastDelivery`, `lastBilling`) is parsed on read; an invalid one reads as empty and is logged, an invalid identity column fails the read. `Order.customerId` is set for every order with a customer.
- **Identity lock:** every identity write takes a per-company transaction advisory lock (`pg_advisory_xact_lock` on `customer_identity:<companyId>`), once per transaction, after the flow's own validations and right before the writes, so failed confirmations and edits never queue on it. The lock wait is bounded to 2000 ms, which becomes `PERSISTENCE_UNAVAILABLE`; each flow keeps its own statement limit. Lock order: contact → order → identity, matching chat message handling. Unique indexes are the backstop. Reason: two checkouts with the same new DNI must never both insert. Writing the last delivery or billing touches no unique field and takes no identity lock.
- **Editar cliente intents:** the customer part of an edit carries an optional target. Absent: correct the current customer (or resolve, on an order without one) from the changed name and phone. `existing`: pick, **Cambiar cliente** or **Cambiar a …**, writing no customer identity. `new`: **Nuevo cliente**, resolving the typed name, phone and document as a new sale does and never writing into the current customer. The customer revision includes the order's customer, and a `new` target is never counted as already applied, so a stale correction never lands on a customer the order was moved from, and an assign whose fields equal the copy is never dropped. A changed phone owned by another customer fails with `PHONE_BELONGS_TO_OTHER_CUSTOMER` (409, with that customer's id and name); a missing picked customer answers `CUSTOMER_NOT_FOUND` (422, also on order creation).
- **Pago favorito:** `Customer.favoritePaymentMethodId` references `CompanyPaymentMethod` through the composite `(companyId, id)` key, so it never points to another company's method; the soft-deleted methods stay referenceable. The customer part of an edit carries an optional `favoritePaymentMethodId` (absent: unchanged, `null`: none). `editOrder` writes it in its transaction on the customer the order belongs to after the customer link, with a conditional `UPDATE` that runs only when the value differs and no identity lock (no unique field). It is not part of the order revision. A new value must be a current method of the company, otherwise `PAYMENT_METHOD_NOT_FOUND` refuses the whole edit. A save where only it changed answers `applied: ["customer"]` and logs `customer_favorite_payment_method_set`. The detail loader, `GET /api/orders/:id/customer?include=favorite` and `POST /api/customers/search?include=favorite` return it; both endpoints leave it out without `include`, because installed mobile apps parse those answers strictly.
- **Search cost (picker):** search is `starts_with` on document and phone, scoped by company, with no dedicated index. Reason: the scan is bounded by the company, and `starts_with` is leakproof, so a later `COLLATE "C"` index stays usable under forced RLS (`LIKE` is not). Trigger for the index: search p95 above 150 ms. There is no `Order(companyId, customerId)` index until something reads orders by customer.
- **Observability:** customer events are logged by the orders use cases, where the outcome is known (`customer_resolved`, `customer_identity_updated`, `customer_checkout_phone_taken`, `order_customer_phone_conflict`, `order_customer_assigned`, `customer_contact_moved`, `checkout_customer_lookup`), with the infrastructure logging only its own failures (`customer_identity_lock_timeout`, `customer_stored_data_invalid`, `customer_identity_conflict`). Checkout and lookup events log `orderNumber`, never `orderId`, because the id is the checkout's credential. Names, phones, document numbers, search text, billing and addresses are never logged; the logger redacts `document`, `documentNumber`, `taxId`, `billing`, `lastBilling`, `lastDelivery`, `invoice` and `q`, so new logs name a document number only under `documentNumber`.
- **Country rule:** domain and contracts say «personal document», «tax identifier» and «dial code»; the Peru formats stay in `shared/orders-billing.ts`, reused by customer documents, and the dial code reaches search through composition from the company's country. No new country literal is added to web or mobile.

## Clientes section (web)

The seller finds a customer by name, document or the last digits of the phone, sees their data and every order they placed, and corrects their data in one place. Reason: a buyer writes from an unsaved number («...4567») and the seller needs to know who it is and what they bought before answering; before, the only place to fix a misspelled name or a changed number was inside one order. Every signed-in user of the company has the same access (core web has no roles). Web only; the mobile screen is pending and will reuse these rules and texts, adding only its own presentation («Cargar más» instead of numbered pages).

Not offered:

- Deleting customers (a customer created by mistake is corrected) and merging duplicates (a conflict only names the other customer).
- Export, segments, tags, campaigns, notes, email.
- Totals per customer, and sorting or filtering by anything other than most recent order. Trigger: a seller asks to find their best buyers.
- Creating a customer from the section: customers are created by sales and **Nuevo cliente** stays in the sale. Trigger: a seller wants to register a buyer before the first sale.
- Editing the last delivery address and last billing data directly: the next order rewrites them and the order's billing is corrected in its own **Editar cliente**. Trigger: a seller needs to fix a RUC before the next order.
- A document typed with its type label («DNI 45678912») is not recognized; the search matches the number only.

### List

Menu entry «Clientes» right after «Ventas», marked current on the list and the detail. Browser tab «Clientes».

- Title «Clientes» with the counter of matching customers (under 3 characters typed it is the company's total of named customers). One search field, «Buscar por nombre, documento o celular» as placeholder and accessible name (narrow screens: «Buscar por nombre, documento o cel.»), no visible label; at most 120 characters.
- Columns: «Cliente» (the name, the row's only link), «Documento» («DNI 45678912», «CE 001234567», «Pasaporte X1234567»; «—» muted without one), «Celular» («+51 977 909 427»; «—» muted), «Último pedido» (date in Lima time, «11 dic · 3:05 p. m.», year only when it is not the current one; «Sin pedidos» muted). In a container narrower than 48rem each customer is a block: name, then «DNI 45678912 · +51 977 909 427» with only what it has, then the last order date.
- 20 per page with numbered pages, as in «Ventas». Search and page live in the address (back, reload and shared links keep them); changing the search returns to page 1. Search and pagination happen on the server, because the list grows with every sale. Search starts at 3 characters, 250 ms after the last keystroke; only the latest answer updates the list.
- States: loading shows the list skeleton and a new search keeps the previous rows until the new ones arrive; a company without customers shows «Todavía no tienes clientes. Se crean solos con cada venta.» with **Ir a ventas**; 1 or 2 characters keep the list unfiltered with «Escribe al menos 3 caracteres.» under the field; no matches shows «No hay clientes con «4567».» with **Ver todos los clientes** (clears the search); a load error shows «No se pudieron cargar los clientes.» with **Reintentar**, keeping the search. A hand-typed address with a search over 120 characters shows the no-matches state, never a load error that **Reintentar** cannot fix.

| Rule | Behavior |
| --- | --- |
| Who appears | Every customer of the company that has a name. Empty WhatsApp-contact customers (no name, no document, no phone) never appear, as in the picker. A named customer whose orders all moved to another customer appears with «Sin pedidos». |
| Order | By the creation date of the customer's most recent order, of any status (cancelled included), newest first; customers without orders last, most recently updated first; ties by name. Computed in the query, not stored. |
| Search: name | The text contained anywhere in the name, ignoring case and accents: «rios» and «carla r» find «Carla Ríos». |
| Search: document | The text matches the start of the document number, spaces ignored, letters without case. A RUC in billing data is not searched. |
| Search: phone | The digits contained anywhere in the phone, ignoring spaces, «+» and dashes: «4567» finds +51 977 904 567; «+51977909» finds +51 977 909 427. |
| Search: combination | One field; a customer matches when its name, document or phone matches. Reason: the seller often has only the last four digits. |

The list's search cost is bounded by the company, so it has no search index. Trigger: list p95 above 300 ms in a company. The p95 check decides between a trigram index (when the search predicates dominate) and a stored last-order date on `Customer` (when computing and sorting it dominates, which a trigram index does not help). Reason for the order index: `Order(companyId, customerId, createdAt DESC, id)` serves the last-order date and the detail's orders.

### Detail

Menu → Clientes → the customer. The page title is the customer's current name, browser tab «Nombre · Clientes», breadcrumb «Kira Store › Clientes › Carla Ríos».

- «Clientes» in the breadcrumb returns to the list as the seller left it (search and page) when they arrived from the list in this tab; otherwise (**Ver cliente**, **Ver Rosa Díaz**, a shared link, a new tab) it opens page 1 without search. The list address travels in the router's location state, so a reload and paging through «Pedidos» keep the return. Reason: a reload keeping it costs nothing, while detecting reloads adds complexity for no seller value.
- «Datos» card with **Editar**: «Nombre»; «Documento» («Sin documento» muted); «Celular» as a `tel:` link («Sin celular»); «Dirección de entrega» (street over district, province, department; «Sin dirección de entrega»; helper «La última usada en un pedido con entrega a domicilio.»); «Datos de facturación» («RUC 20601234567» over the razón social and fiscal address, or «DNI 45678912» over the name for a boleta; «Sin datos de facturación»; helper «Los últimos usados en un pedido.»). Address and billing data are read-only. Reason: the next order rewrites them and nothing reuses the delivery address.
- «Pedidos» card with the count in the title («Pedidos · 7»): every order tied to the customer, whatever its source (WhatsApp, catalog, registered by the seller) and status, newest first, 20 per page, the page in the address. Columns «Pedido» (number, the row's only link to the order view, with the creation date under it), «Pago», «Entrega» (same badges and completed/cancelled treatment as «Ventas») and «Total»; under 48rem each order is a block as in «Ventas». An order moved to another customer appears only under that customer. Empty: «Este cliente todavía no tiene pedidos.».
- Failures: if the orders fail to load while the customer loaded, «Datos» shows normally and «Pedidos» shows «No se pudieron cargar los pedidos.» with **Reintentar**; if the customer cannot be read, «No se pudo cargar el cliente.» with **Reintentar** and **Volver a clientes**.
- A malformed id, a missing customer, another company's customer and a customer without name answer the same page «Este cliente no existe.» with **Volver a clientes** (404), so it never reveals which exist.
- Dates in Lima time, as in «Ventas».

### Editing a customer

**Editar** opens «Editar datos del cliente» with the customer's current «Nombre» (required), «Celular» (country selector, Peru by default) and «Documento» (type **DNI**, **Carné de extranjería**, **Pasaporte**, and «Número»): the **Nuevo cliente** fields, components and messages, except that «Celular» may stay empty when there is a document. A helper says «Los pedidos y comprobantes ya emitidos conservan los datos con los que se hicieron.» in plain text. **Guardar** shows «Guardando…» and is disabled while saving; success closes the dialog with the toast «Cliente guardado.». **Cancelar**, Esc and the close icon discard changes without asking. Below 640 px **Guardar** goes above **Cancelar**. Each error sits under its field, tied to it and announced; on a refused save focus moves to the first field with an error; closing returns focus to **Editar**.

| Rule | Behavior |
| --- | --- |
| What it writes | Only the fields the seller changed, into the customer. Reason: the same rule as every other writer. |
| Identity | «Nombre» required, 1 to 120 characters after trimming; longer: «El nombre admite hasta 120 caracteres.». An invalid phone: «Escribe un celular válido con su código de país.». Both texts are the **Nuevo cliente** ones, kept for consistency. Document and phone are optional but not both empty («Escribe el documento o el celular.», refused before taking any lock). Document formats are the billing ones (DNI 8 digits; carné and pasaporte 1 to 12 letters or digits: «El DNI tiene 8 dígitos.», «Usa solo letras y números, hasta 12.»). A RUC is never a customer document and is not offered. |
| Removing a document or phone | Emptying it removes it from the customer when the other remains; the freed value can later be taken by another customer. |
| Conflicts | A document or phone that belongs to another customer of the company is refused under its field («Este celular ya es de Rosa Díaz.» / «Este documento ya es de Rosa Díaz.») with **Ver Rosa Díaz**, whose accessible name adds «(se abre en otra pestaña)»; it opens her detail in a new tab and the dialog keeps what was typed. Phone and document conflicts come in one answer so both fields show their message. Nothing is saved and customers are never merged. |
| Changed meanwhile | If the customer's name, phone or document changed after the dialog opened (a checkout confirmation, an order's **Editar cliente**, another tab), the save is refused with «Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.» and the dialog shows the current data. A save that only rewrites the last delivery or last billing does not count, because the dialog does not show them. Nothing is overwritten silently. |
| Last billing data follows | When the customer's last billing is a boleta with the customer's own document (same type and number as before the save), it follows part by part and keeps its fiscal address: a changed document replaces its document; a changed name replaces its name only when its name was the customer's name before the save; emptying the document removes that last billing data. A part not changed stays, so a full name used on earlier boletas («Carla María Ríos Pérez») survives a DNI-only correction. A last billing with a RUC or another person's document never changes. Reason: a corrected DNI must not come back in the next boleta, and a longer legal name is not lost. |
| What does not change | Every order keeps its own copy of the buyer, billing data and delivery recipient; issued boletas and facturas keep theirs; the last delivery address and the WhatsApp contact do not change. An order whose copy now differs shows «Datos actuales del cliente: …» in its «Cliente» section. Future sales and checkouts find the customer by its new document and phone. Reason: orders and receipts record what was agreed and issued. |
| Order state | Editing is allowed whatever the state of the customer's orders (cancelled, completed, with receipt), because no order or receipt changes. |

Failures:

| Situation | What the seller sees |
| --- | --- |
| Not sent (no connection) | «No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.» in the dialog, form intact; **Guardar** again. |
| In doubt (no answer) | «No sabemos si se guardó. Verificando…»; the screen reads the customer again: if it holds what was typed, the dialog closes with «Cliente guardado.»; otherwise, or if the check fails, it stays open with the not-saved message. If the first save had been applied, saving again is refused as «changed» and shows the saved data; nothing is lost or duplicated. Same as the order's **Editar cliente**. |
| Late answer after closing | Ignored; the detail reloads only from the visible attempt. |
| Customer deleted meanwhile | «Este cliente ya no existe.». |

### Ver cliente

The order view's «Cliente» section shows the text link **Ver cliente** next to **Editar**, in every order state (it changes nothing), only when the order's current customer was read with the order and has a name: never on «Público general» nor on «Cliente del chat de WhatsApp», and not when the current customer could not be read. The visible text is always «Ver cliente»; its accessible name carries the customer's current name («Ver cliente Carla R. Ríos»). It opens the detail in the same tab; browser back returns to the order. Reason: one link from an order to everything the person bought, never to a hidden customer.

### Section design

- **Transport:** React Router loaders and an action on `/customers` and `/customers/:customerId`, inside both private layouts, as «Ventas» and the order view; there are no `/api/customers` list, detail or edit routes. Reason: shipping them now would freeze a public contract with no consumer; the schemas in `shared/contracts/customers.ts` and the plain-input use cases (`listCustomers`, `readCustomer`, `editCustomer`) let the mobile screen add thin routes without changing the web. The picker keeps `POST /api/customers/search` and `POST /api/customers/conflicts` unchanged.
- **Customer's orders:** read by orders through `listAggregates` with `customer: { kind: "customer", customerId }` (same page size, order, projection and badges as «Ventas»), never by customers. The customers repository reads only `Order.customerId` and `Order.createdAt` to compute the last-order date. Every order with a customer is visible in «Ventas» (unconfirmed catalog orders have none), so that computation needs no visibility predicate. The detail loader reads the customer and the orders in parallel; the customer read fails the page, the orders read does not (`orders: loaded | failed`).
- **Revision:** `CustomerRevision` is the SHA-256 (base64url) of the canonical name, phone and document; it is not stored. The detail loader returns it, the edit sends it back, and a mismatch is `CUSTOMER_CHANGED` (409) with the current customer. Last delivery and last billing are outside it, so an order save that only writes them never refuses an edit. Reason: `updatedAt` also moves with those writes.
- **Edit payload:** a missing key is unchanged, `null` removes the phone or document; the client sends only what the seller changed. Phone and document conflicts answer `CUSTOMER_IDENTITY_TAKEN` (409) with both owners; the result is a union `saved | changed | taken | invalid | not_found | unavailable` mapped to 200, 409, 409, 400, 404 and 503; a lost answer is mapped on the client with `lostResponse`, as the order view.
- **Transaction:** `editCustomer` runs in its own `withinTransaction`: identity lock (operation `edit_customer`, bounded 2000 ms) → one `SELECT` of the customer and the owners of the typed phone and document → revision check and the pure rule `sellerEdit` → one `UPDATE`; nothing else runs while the lock is held, and the success log is emitted after commit. No customer row lock is taken. Two tabs saving the same customer serialize on the lock and the second is refused on the revision; a retried save that was already applied is refused with the saved data.
- **Billing race:** the billing part of the `UPDATE` is conditional on the stored last billing still being the one the edit read. An order save that rewrote it in between (it takes no identity lock) keeps its value while the identity part still applies. Reason: a customer row lock would add a second lock to the identity-lock order for the same guarantee.
- **Search cost:** one statement returns the page and the total from the same predicates, so they agree. Name search is `unaccent(lower(...))` with `strpos`; `unaccent` is not immutable and `strpos` is not leakproof, so the predicates run after the RLS policy on the company's rows, which is accepted because the scan is bounded by the company.
- **Country rule:** the new types and functions carry no country; document formats come from `shared/orders-billing.ts` and the phone field keeps its country selector defaulting to the company's country.
- **Texts:** Spanish and Portuguese under `customersSection` in `apps/core/app/locales.ts`, plus `orderSaved.customer.view` for **Ver cliente**. The delivery area text and the «Ventas» state cells are shared components in `apps/core/app/components/`.
- **Observability:** `customer_list_loaded` and `customer_detail_loaded` (debug), `customer_list_failed` and `customer_detail_failed` (error), `customer_edited` (info, after commit, with the written fields and whether the billing followed), `customer_edit_refused` (warn) and `customer_edit_failed` (error). Search text, names, phones, document numbers, billing, addresses and owner names are never logged.

## Vocabulary

- **cliente:** a person who buys from the company, recognized by personal document or phone. Shown as «Cliente».
- **documento:** the customer's personal identity document. A RUC is not a documento of the customer.
- **datos de facturación:** the order's billing data, prefilled from the customer's last billing data and kept on the order.
- **Necesito factura:** the checkout checkbox that asks the RUC, razón social and fiscal address for the order's billing data.
- **celular / teléfono:** the same data; every screen says «Celular».
- **Nuevo cliente:** the only name of the action and form that adds a customer; **Usar cliente** confirms it; «Completar cliente» is the form for a customer missing a phone.
- **Público general:** an order without customer.
- **contacto:** the WhatsApp chat's person; not a customer, but points to one.
- **último pedido:** the most recent order tied to the customer, of any status. Shown as «Último pedido».
- **Dirección de entrega / Datos de facturación (of a customer):** the last ones used by an order of the customer, shown as information; the order's own delivery and billing data stay on the order.
- **Editar datos del cliente:** the section's edit dialog. **Editar cliente** remains the name of the order's dialog, which edits the order's buyer copy and billing data.
- **Ver cliente:** the order view's link to the customer's detail.
