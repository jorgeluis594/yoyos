# Enviar enlace por WhatsApp: product definition

**Status:** definition ready to implement. 2026-12-20. Today the seller takes an order's checkout link with **Copiar enlace** (web and mobile), **Compartir enlace** and **Abrir enlace** (mobile) and pastes it into the chat by hand ([Checkout · Order link](../checkout.md#order-link-seller), [Order view](../order-view.md)). Core knows a WhatsApp contact only by its LID; the phone keeps number↔LID pairs locally and never syncs them ([WhatsApp · Identities](../whatsapp.md#identities)). Chat orders are created with an empty buyer copy even when the contact's customer has a name. This draft adds the contact's number and username, fills the buyer copy of new chat orders and adds **Enviar enlace**. Founder decisions of 2026-12-20 fix the scope; the open questions were decided by the product review gate (see the last section, to be confirmed by the founder in the pull request). The technical design is in `enviar-enlace-whatsapp-technical.md`.

## Problem and situation

A buyer writes on WhatsApp «Hola, quiero el polo negro talla M y el short azul». Yoyos builds «Pedido #1042» from the chat. The seller opens the order, reviews it, taps **Copiar enlace**, leaves Yoyos, opens WhatsApp, searches the chat among dozens of open conversations, pastes the link and writes a greeting by hand. On a busy night the seller does this twenty times and sometimes pastes a link in the wrong chat. In the orders list the same order reads «Sin cliente» on web and shows only a WhatsApp mark on mobile, even when the buyer already bought before and the business knows their name, so the seller opens orders one by one to know whose each is.

## Goal

From the order, the seller opens the buyer's own WhatsApp chat with the link and a greeting already written, and only taps send. Every chat order is identified by a name, a phone, a number or a username in the order view and in the lists.

Hypothesis: if it works, most links of chat orders whose contact has a number are taken with **Enviar enlace** instead of **Copiar enlace**; it would show in the share of recorded link actions of kind «send» against «copy», «share» and «open» on those orders.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller who has just reviewed a chat order and wants to send the link before the buyer loses interest | Open the buyer's chat with the message ready | Web order view, mobile order detail |
| Seller scanning the orders of the day | Know whose each order is without opening it | Web «Ventas» list, mobile order history, order view and detail |
| Buyer who wrote on WhatsApp | Receive the link in the same chat, with a clear message in their language | WhatsApp (outside Yoyos) |
| Linked phone of the business | Tell Yoyos the number and username it knows for each contact | Mobile app, in the background, with message sync |

## First-version scope

- The linked phone tells Yoyos the buyer's number in international format (+51987654321) when it knows the number↔LID pair, and the buyer's WhatsApp username when it has it. Both are data of the WhatsApp contact; the contact keeps being identified by its LID.
- A new chat order copies the current name and phone of the contact's customer into its buyer data, when the customer has both.
- One display rule for the buyer of an order in the web order view, the web «Ventas» list, the mobile order detail and the mobile order history.
- **Enviar enlace** on web (line under the title, next to **Copiar enlace**) and on mobile («Enlace del pedido» card, with **Copiar enlace**, **Compartir enlace** and **Abrir enlace**), only for orders whose contact has a number.
- Message in Spanish or Portuguese, by the business's country.
- Meeting point left defined: the mobile WhatsApp chat list keeps showing the abbreviated LID; a later change can show the contact's number or username there with the same display rule, without changing what this feature stores.

## Out of this version

