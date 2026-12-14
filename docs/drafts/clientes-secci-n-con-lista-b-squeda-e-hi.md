# Clientes section on web: product definition

**Status:** definition ready to implement (review gate approved in round 2). Customers already exist with their identity, search by document or phone prefix in the sale picker and **Editar cliente** on an order ([Customers](../customers.md)); this draft adds the web section that lists, finds, shows and corrects them, and a link to it from the order view. It complements [Customers](../customers.md), [Orders · Web sales list](../orders.md#web-sales-list) and [Order view · Cliente](../order-view.md#cliente). Todoist task 6j9573RF5cCvVrq3, 2026-12-13.

## Problem and situation

A buyer writes on WhatsApp «hola, soy yo otra vez, el del polo negro» from a number the seller does not have saved. The seller only sees «...4567» in a notification, or the buyer's name, and wants to know who this person is and what they bought before answering. Today Yoyos keeps customers with document, phone and addresses, but there is no screen to look them up: the seller scrolls «Ventas» guessing the date, or searches order by order by name or phone, and cannot open a person and see all their purchases together. When the buyer says «me cambié de número» or the name came in misspelled, the only place to fix it is inside one of their orders.

## Goal

The seller finds a customer by name, document or the last digits of the phone, sees their data and every order they placed, and corrects their data in one place. Hypothesis: the seller answers a returning buyer without asking them again for their data. It is checked by asking the beta sellers whether they use the section while answering chats; no usage tracking is added.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller answering a chat from a known buyer | Find who it is from a name or «...4567» and see what they bought | Web «Clientes» list and customer detail |
| Seller who received a correction («mi DNI es 45678912», «ahora uso este número») | Fix the customer's data once, without touching past orders or receipts | Web customer detail, **Editar** |
| Seller looking at one order | See everything this person bought | Order view «Cliente» section, **Ver cliente** |
| Seller reviewing their buyers | See who bought most recently | Web «Clientes» list |

Every signed-in user of the company has the same access; core web has no roles.

## First-version scope

- Web only (core). The mobile screen is the next task and stays open: it reuses the same list order, search, detail content, edit rules and texts, and only adds its own presentation («Cargar más» instead of numbered pages). The pull request and the promoted doc say the mobile screen is pending.
- Menu entry «Clientes» in the seller panel, right after «Ventas».
- «Clientes» list: the company's named customers, one search field over name, document and phone, ordered by most recent order, 20 per page with numbered pages. Search and pagination happen on the server.
- Customer detail: name, document, phone, last delivery address, last billing data and every order of the customer (WhatsApp, catalog and those registered by the seller), each opening the order.
- Editing name, phone and document from the detail. Delivery address and billing data are read-only, except that the last billing data follows a correction of the customer's own document or name (see Rules).
- **Ver cliente** in the order view's «Cliente» section, for orders whose customer the section shows.
- A customer without orders, without document, without phone or without addresses is shown with what it has.
- New texts in Spanish and Portuguese, in the app's existing locale files. The screens reuse the design system and the existing pieces: the «Ventas» table, badges, pagination and search field, and the **Nuevo cliente** fields for the dialog.

## Out of this version

- Mobile screen: next task.
- Deleting customers: not built (closed decision).
- Merging duplicates: not built; a conflict only names the other customer.
- Export, segments, tags, campaigns, notes, email: not built.
- Totals per customer (amount spent, number of orders) and sorting or filtering the list by anything other than most recent order: not built. Trigger: a seller asks to find their best buyers.
- Creating a customer from the section: not offered; customers are created by sales («Se crean solos con cada venta»), and **Nuevo cliente** stays in the sale. Trigger: a seller who wants to register a buyer before their first sale.
- Editing the last delivery address and the last billing data directly: not offered; the next order rewrites them, and the order's billing data is corrected in **Editar cliente** of the order. Trigger: a seller needs to fix a RUC before the next order.
- Search by name or by the last digits in the sale's customer picker: the picker stays as it is. Trigger: sellers ask to find a customer by name while selling.
- A document typed with its type label («DNI 45678912», «CE001») is not recognized; the search matches the number only.

## Flow

1. The seller opens **Clientes** in the menu. The list shows the most recently active customers first, page 1.
2. They type «4567» in «Buscar por nombre, documento o celular». After a short pause the list shows only matching customers (phones containing 4567, documents starting with 4567).
3. They click «Carla Ríos». The detail opens with her data and her orders, newest first.
4. They click «#1126». The order view opens. Browser back returns to the detail, and back again to the list with «4567» and the same page.
5. To correct her phone, in the detail they press **Editar**, change «Celular» and press **Guardar**. The dialog closes, the toast «Cliente guardado.» appears and the detail shows the new phone. Her past orders keep the phone they were made with; each one now shows «Datos actuales del cliente: …» in its «Cliente» section.

Alternative paths:

- From an order: in «Cliente», **Ver cliente** opens the customer's detail.
- The phone typed in **Editar** belongs to another customer: the save is refused under «Celular» with «Este celular ya es de Rosa Díaz.» and the link **Ver Rosa Díaz**, which opens her detail in a new tab; the dialog keeps what was typed.
- The seller closes the dialog with changes: they are discarded without asking (same as **Editar cliente** on an order).
- The save gets no answer: «No sabemos si se guardó. Verificando…», and the screen checks the customer before offering to save again.

## Screens

**Clientes (list):** Menu → Clientes. Browser tab «Clientes».

- Title «Clientes» with the counter of customers that match, like «Ventas». With fewer than 3 characters typed the counter shows the company's total.
- Search field with the placeholder and accessible name «Buscar por nombre, documento o celular» (narrow screens: «Buscar por nombre, documento o cel.»), no visible label.
- Columns:

| Column | Content |
| --- | --- |
| «Cliente» | The name, the row's only link. |
| «Documento» | «DNI 45678912», «CE 001234567», «Pasaporte X1234567»; «—» muted without a document. |
| «Celular» | «+51 977 909 427»; «—» muted without a phone. |
| «Último pedido» | Date of the customer's most recent order in Lima time, «11 dic · 3:05 p. m.», year only when it is not the current one; «Sin pedidos» muted. |

- In a container narrower than 48rem each customer is a block: name, then «DNI 45678912 · +51 977 909 427» with only what it has, then the last order date.
- Pagination: 20 per page, numbered, as in «Ventas».
- Search and page live in the address: back, reload and a shared link keep them; changing the search returns to page 1.
- States:
  - Loading: the list skeleton; a search keeps the previous rows until the new ones arrive.
  - The company has no customers: «Todavía no tienes clientes. Se crean solos con cada venta.» with the link **Ir a ventas**.
  - 1 or 2 characters typed: the list stays unfiltered with the hint «Escribe al menos 3 caracteres.» under the field.
  - No matches: «No hay clientes con «4567».» and **Ver todos los clientes**, which clears the search.
  - Load error: «No se pudieron cargar los clientes.» with **Reintentar**, keeping the search.
  - Many customers: pagination; there is no limit to the number of pages.

**Customer detail:** Clientes → Carla Ríos.

- Header: the page title is the customer's current name («Carla Ríos»), browser tab «Carla Ríos · Clientes». Breadcrumb «Kira Store › Clientes › Carla Ríos», like the order view's.
- «Clientes» in the breadcrumb returns to the list as the seller left it (search and page) when they arrived from the list in this tab; otherwise (an order's **Ver cliente**, **Ver Rosa Díaz**, a shared link, a new tab) it opens page 1 without search. A reload of the detail keeps the return, like browser back, because the browser keeps it with the history entry. Paging through «Pedidos» keeps it too.
- «Datos» card, main action **Editar**:
  - «Nombre»: Carla Ríos.
  - «Documento»: «DNI 45678912»; «Sin documento» muted.
  - «Celular»: «+51 977 909 427» as a `tel:` link; «Sin celular» muted.
  - «Dirección de entrega»: «Av. Larco 123, dpto. 402» over «Miraflores, Lima, Lima»; «Sin dirección de entrega» muted. Helper: «La última usada en un pedido con entrega a domicilio.».
  - «Datos de facturación»: «RUC 20601234567» over «Comercial Kira S.A.C.» and the fiscal address when there is one, or «DNI 45678912» over «Carla Ríos» for a boleta; «Sin datos de facturación» muted. Helper: «Los últimos usados en un pedido.».
- «Pedidos» card with the count in the title («Pedidos · 7»):

| Column | Content |
| --- | --- |
| «Pedido» | «#1126», the row's only link to the order view, and under it the creation date as in «Ventas». |
| «Pago» | Same badges as «Ventas»: «Por cobrar», «Falta S/ 65.00», «Pagado». |
| «Entrega» | Same badges as «Ventas»: «Por entregar», «Enviado», «Entregado». |
| «Total» | Right-aligned, bold. |

  - A completed order shows «Completado» in «Pago» and nothing in «Entrega»; a cancelled one «Cancelado» with the row muted, exactly as in «Ventas».
  - In a container narrower than 48rem each order is a block, as in «Ventas»: number and total, then the states, then the date.
  - Newest first, 20 per page with numbered pages; the page lives in the address.
  - Loading: skeleton rows in the card while «Datos» is already shown or loads with it.
  - No orders: «Este cliente todavía no tiene pedidos.».
  - Orders failed to load while the data loaded: the «Datos» card shows normally and «Pedidos» shows «No se pudieron cargar los pedidos.» with **Reintentar**.
- Loading of the whole page: skeleton of the header and both cards.
- A customer that does not exist, belongs to another company or is not shown in the section (an empty WhatsApp-contact customer, without name): the page «Este cliente no existe.» with **Volver a clientes**; the same answer in all three cases.
- Load error of the whole page: «No se pudo cargar el cliente.» with **Reintentar** and **Volver a clientes**.

**Editar datos del cliente (dialog):** opened by **Editar** in «Datos». Below 640 px **Guardar** above **Cancelar**, full width.

- Fields, opened with the customer's current data: «Nombre» (required), «Celular» (country selector, Peru by default) and «Documento» with type (**DNI**, **Carné de extranjería**, **Pasaporte**) and «Número». The same fields, components and validations as **Nuevo cliente**, except that «Celular» may stay empty when there is a document.
- Helper under the title, plain text: «Los pedidos y comprobantes ya emitidos conservan los datos con los que se hicieron.».
- **Guardar** shows «Guardando…» and is disabled while the save runs. On success the dialog closes with the toast «Cliente guardado.», announced politely. **Cancelar**, Esc and the close icon discard what was typed.
- Accessibility: each error sits under its field, is tied to it and announced; on a refused save focus moves to the first field with an error; closing the dialog returns focus to **Editar**.

**Order view · «Cliente» section (change):** the section described in [Order view · Cliente](../order-view.md#cliente) adds the text link **Ver cliente** next to **Editar**.

- Shown only when the order's customer is one the section shows: it was read with the order and has a name. Never on «Público general» (no customer) nor on «Cliente del chat de WhatsApp» (the chat's empty customer). If the current customer could not be read, it is not shown.
- Shown in every order state, cancelled included, since it changes nothing.
- The visible text is always «Ver cliente»; the section keeps showing the order's copy of the buyer as today. Its accessible name carries the customer's current name, «Ver cliente Carla R. Ríos». When the current name differs from the order's copy, the existing «Datos actuales del cliente: …» line already explains why the detail's title reads differently.
- It opens the detail in the same tab; browser back returns to the order.

## Rules

| Aspect | Behavior |
| --- | --- |
| Who appears | Every customer of the company that has a name. Empty WhatsApp-contact customers (no name, no document, no phone) never appear, as in the picker, and their detail answers «Este cliente no existe.». A named customer whose orders all moved to another customer appears with «Sin pedidos». |
| Order of the list | By the creation date of the customer's most recent order, of any status (cancelled included), newest first. Customers without orders go last, most recently updated first. Ties by name. |
| Search: name | The typed text contained anywhere in the name, ignoring case and accents: «rios» and «carla r» find «Carla Ríos». |
| Search: document | The typed text matches the start of the document number, spaces ignored, letters without case: «45678912» and «4567» find DNI 45678912. A type label typed before the number is not recognized. A RUC in billing data is not searched. |
| Search: phone | The typed digits contained anywhere in the phone, ignoring spaces, «+» and dashes: «4567» finds +51 977 904 567; «977 909» and «+51977909» find +51 977 909 427. |
| Search: combination | One field; a customer matches when the name, the document or the phone matches. Search starts at 3 characters, 250 ms after the last keystroke; only the latest answer updates the list. |
| Customer's orders | Every order tied to the customer, whatever its source (WhatsApp, catalog, registered by the seller) and status. An order that was moved to another customer appears only under that customer. |
| Order data shown | Number, creation date, payment and delivery state and total as stored on the order, the same as «Ventas». |
| Editing: what it writes | Only the fields the seller changed, into the customer. |
| Editing: identity | «Nombre» required, 1 to 120 characters after trimming (the existing customer and buyer name limit). Document and phone are both optional but not both empty: «Escribe el documento o el celular.». Document formats are the billing ones: DNI 8 digits, carné and pasaporte 1 to 12 letters or digits. A RUC is not a customer document and is not offered. |
| Editing: conflicts | A document or phone that belongs to another customer of the company is refused under its field: «Este celular ya es de Rosa Díaz.» / «Este documento ya es de Rosa Díaz.», with **Ver Rosa Díaz**, which opens her detail in a new tab and keeps the dialog as typed; its accessible name says so: «Ver Rosa Díaz (se abre en otra pestaña)». Nothing is saved and customers are never merged. |
| Editing: changed elsewhere meanwhile | If the customer's name, phone or document changed after the dialog opened (a checkout confirmation, an order's **Editar cliente**, another tab), the save is refused with «Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.» and the dialog shows the current data, the same as the order's **Editar cliente**. Nothing is overwritten silently. An order save that only rewrites the last delivery address or the last billing data does not count, because the dialog does not show them. |
| Editing: removing a document or phone | Emptying «Documento» or «Celular» removes it from the customer when the other one remains. The freed phone or document can later be taken by another customer. |
| Editing: last billing data | When the customer's last billing data is a boleta with the customer's own document (the same type and number the customer had before the save), it follows the correction part by part, keeping its fiscal address: a changed document replaces its document; a changed name replaces its name only when its name was the customer's name before the save; emptying the document removes that last billing data. A part the seller did not change stays as it was, so a full name used on earlier boletas («Carla María Ríos Pérez») is kept when only the DNI is corrected. Last billing data with a RUC, or with a personal document other than the customer's, does not change. Example: Carla had DNI 45678921 and last billing «DNI 45678921 · Carla Rios»; the seller corrects to DNI 45678912 and «Carla Ríos»; her last billing becomes «DNI 45678912 · Carla Ríos», and the next sale that picks her prefills that. |
| What does not change | Every order keeps its own copy of the buyer (name and phone), its billing data and its delivery recipient; issued boletas and facturas keep theirs. The last delivery address does not change. The WhatsApp contact and its chat name do not change. |
| Effect on orders | A saved order whose copy now differs from the customer shows «Datos actuales del cliente: Carla R. Ríos · +51 988 111 222» in its «Cliente» section, the existing notice. Future sales and checkouts find the customer by its new document and phone. |
| Editing and orders' state | Allowed whatever the state of the customer's orders (cancelled, completed, with receipt), because no order or receipt changes. |
| Dates | Lima time, as in «Ventas». |

## When something fails

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| Save succeeds | Dialog closes, toast «Cliente guardado.», «Datos» shows the new values | — |
| Format error | Message under the field («El DNI tiene 8 dígitos.», «Usa solo letras y números, hasta 12.», «Escribe un celular válido.», «Usa hasta 120 caracteres.»); nothing is sent | Correct the field |
| Missing name or both identifiers | «Escribe el nombre.» under «Nombre»; «Escribe el documento o el celular.» under «Documento» | Complete |
| Document or phone of another customer | Refused under the field with the other customer's name and **Ver Rosa Díaz**; form intact | Correct the field or open the other customer in a new tab |
| Customer changed elsewhere meanwhile | «Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.»; the dialog shows the current data | Edit and save |
| Not sent (no connection) | «No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.» in the dialog, form intact | **Guardar** again |
| In doubt (no answer) | «No sabemos si se guardó. Verificando…» in the dialog; the screen reads the customer again: if it holds what was typed, the dialog closes with «Cliente guardado.»; otherwise, or if the check fails, it stays open with the data and «No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.». Same as the order's **Editar cliente**. If the check failed but the first save had been applied, saving again is refused with «Este cliente cambió mientras lo editabas…» and the dialog shows the saved data; nothing is lost or duplicated | **Guardar** again |
| Late answer after closing the dialog | Ignored; the detail reloads only from the visible attempt | — |
| List or detail fails to load | The load-error states above, never an empty list | **Reintentar** |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Signed-in user of the company | Their company's named customers: name, document, phone, last delivery address, last billing data, their orders | Search, open, edit name, phone and document | See, search or open another company's customers; delete or merge customers |
| Buyer | Nothing new | — | Reach the section; the checkout lookup is unchanged |
| MCP assistant | Unchanged | — | No new tool or data |

- Company isolation is the only protection; it closes the risk of a business reading another's buyers. A customer of another company answers as non-existent.
- The list's search text lives in the address so back, reload and shared links keep it, as in «Ventas», whose search already holds names and phones. This changes the current rule in [Customers](../customers.md#security-and-privacy) that customer searches keep documents and phones out of URLs; it is acceptable because the section is behind sign-in. How the server receives the search without writing documents into access logs is to be resolved in implementation. The picker keeps its own search unchanged.

## Information that is kept

- Nothing new is stored. The section reads and edits the customer's existing name, phone and document; the last billing data changes only as the rule above says, and the last delivery address stays as orders write it.
- Each order keeps its agreed copy of the buyer, billing and delivery; the customer is current data. Editing the customer is the correction of the person, not of past agreements.
- No history of earlier versions of a customer is kept.
- Search text and page are in the address only; nothing is saved per device.
- No production businesses depend on it, so nothing is converted.
- On promotion, [Customers](../customers.md) changes in four places: there is search by name (in the section only), the customer search in the section lives in the address, the section is the «screen to edit customers» it anticipates, and «What updates a customer» adds the section as a second writer of the last billing data (a correction of the customer's own document or name), which today only order saves write.

## Vocabulary

- **cliente:** as in [Customers](../customers.md#vocabulary). Section title «Clientes».
- **último pedido:** the most recent order tied to the customer, of any status. Shown as «Último pedido».
- **Dirección de entrega / Datos de facturación (of a customer):** the last ones used by an order of the customer, shown as information; the order's own delivery and billing data are a different thing and stay on the order.
- **Editar datos del cliente:** the section's edit dialog. **Editar cliente** remains the name of the order's dialog, which edits the order's buyer copy and billing data.
- **Ver cliente:** the order view's link to the customer's detail.

## Closed decisions

| Decision | Why |
| --- | --- |
| Web first; the mobile screen is the next task with the same rules | Todoist decision; the seller's lookup happens mostly while answering chats on the computer |
| Editing the customer never rewrites orders or issued receipts | Orders and receipts record what was agreed and issued |
| The detail lists every order of the customer, any source and status, each opening the order | Todoist decision |
| Search covers name, document and phone; a part of the phone is enough | The seller often has only the last four digits |
| Customers are not deleted | Product hypothesis; a customer created by mistake is corrected |
| No merging; a conflict names the other customer | Merging is out of scope in [Customers](../customers.md) |
| Search and pagination on the server | The list grows with every sale |
| Only name, phone and document are edited; addresses are read-only | Review gate: the next order rewrites them and nothing reuses the delivery address |
| The sale's customer picker does not change | Review gate: the new search belongs to the section |
| The order view links to the detail only for customers the section shows | Review gate: one link from an order to everything the person bought, never to a hidden customer |
| A boleta's last billing data follows a correction of the customer's own document or name | A corrected DNI must not come back in the next boleta |

## Acceptance criteria

1. A company with customers Carla Ríos (DNI 45678912, +51 977 909 427, last order 11/12/2026), Rosa Díaz (no document, +51 988 114 567, last order 12/12/2026) and Ana Paz (no orders): «Clientes» lists Rosa, Carla, then Ana with «Sin pedidos».
2. Typing «4567» lists Carla (document starts with 4567) and Rosa (phone contains 4567); «rios» lists only Carla; «45678912» lists only Carla; «99999» shows «No hay clientes con «99999».».
3. Typing «ca» keeps the full list, the full counter and «Escribe al menos 3 caracteres.».
4. With 45 customers, page 3 shows 5; opening one and using «Clientes» in the breadcrumb returns to page 3 with the same search; opening the detail from an order, a new tab or a shared link and using «Clientes» opens page 1 without search; reloading the detail keeps the return to page 3.
5. A company without customers shows «Todavía no tienes clientes. Se crean solos con cada venta.».
6. A customer of another company does not appear in the list or search, and its detail address shows «Este cliente no existe.».
7. An empty WhatsApp-contact customer never appears in the list, and its detail address shows «Este cliente no existe.».
8. Carla's detail is titled «Carla Ríos» and shows her data, «Dirección de entrega» from her last home-delivery order, «Datos de facturación» RUC 20601234567 · Comercial Kira S.A.C., and her 3 orders (one WhatsApp, one catalog, one registered by the seller, one of them cancelled and muted), newest first; clicking «#1126» opens that order.
9. A customer with 25 orders shows 20 on page 1 and 5 on page 2 of «Pedidos», and the page is kept on reload.
10. A customer with only name and phone and no orders shows «Sin documento», «Sin dirección de entrega», «Sin datos de facturación» and «Este cliente todavía no tiene pedidos.».
11. When the orders fail to load, «Datos» shows Carla's data and «Pedidos» shows «No se pudieron cargar los pedidos.» with **Reintentar**.
12. Changing Carla's name to «Carla R. Ríos» saves with «Cliente guardado.»; her order #1126 still shows «Carla Ríos» as the buyer and adds «Datos actuales del cliente: Carla R. Ríos · +51 977 909 427»; its issued boleta is unchanged.
13. A name of 121 characters is refused under «Nombre» with «Usa hasta 120 caracteres.» and nothing is sent.
14. Changing Carla's phone to Rosa's is refused with «Este celular ya es de Rosa Díaz.»; changing her document to one of another customer is refused with «Este documento ya es de …». Nothing changes in either customer; **Ver Rosa Díaz** opens Rosa's detail in a new tab and the dialog keeps what was typed.
15. Emptying both document and phone is refused with «Escribe el documento o el celular.»; emptying only the document of a customer with a phone saves.
16. Carla Rios has DNI 45678921 and last billing «DNI 45678921 · Carla Rios». The seller corrects the document to 45678912 and the name to «Carla Ríos»: «Datos de facturación» shows «DNI 45678912 · Carla Ríos», and a new sale that picks Carla prefills that billing data. A customer «Carla» with last billing «DNI 45678921 · Carla María Ríos Pérez» whose DNI alone is corrected keeps the billing name «Carla María Ríos Pérez» with the new DNI. A customer whose last billing is a RUC keeps it after the same correction.
17. A save without connection shows «No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.» with the form intact; saving again succeeds once.
18. A save whose answer is lost but that was applied shows «No sabemos si se guardó. Verificando…» and then closes with «Cliente guardado.».
19. While the dialog is open, a checkout confirms a new phone for Carla; the seller saves a name change: the save is refused with «Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.» and the dialog shows the new phone.
20. Order #1126 of Carla shows **Ver cliente** in «Cliente», which opens her detail; a «Público general» order and a WhatsApp order showing «Cliente del chat de WhatsApp» show no **Ver cliente**.
21. The menu shows «Clientes» right after «Ventas», marked as current on the list and the detail.

## Questions decided by the review gate

1. **Can the seller edit the customer's delivery address and billing data from the detail?** Answer: (1) no, only name, phone and document; the addresses are read-only. Decided by both reviewers (UX and product gate) in rounds 1 and 2, confirmed by the coordinator. Reason: the next order rewrites both, nothing reuses the delivery address, and the order's billing data is corrected in its own **Editar cliente**. Discarded: (2) billing data editable, a whole billing editor for one case; (3) both editable, adds the district picker for data no screen reuses. The one case that harms receipts (a boleta's last billing with the customer's old document or name) is covered by the «Editing: last billing data» rule.
2. **Does the sale's customer picker also search by name and by the last digits of the phone?** Answer: (1) no, the picker stays as it is. Decided by both reviewers in rounds 1 and 2, confirmed by the coordinator. Reason: the task scopes the new search to the section, and the picker ships on web and in the mobile sheet with its texts. Discarded: (2) the same search in both, which changes shipped behavior on mobile.
3. **Does the order view link to the customer detail?** Answer: (1) yes, **Ver cliente** in the order's «Cliente» section, only for customers the section shows. Decided by both reviewers in rounds 1 and 2, confirmed by the coordinator. Reason: the natural way from one order to everything the person bought, for the cost of one link. Discarded: (2) no link, the section reached only from the menu.
4. **When only part of a customer is corrected, which parts of a boleta's last billing data follow?** Answer: each part follows only when the seller changed it, and the name only when the billing name was the customer's name. Decided by the coordinator on the suggestions of both reviewers in round 2 (the UX reviewer asked to confirm the name-only case, the product reviewer flagged a document-only correction overwriting a full billing name). Reason: the same "only changed fields" rule as the rest of the dialog, and a full legal name used on boletas is not lost. Discarded: the whole billing data taking the customer's new document and name on any correction, which drops a longer billing name.
5. **Does a reload of the detail drop the return to the list?** Answer: (2) no, a reload keeps the return. Decided by the coordinator during implementation (review of T2, round 1). Reason: React Router location state survives a reload and detecting a reload adds complexity for no seller value. Discarded: (1) detect the reload and open page 1 without search.