- **Enviar enlace** on orders without a WhatsApp contact (catalog or hand-registered orders whose buyer has a phone). Trigger: the founder asks for it; the button would then use the order's buyer phone.
- Searching orders or customers by the contact's number or username. Trigger: sellers ask to find a chat order by number. Search keeps matching the buyer's phone as today.
- Showing chat orders identified only by a contact number or username apart from «Sin cliente» in the web list filter. Trigger: sellers find the filter misleading. Accepted for this version (see Rules › «Sin cliente» filter).
- Showing the number or username in the mobile WhatsApp chat list. Trigger: next change to that screen (meeting point above).
- Filling the number or username of contacts already stored before this feature. There are no businesses in production; a contact gets them with its next synced message.
- Sending the message from Yoyos without the seller tapping send in WhatsApp. Not planned: Yoyos does not send messages on behalf of the business.
- A contact number or username never creates, fills or matches a customer, and never makes a contact selectable. A contact with a synced number stays excluded from contact search and from direct buyer selection in sales, as every LID contact is today. Unchanged rule: the WhatsApp contact never writes customer data ([Customers · What updates a customer](../customers.md#what-updates-a-customer)).

## Flow

1. The buyer writes on WhatsApp. The linked phone stores the message and, when it knows the buyer's number or username, sends them to Yoyos with the message.
2. Yoyos builds the chat order. If the contact's customer has a name and a phone, «Pedido #1042» starts with them as its buyer data (for example «Carla Ríos · +51 988 111 222»).
3. The order shows «Carla Ríos» in the lists and the view. Without buyer data, it shows the contact's number «+51 987 654 321»; without a number, the username «@carla.rios».
4. The seller opens the order and taps **Enviar enlace**.
   - The order has something to review: the review opens first, exactly as for **Copiar enlace** ([order-review](../order-review.md#screens)). After **Confirmar revisión**, mobile opens WhatsApp right away; web closes the review and focuses **Enviar enlace**, which opens WhatsApp on the next click.
5. WhatsApp opens on the buyer's chat with «¡Hola! Aquí está tu pedido #1042 de Kira Store. Revísalo y confírmalo aquí: https://kira.yoyos.lat/…» written (Portuguese for a business in Brazil). The seller taps send in WhatsApp.

Alternative paths:
- The contact has no number: **Enviar enlace** is not shown; **Copiar enlace** works as today.
- Unsaved changes: **Enviar enlace** behaves exactly as **Copiar enlace** on each platform. Mobile disables it while items are being edited, with «Guarda o descarta los cambios primero.». Web does not block it for unsaved edits; only when the review is required and blocked is it `aria-disabled`, with «Guarda o descarta los cambios del pedido antes de revisarlo.».
- The seller dismisses WhatsApp without sending: nothing changes in Yoyos; the link counts as taken because WhatsApp was opened.

## Screens

**Web order view (saved order) → info line under «Pedido #1042»:**
- **Enviar enlace** right after **Copiar enlace**, same inline-link style, with a send icon. Accessible name «Enviar enlace por WhatsApp a +51 987 654 321». No tooltip.
- Opens `wa.me` in a new tab.
- Not shown: on a cancelled order, without a store link (the line shows only **Elegir link de la tienda**), while the link cannot be read, or when the contact has no number.
- With something to review: the same gate, `aria-disabled` state and «Revisa el pedido antes de enviar el enlace.» line as **Copiar enlace**; one review covers both actions.

**Web order view → buyer name** (info line and «Cliente» card): the display rule. The «Cliente» card keeps the buyer's phone, **Editar**, **Ver cliente** and «Datos actuales del cliente» as today; the contact's number is not shown as a buyer phone.

**Web «Ventas» list → «Cliente» column:** the display rule, in normal text. «Sin cliente» (muted) stays for orders with nothing to show. The «Sin cliente» filter does not change (see Rules).

**Mobile order detail → «Enlace del pedido» card:** **Enviar enlace** as the first button, above **Copiar enlace**, **Compartir enlace** and **Abrir enlace**, same secondary style, at least 44 px. Accessible label «Enviar enlace por WhatsApp a +51 987 654 321». It opens WhatsApp. Same visibility and review rules as on web; disabled with «Guarda o descarta los cambios primero.» while items are being edited.

**Mobile order detail → buyer and mobile order history → row name:** the display rule, next to the WhatsApp mark as today.

States: the action has no loading state of its own; it appears with the link (which already has «Cargando enlace…» on mobile). No empty or list states change.

## Rules

| Aspect | Behavior |
| --- | --- |
| Contact identity | The LID identifies the contact (unique per company, linked account and chat LID). Number and username are data of the contact that can change; two contacts with the same number stay two contacts and are never merged. |
| Contact number | International format with «+» and digits only: «+51987654321», «+5511987654321». Comes only from a pair the linked phone verified. Shown with the phone display each platform already uses for customer phones, whatever the country code: «+51 987 654 321», «+55 11 98765 4321». |
| Contact username | WhatsApp username as received, shown with «@»: «@carla.rios». It comes only when WhatsApp delivers it with the conversation history, so many contacts never have one. Accepted. |
| Updates | The latest value the phone reports replaces the previous one: a contact reported with +51987654321 and later with +51911222333 shows +51 911 222 333; the same for the username. A message without a number or username never erases a known value. |
| Buyer data of a new chat order | At creation, when the contact's customer has both a name and a phone, both are copied. When the customer has a name and no phone (the Clientes section can remove a phone), is the contact's empty customer, or the contact has no customer, nothing is copied and the order keeps empty buyer data tied to the contact, as today. Reason: name and phone go both or neither in the order's buyer data ([Order view · Cliente](../order-view.md#cliente)), so a half copy would leave an order whose **Editar cliente** refuses every save («Completa nombre y celular, o deja ambos vacíos.») until the seller invents a phone or deletes the name. The seller still sees the customer's name in «Datos actuales del cliente», which today's rule already shows on web and mobile when the customer has a name that differs from the empty copy. Also applies to a new order opened after a closed one. A customer with a phone and no name does not exist: a name is missing only on a contact's empty customer, which has no phone either. |
| Buyer data afterwards | Is the order's copy ([Customers](../customers.md#what-updates-a-customer)): later changes to the customer do not rewrite it and show «Datos actuales del cliente» as today. The contact's number never goes into the buyer data. |
| Display rule | The buyer data name; if empty, the buyer data phone; if empty, the contact's number; if none, the contact's username. If none of the four exists, today's texts stay: «Cliente del chat de WhatsApp» in the order view, «Sin cliente» in the web list, only the WhatsApp mark in the mobile history. Orders without a contact keep today's rule (name, else buyer phone, else «Público general» / «Sin cliente»). |
| Display is current | The contact's number and username shown on an order are always the current ones, not a copy: they help locate the buyer, they are not part of what was agreed. |
| «Sin cliente» filter (web list) | Keeps meaning «order without buyer data». Visible effect, accepted for this version to keep scope small: a row showing «+51 987 654 321» or «@carla.rios» in «Cliente» can appear under «Sin cliente», and searching that number does not find it (search matches the buyer phone only). |
| Who sees **Enviar enlace** | Every seller of the company who can see the order, on web and mobile. |
| Where it sends | Always the contact's current number, even when the order's buyer phone is another one (for example, the order was moved to a customer with a different phone). Reason: the link goes back to the chat the order came from. |
| Message | Spanish: «¡Hola! Aquí está tu pedido #{número} de {tienda}. Revísalo y confírmalo aquí: {enlace}». Portuguese: «Olá! Aqui está o seu pedido #{número} de {loja}. Revise e confirme aqui: {link}». {tienda} is the store name the buyer sees in the catalog and checkout; {enlace} is the order's checkout link. Example: «¡Hola! Aquí está tu pedido #1042 de Kira Store. Revísalo y confírmalo aquí: https://kira.yoyos.lat/p/…». |
| Message language | The business's country: Portuguese for a business in Brazil, Spanish for every other country. Never the seller's interface or device language. Reason: the message is text for the buyer, like the suggested questions, which follow the buyer and not the interface ([message-to-order](../message-to-order.md#suggested-questions)). A Peruvian store whose seller's phone is in Portuguese still sends Spanish. |
| Link taken | **Enviar enlace** is recorded as its own kind of link action, «send», on the tap that opens WhatsApp. It counts as taking the link for the «Pedido #N cambió» notice, like copy, share and open ([order-review](../order-review.md#after-the-link-was-taken)). |
| Review first | Same gate as **Copiar enlace**: an order open for messages with something to review asks for the review before WhatsApp opens. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| WhatsApp opens (success) | WhatsApp on the buyer's chat with the message written; Yoyos shows nothing else. Yoyos does not claim the message was sent | Tap send in WhatsApp |
| The phone cannot open the link (mobile) | «No se pudo abrir WhatsApp.» / «Não foi possível abrir o WhatsApp.»; the link is not recorded as taken. Rare: `wa.me` is a web address, so a phone without WhatsApp usually opens the browser's wa.me page instead, and that counts as opened and taken. Accepted; Yoyos cannot check that WhatsApp is installed | **Copiar enlace** or **Compartir enlace** |
| The browser blocks the new tab (web) | The browser's own notice; nothing recorded | Allow pop-ups or **Copiar enlace** |
| WhatsApp opens on another account | WhatsApp shows the account it opened (personal WhatsApp set as default next to WhatsApp Business on Android, or WhatsApp Web signed in to another number). If the seller sends, the buyer gets the link from that number. Yoyos cannot detect it. Accepted risk | Close it and send from the business's WhatsApp, or **Copiar enlace** |
| The number has no WhatsApp | WhatsApp says so in its own screen | **Copiar enlace** and send it another way |
| Review not sent or in doubt | The review's existing messages; WhatsApp does not open until the review is saved or verified | As in [order-review](../order-review.md#screens) |
| The order was cancelled meanwhile | The action disappears on the next read of the order; a buyer opening the link sees «Pedido cancelado» | None |
| The contact gets a number while the order is open | The button appears on the next read of the order | Tap it |

Nothing of this action is left in doubt in Yoyos: opening WhatsApp writes nothing in the order except the taken-link record.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller of the company | The contact's number and username on the company's chat orders | **Enviar enlace**, everything else as today | See contacts of another company |
| Assistants and MCP tools | The buyer label of today ([Assistants · Common rules](../assistants.md#common-rules)); a chat order whose buyer data has neither name nor phone now reads «Cliente que termina en 321» from the contact's number instead of «Público general» | Nothing new | Receive the contact's number in full or the username: the number is only ever masked as «termina en 321» and the username is never given |
| Buyer | The message and link in WhatsApp | Open the checkout | See the business's internal data (unchanged) |

The number and username stay inside the company, like customer phones, and are never written to logs. The rule «phone numbers are never shown nor synced» of [WhatsApp · Identities](../whatsapp.md#identities) changes to: the verified number and the username of the other party of the chat are synced to core as contact data and shown to the company's sellers; they still never identify a chat or a contact.

## Information that is kept

- **Contact (account data of the company):** current number and username; only the latest value. Not copied into orders. Never logged.
- **Order buyer data:** the name and phone copied from the contact's customer at creation, only when the customer has both; fixed as what was agreed, edited only by the existing customer rules.
- **Link actions:** each **Enviar enlace** that opened WhatsApp is recorded as a «send» link action, like the existing copy, share and open records.
- **Message text and wa.me address:** not stored; built when the seller taps.
- **Phone:** keeps its local number↔LID pairs as today.
- **Before this feature:** existing chat orders keep their empty buyer data; existing contacts have no number or username until their next synced message. No conversion: there are no businesses in production.

## Vocabulary

- contact number: the buyer's WhatsApp number that the linked phone verified; shown «+51 987 654 321».
- username: the buyer's WhatsApp username, shown «@carla.rios».
- buyer data: the order's own copy of the buyer's name and phone (OrderBuyer).
- **Enviar enlace**: opens the buyer's WhatsApp chat with the order message written. Distinct from **Compartir enlace**, which opens the system share sheet with only the link.

## Closed decisions

| Decision | Why |
| --- | --- |
| The LID stays the contact's identity; number and username are contact data | WhatsApp addresses users by LID and a number is not always available (founder, 2026-12-20) |
| The linked phone syncs the verified number and the username to core | Sending the link needs the number in core, on web too (founder, 2026-12-20) |
| A new chat order copies the contact's customer's current name and phone, only when it has both | The business already knows the buyer; the order is the per-order copy (founder, 2026-12-20); both-or-neither keeps **Editar cliente** usable (review gate, 2026-12-20) |
| Display: buyer name, else buyer phone, else contact number, else username | An order is never left unidentified (founder, 2026-12-20) |
| **Enviar enlace** only when the contact has a number, next to **Copiar enlace**; it does not replace **Compartir enlace** | Founder, 2026-12-20 |
| It opens wa.me with the fixed message; the seller sends | Yoyos never sends messages on behalf of the business |
| The message follows the business's country language | Text for the buyer follows the buyer, never the interface (review gate, 2026-12-20) |
| Same review gate as **Copiar enlace** | The link must never go out without the review |

## Acceptance criteria

1. Carla (LID chat, number +51987654321 known by the linked phone) writes «Hola, quiero el polo negro talla M». After sync, her contact in core has number +51987654321; a later message without a number keeps it.
2. The same contact is later reported with +51911222333 and username «carla.rios2»: the order shows «+51 911 222 333» and **Enviar enlace** opens that number; the username is replaced too.
3. Two LID contacts of the same company are both reported with +51987654321: they stay two contacts, each with its own chat and orders.
4. A contact whose phone knows only the LID gets no number; one synced from history with username «carla.rios» shows «@carla.rios».
5. The contact's customer is «Carla Ríos · +51 988 111 222». Her new chat order «Pedido #1042» shows «Carla Ríos» in the web list, web view, mobile history and mobile detail, and its «Cliente» card shows +51 988 111 222.
6. Afterwards the customer's name changes to «Carla R. Ríos»: «Pedido #1042» keeps «Carla Ríos» and shows «Datos actuales del cliente: Carla R. Ríos · +51 988 111 222».
7. The contact's customer is «Carla Ríos» with no phone, and the contact has +51987654321. The new chat order keeps empty buyer data, shows «+51 987 654 321» as buyer and «Datos actuales del cliente: Carla Ríos · sin celular» in «Cliente». On web the seller opens **Editar cliente**, adds billing data leaving «Nombre» and «Celular» empty and saves without the both-or-neither refusal.
8. A contact without customer and with number +51987654321: its order shows «+51 987 654 321» in all four places. With only username: «@carla.rios». With neither: «Cliente del chat de WhatsApp» in the view, «Sin cliente» in the web list, the WhatsApp mark only in mobile history.
9. A chat order whose buyer data holds only the phone +51 977 000 111 shows «+51 977 000 111», not the contact's number.
10. On «Pedido #1042» of a store in Peru with nothing to review, the seller taps **Enviar enlace** on mobile: WhatsApp opens on +51987654321 with «¡Hola! Aquí está tu pedido #1042 de Kira Store. Revísalo y confírmalo aquí: <link>», and a «send» link action is recorded.
11. On web the same tap opens `https://wa.me/51987654321?text=…` in a new tab with the same message. If the browser blocks the tab, no link action is recorded.
12. A store in Brazil sends «Olá! Aqui está o seu pedido #1042 de Kira Store. Revise e confirme aqui: <link>», whatever the seller's interface language. A store in Peru whose seller's phone is set to Portuguese sends the Spanish message.
13. With two items «Con duda», **Enviar enlace** opens «Revisa el pedido #1042» first; after **Confirmar revisión** mobile opens WhatsApp and web focuses **Enviar enlace**, which opens it on the next click.
14. After an **Enviar enlace**, the buyer writes «mejor talla L»: the order changes and the seller gets «Pedido #1042 cambió», as after **Copiar enlace**.
15. A contact without number: the order shows **Copiar enlace** and no **Enviar enlace**. The contact's next message brings +51987654321; when the seller reopens or reloads the order, **Enviar enlace** appears. A cancelled order or a store without link shows no **Enviar enlace**.
16. A phone that cannot open the link shows «No se pudo abrir WhatsApp.» (store in Peru) and records no link action.
17. The order was moved to a customer with phone +51 977 000 111: **Enviar enlace** still opens the contact's +51987654321.
18. On web, the «Sin cliente» filter returns a chat order with empty buyer data whose row shows «+51 987 654 321», and searching «987654321» does not return it.
19. An assistant listing «Pedido #1042» with empty buyer data and contact number +51987654321 shows «Cliente que termina en 321», never the full number nor the username; with no contact number it shows «Público general» as today.

## Questions decided by the review gate

To be confirmed by the founder in the final pull request.

1. **In which language does the message go out?** Decided: the business's country language (Portuguese for Brazil, Spanish otherwise). Decided by the product review gate. Reason: text meant for the buyer already follows the buyer (suggested questions), Yoyos stores no language per seller and mobile takes it from the device, so the interface language could send Portuguese to Peruvian buyers; `Company.country` already exists. Discarded: the seller's interface language, which rested on the false premise that seller-sent texts follow the interface.
2. **When a chat order's contact has neither number nor username, what does it show?** Decided: keep today's texts («Cliente del chat de WhatsApp» in the view, «Sin cliente» in the web list, only the WhatsApp mark in mobile history). Decided by the product review gate. Reason: no new copy, consistent with the current order view and list docs, and the case shrinks as contacts get numbers. Discarded: «Cliente del chat de WhatsApp» everywhere, which changes the web list and mobile history for a shrinking case.
3. **«Sin cliente» filter with rows showing a contact number.** Decided: keep its meaning «no buyer data» and accept that such rows appear under it and that the number is not searchable. Decided by the coordinator. Reason: keeps scope small. Discarded: showing those rows apart or making the contact number searchable.
4. **Web tooltip naming the number.** Decided: no tooltip; the accessible name carries the number. Decided by the product review gate. Reason: the core design system has no tooltip component. Discarded: a native `title` or a new component.
5. **Half customer data at chat order creation.** Decided: copy name and phone only when the customer has both; otherwise copy nothing. Decided by the coordinator following the review gate's blocker. Reason: name and phone go both or neither, and a half copy makes **Editar cliente** refuse every save. Discarded: copying only the name (blocks editing) and changing the both-or-neither rule (widens scope). The «phone without name» case was dropped because the database rules make it impossible (review gate r2).
6. **Assistants and MCP with the contact number.** Decided: the contact number reaches them only masked («Cliente que termina en 321» for a chat order with empty buyer data) and the username never. Decided by the product review gate (r2 suggestion, accepted by the coordinator). Reason: same masking as customer phones; the order stays identifiable in assistant answers. Discarded: keeping «Público general» for those orders, and giving the full number or the username.

The pull request description lists these six decisions so the founder confirms them before merge.
