# Resolving products from the chat on mobile: product definition

**Status:** draft with open questions (25/12/2026). Complements [message-to-order](../message-to-order.md), [order-review](../order-review.md), [whatsapp](../whatsapp.md) and [order-view](../order-view.md), which describe what exists. Todoist task 6jG83jMcVGg4F9w3; its decisions are the founder's. Approved mockups: `.impeccable/mocks/resolver-productos-chat/`; their names, prices and stock are sample data.

## Problem and situation

Lucía sends a photo of a black polo during a live: «Quiero este también». Two polos look like it, so Yoyos leaves the product unresolved. The seller, on the phone with the chat open, already knows which one it is, but the app only offers a question to send or tells them to add it from the web. They wait for an answer they do not need, or look for a computer while other buyers write. If the photo matched nothing there is not even a pending, only a notice that is easily lost. An existing order has the same limit: on the phone, products can be removed or their quantity changed, never added.

## Goal

The seller resolves any product Yoyos could not add without leaving the conversation, and adds products to a saved order from the phone. Hypothesis: most products to resolve end by the seller's hand and within minutes, instead of waiting for the buyer or expiring. It would show in how many end added by the seller, added by a buyer message, not added or expired.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller answering a buyer in the chat, often during a live | Say which product, size or color it is and go on | App, WhatsApp chat |
| Seller whose buyer asks for one more thing after the order exists | Add it without a computer | App, order detail |
| Seller looking at the same order on the web | See the current products and what is still unresolved | Web, unchanged |
| Buyer | Receive the correct order; answer a question only when needed | WhatsApp and the order link, unchanged |

## First-version scope

- One action at a time above the chat's text box for three cases: doubtful product, missing size or color (any variant attribute), unrecognized product.
- Search, ask, add, not add and undo from the chat.
- **Agregar producto** in the app's order detail, for orders of any origin.
- The bottom menu hidden inside a conversation; **Enviar link** hidden while something is unresolved.
- Spanish and Portuguese, light and dark, large font sizes, screens from 360 wide.

Meeting point with branches and warehouses (PR 717): the stock shown is that of the warehouse the order leaves from. This feature only shows that figure and adds no branch or warehouse control.

## Out of this version

| Item | What unblocks it |
| --- | --- |
| Merging the Ventas and WhatsApp lists; editing delivery or payment from the chat | Their own tasks |
| Changing the size or color of a line already in the order | Its own task; meanwhile the seller adds the right one and removes the other with **Editar** |
| Automatic replies | Modo live |
| Changes in how the AI recognizes products | Its own evaluation |
| Web changes | Its own task |
| Resolving without connection | A decision on deferred changes for orders |

## Flow

1. Lucía's photo matches «Polo básico» and «Polo premium». Her message is highlighted with «Producto por elegir», the strip says «1 producto por resolver» and **Enviar link** is not there.
2. Above the text box: «¿Cuál de estos quiere?» with both products. The seller taps «Polo premium».
3. The action becomes «¿Color y talla?». What Lucía already said is marked. The seller marks «Negro» and «M», leaves the quantity at 1 and presses **Agregar · S/ 49.00**.
4. Core confirms. The total goes from S/ 25.00 to S/ 74.00, «Agregaste Polo premium · Negro · M» with **Deshacer** appears under the message, and the next product to resolve takes the place of the action. With none left, **Enviar link** returns.

Other paths:

- **The product is not among the options:** **Buscar otro** opens the search; choosing a product leads to step 3.
- **Nothing was recognized:** the action starts at **Buscar**, **Preguntar** or **No agregar**.
- **Only the size is missing:** the flow starts at step 3.
- **The seller does not know:** **Preguntar** puts the question in the text box; the seller edits and sends it. The action stays until it is resolved.
- **The seller leaves halfway:** nothing is saved; on return the action starts again with what the buyer said.
- **From the order detail:** **Agregar producto** → search → step 3 → the detail with the product and the new total.

## Screens

**The action in the chat:**

- It sits between the messages and the text box, over no message: the list gets shorter, and the last message can always be read by scrolling. It never covers the text box. With large fonts or many options its content scrolls inside, and **Agregar** stays visible.
- One action is shown, that of the oldest buyer message. A newer one never replaces the one on screen.
- The message of the shown action is highlighted with a border, a tint and «Producto por elegir», in the three cases. The other messages wait without a highlight. When that message is not on screen, the action offers **Ver mensaje**, which scrolls to it. The chat still opens on its last message, or on the notice's.
- The arrow shrinks it to one line and expands it again. It shrinks by itself when the keyboard opens and expands when it closes, unless the seller had shrunk it. The line reads «Elegir producto», «Elegir color y talla» (the missing attributes) or «Producto no reconocido».
- While it loads or cannot be loaded, no action is shown and the chat works as today; it is read again when the chat refreshes. **Enviar link** is also withheld until it is known that nothing is unresolved.

| Case | Title | Content | Controls |
| --- | --- | --- | --- |
| Doubtful product | «¿Cuál de estos quiere?» | Up to 4 products with photo, name and price. Two fit side by side; with more, they slide sideways and the cut card shows there are more | A tap on a product, **Buscar otro**, **Preguntar**, **No agregar** |
| Missing size or color | «¿Color y talla?», «¿Talla?» (the product's missing attributes; with more than two, «Elige las opciones») | Product with photo, name and price; one group per attribute; quantity | **Agregar · S/ 49.00**, **Cambiar**, **Preguntar**, **No agregar** |
| Product without options, chosen from the cards or the search | «¿Cuántas unidades?» | Product and quantity | The same |
| Unrecognized product | «No reconocimos el producto» | Nothing else | **Buscar** (main), **Preguntar**, **No agregar** |
| The product stopped being sold or was hidden meanwhile | «Producto no disponible» | Its name | **Buscar** (main), **Preguntar**, **No agregar** |

**Choosing size, color and quantity** (the same in the chat and in the order detail):

- What the buyer said arrives marked, quantity included. An attribute with a single value arrives marked. Nothing else is preselected.
- Each value of the last attribute shows the stock of its combination with the values already marked: «6 en stock» or «Sin stock». Without the other values, it shows no figure. A combination that is not sold is disabled with «No disponible».
- **Agregar** shows quantity × current price, with volume prices and promotions. While a value is missing it reads **Agregar**, disabled. While it saves, it reads «Agregando…» and nothing in the action can be pressed.
- **Cambiar** returns to the options, or opens the search when there are none.
- If the strip shows an order that no longer accepts products from the chat (paid, for example), the action says «Se agregará a un pedido nuevo.».

**Buscar producto** (sheet over the chat or the order detail):

- From the chat, «Lucía pidió» with the photo or text of the message stays visible above the search field; without a name, «El cliente pidió». From the order detail that block is not there.
- Each result: photo (initials without one), name, «2 colores · 4 tallas» and price, «Desde S/ 45.00» when variants differ. Other attributes read «Material: 3»; a product without options shows no second line.
- It opens with the first products of the catalog and an empty field, with the keyboard closed. Up to 20 results.
- States: «Buscando productos…»; «No encontramos «polo».»; «Todavía no hay productos.»; «No se pudo cargar el catálogo.» with **Reintentar**, keeping the text; «Mostrando los primeros 20. Escribe más para afinar la búsqueda.».
- Closing it returns to the action as it was.

**Under the resolved message:** «Agregaste Polo premium · Negro · M», with «· ×2» above one unit, and **Deshacer**. The person who did it reads «Agregaste…»; the others, «Se agregó…». After **No agregar**: «No se agregó este producto.» and **Deshacer**. If the seller's choice created the order, the message also carries today's «Creó el pedido #1049». A message that left two products shows one line for each.

**Order strip:** the second line reads «1 producto por resolver» / «2 productos por resolver» instead of the payment status while something is unresolved, and **Enviar link** disappears. When nothing is left, both return without the seller doing anything.

**Conversation:** the bottom menu is hidden while a conversation is open and returns on leaving it. An order opened from the chat keeps the menu, as today. On iPhone, where the app cannot send, the action takes the bottom of the chat and **Preguntar** copies the question («Pregunta copiada»).

**Order detail:** **Agregar producto** is the last row of «Productos», under the lines. It saves at once, one product at a time, and returns to the detail with «Se agregó Polo premium · Negro · M.» and the new total. Lines show the product's photo, or its initials without one; the rest of the card stays as it is. While **Editar** is open the row is not shown, so two ways of saving are never mixed. Where products are locked, the row is absent and the current lock text explains it.

## Rules

### What is to be resolved

| Aspect | Behavior |
| --- | --- |
| Doubtful product and missing variant | Exactly today's pendings. What Yoyos applies with certainty, or «Con duda», keeps being applied without an action. |
| Unrecognized product | A buyer's photo or text that asks for a product and that today sends «Producto no reconocido» now also leaves a product to resolve. That includes a photo with several products, which leaves one. A text that asks for two unknown products leaves two. |
| What does not become an action | Everything that today sends another notice («uno más» without saying of what, quantity above 99, a change to a closed order, a product no longer sold, a payment request) and the misses that today are silent because the catalog cannot be searched yet. |
| Life | Today's, for the three cases. With an open order, until that order stops being open for messages. Without one, 7 days from the last change. At most 10 per chat; an 11th ends the least recently changed. An ended one disappears and never returns. |
| Existing chats | Pendings alive on release show their action. Photos that were not recognized before release do not. |
| Notices | The same as today, once per message. Notice and action coexist. |
| What counts in the strip | Every product to resolve alive in the chat, also those a review already showed. A review does not resolve anything. |
| No order in the strip | There is no strip and no count; the action is shown the same. Resolving it creates the order and the strip appears. |
| Strip of an order that is already closed | It shows the count and hides **Enviar link** like any other: the rule is of the chat, not of the order. |

Example: order #1048 is paid and Lucía sends another photo that is not recognized. The strip of #1048 says «1 producto por resolver»; adding the product creates #1049, as her message would have done.

### Resolving

| Aspect | Behavior |
| --- | --- |
| Effect of adding | The same as if the buyer had given the missing data: the product goes to the chat's open order, or creates one under today's rules. The price the buyer mentioned stays as a note. |
| Seller of a created order | The person who resolved it. |
| No «Con duda» | What the seller chose carries no mark, even if the product to resolve had one. |
| Order review | A seller's choice is not something to review and does not open the review by itself. Changes made by messages keep asking for it on **Enviar link**. |
| Quantity | 1 to 9999, the limit of the seller's edits. A variant already in the order grows on its line. |
| Price | The current one when core saves it, with volume prices and promotions. The line of a product already in the order follows today's edit rules. |
| Stock | Informative; it reserves nothing. A variant without stock can be added, and the order follows today's waiting rules. The figure is that of the order's warehouse; without an open order, that of the main branch's warehouse, where chat orders belong. |
| Options Yoyos proposes | Only products on sale and not hidden. If a doubtful product is left with one option, that one is shown; with none, the action is «Producto no disponible». |
| **Preguntar** | It adds the suggested question below what is already written, never twice, and opens the keyboard. It is in the buyer's language and speaks of what is on screen: which product, which size of the chosen product, or the name of the product in the photo. It sends nothing. |
| **Preguntar** after choosing the product | The chosen product is saved in what is to be resolved, so an answer «M» completes it. Until then, a tap on a product is only on screen. |
| **No agregar** | It ends that product only and does not touch the order. No confirmation, because it can be undone. |
| «Listo» | If the buyer had said «listo» and the seller resolves the last product, no «Pedido #N listo» is sent: the seller is in the chat and sees **Enviar link** return. The remembered «listo» ends there. |

### Never twice

| Situation | Behavior |
| --- | --- |
| Double tap or retry | The product is added once. |
| Another seller or a buyer message resolved it first | Nothing is added. The action disappears and the chat shows how it ended. |
| A buyer message changed it without finishing it (gave the color, asked for 3) | Nothing is added. The action shows the new data, keeps the seller's choices that still apply and says «El cliente escribió mientras elegías. Revisa y agrega de nuevo.». |
| The buyer's answer arrives after the seller resolved it | The buyer's next message, when it only gives what was missing, is the answer to that product and never adds another unit. If it matches what the seller added, nothing changes. If it differs (the seller added M and she says «L»), nothing changes and the seller gets «Revisa el chat». A message that asks for more («otro igual en L») is a new request. |
| The chosen variant entered the order after the message was sent, by another message or by hand | The app asks «El pedido ya tiene Polo premium · Negro · M. ¿Agregar otro?» with **Agregar otro** / **No agregar**. |
| The buyer answers about an unrecognized product | Question 1. The document assumes its recommended option: if the seller sent the question from **Preguntar**, the buyer's next message that adds a product or leaves one to resolve takes the place of the unrecognized one. Otherwise it stays until the seller decides. |

### Undoing

| Aspect | Behavior |
| --- | --- |
| Effect | It takes out only what that choice added and the product is to be resolved again, with its action, its earlier life and the remembered «listo». What the same message added by itself stays. |
| When | Under today's conditions for undoing a message: the order open for messages, that product not changed later, and at least one product left. |
| The only product of the order | It cannot be undone: «Dejaría el pedido sin productos.» replaces **Deshacer**. The seller adds the right one and removes the other, or the order is cancelled. |
| Not available | While the order is open, the reason replaces **Deshacer**. Afterwards, the line stays without it. |
| **No agregar** | It can be undone while the product would still be alive. |
| Confirmation | None in the chat: undoing brings the action back. |
| Undoing the original message | Refused with today's «Un cambio posterior tocó este producto.» until the seller's choice is undone. |

### Adding from the order detail

| Aspect | Behavior |
| --- | --- |
| Which orders | Those whose products can be edited today: neither shipped, delivered, completed nor cancelled. A paid order accepts it and shows the balance; an order confirmed by the buyer keeps its confirmation and its link shows the new total. A boleta or factura does not change. |
| Changes made meanwhile | Adding does not overwrite other lines, so an edit or a message that arrived first does not block it. |
| Products to resolve | Adding from the detail resolves none: the chat keeps its action. |
| Undoing | With **Editar** → **Quitar**; there is no **Deshacer**. |

### Web and installed apps

- The web shows today's points and buttons. A product resolved from the app disappears from its «Por resolver» and appears in the order; the addition is its own row in «Cambios por mensajes», undone under the same conditions.
- Unrecognized products are shown only in the app's chat (question 2).
- Apps already installed keep today's chat, question boxes and **Enviar link**. A product resolved from an updated phone is seen there as resolved.

## States

| State | Meaning | What triggers it | What the seller sees |
| --- | --- | --- | --- |
| To resolve | A request of the buyer that needs a person | A buyer message; undoing | The action when its turn comes; it counts in the strip |
| Added | It is in the order | The seller or a buyer message | «Agregaste…» or today's order mark |
| Not added | It was declined | **No agregar**, or the buyer | «No se agregó este producto.» if it was the seller; nothing if it was the buyer |
| Ended | It lost its life | The order closed, 7 days, the limit of 10 | Nothing |

Transitions: to resolve → added, not added or ended; added or not added by the seller → to resolve, with **Deshacer**. Ended is final.

## When something fails

It applies to adding, not adding, undoing and adding from the detail. Nothing is shown as done before core confirms it.

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Success | The new total, the line under the message and the next action | Go on, or **Deshacer** |
| Success at another price | The same, and «El precio cambió: se agregó a S/ 52.00.» | Settle it in the chat |
| Not sent | «No se guardó. Revisa tu conexión e inténtalo de nuevo.», with everything chosen intact | Press again |
| In doubt | «No sabemos si se guardó. Verificando…»; the action is blocked and the chat can still be used | Wait. If the check fails, **Comprobar de nuevo** |
| The variant stopped being sold | «L / Azul ya no está disponible.», the value disabled and the rest intact | Choose another |
| Quantity above the limit | «Máximo 9999 unidades.» | Lower it |
| The order closed meanwhile (the buyer paid) | The action disappears with «El pedido #1048 ya no acepta productos desde el chat.» | Add it from the order detail |
| The order was shipped or cancelled meanwhile, from the detail | Today's lock text, and the detail is reloaded | None |
| Undoing is no longer possible | The reason, and nothing changes | Correct it with **Editar** |

Leaving the chat while a change is in doubt does not lose it: on return the chat shows the real state.

## Who sees and does what

| Actor | Can do | Cannot |
| --- | --- | --- |
| Administrator and seller | Resolve, not add, ask and undo in the chats they attend; add from the detail of any order they can edit | See or touch chats, products or orders of another company |
| Warehouse keeper | — | See chats or orders, as today |
| Buyer | Answer, and see the current order in the link | See options, stock or what is to be resolved |

No new permission: attending chats and selling cover it. Company and person come from the session.

## Information that is kept

- With the chat: the unrecognized product to resolve, with its message and quantity and never the buyer's words, for the same life as the others.
- With the order: that a person added the product for that message, who and when. Name, variant and price are copied as in any line.
- Always current: options, prices and stock shown while choosing.
- Not kept: taps not saved, the search text, and whether the action is shrunk.

## Texts

Spanish is the source. The remaining texts are the current ones of the app.

| Spanish | Portuguese |
| --- | --- |
| «Producto por elegir» | «Produto a escolher» |
| «1 producto por resolver» / «2 productos por resolver» | «1 produto a resolver» / «2 produtos a resolver» |
| «¿Cuál de estos quiere?» | «Qual destes o cliente quer?» |
| «¿Color y talla?» / «Elige las opciones» / «¿Cuántas unidades?» | «Cor e tamanho?» / «Escolha as opções» / «Quantas unidades?» |
| «No reconocimos el producto» / «Producto no reconocido» | «Não reconhecemos o produto» / «Produto não reconhecido» |
| «Producto no disponible» | «Produto indisponível» |
| **Buscar otro** / **Buscar** / **Preguntar** / **No agregar** | **Buscar outro** / **Buscar** / **Perguntar** / **Não adicionar** |
| **Cambiar** / **Agregar · S/ 49.00** / «Agregando…» | **Trocar** / **Adicionar · R$ 49,00** / «Adicionando…» |
| **Ver mensaje** / **Deshacer** | **Ver mensagem** / **Desfazer** |
| «6 en stock» / «Sin stock» / «No disponible» | «6 em estoque» / «Sem estoque» / «Indisponível» |
| «Elegir producto» / «Elegir color y talla» | «Escolher produto» / «Escolher cor e tamanho» |
| «Buscar producto» / «Lucía pidió» / «El cliente pidió» | «Buscar produto» / «Lucía pediu» / «O cliente pediu» |
| «Agregaste…» / «Se agregó…» / «No se agregó este producto.» | «Você adicionou…» / «Foi adicionado…» / «Este produto não foi adicionado.» |
| «Se agregará a un pedido nuevo.» | «Será adicionado a um pedido novo.» |
| «El pedido ya tiene Polo premium · Negro · M. ¿Agregar otro?» / **Agregar otro** | «O pedido já tem Polo premium · Negro · M. Adicionar outro?» / **Adicionar outro** |
| «El cliente escribió mientras elegías. Revisa y agrega de nuevo.» | «O cliente escreveu enquanto você escolhia. Revise e adicione de novo.» |
| «No se guardó. Revisa tu conexión e inténtalo de nuevo.» | «Não foi salvo. Verifique sua conexão e tente de novo.» |
| «No sabemos si se guardó. Verificando…» | «Não sabemos se foi salvo. Verificando…» |
| «El precio cambió: se agregó a S/ 52.00.» | «O preço mudou: foi adicionado a R$ 52,00.» |
| «El pedido #1048 ya no acepta productos desde el chat.» | «O pedido #1048 não aceita mais produtos pelo chat.» |
| **Agregar producto** | **Adicionar produto** |

Catalog names and values are never translated. A screen reader announces the title of a new action, each option with its price and stock, and each result. State is never told by color alone.

## Vocabulary

- **Product to resolve** («producto por resolver»): what [message-to-order](../message-to-order.md) calls a pending, now also for an unrecognized product.
- **Action:** the block above the text box that resolves one of them. It has no name in the interface.
- **Doubtful product** and **«Con duda»** are different: the first is not in the order; the second is, and is marked for review.

## Closed decisions

| Decision | Why |
| --- | --- |
| One action at a time, oldest first | The seller resolves without choosing where to start |
| Help is asked only when there is doubt | What Yoyos knows needs no tap |
| **Preguntar** only fills the text box | Yoyos never writes to the buyer by itself |
| **Enviar link** is absent from the chat while something is unresolved | A link must not go out missing a product |
| A variant without stock can be added | Orders are already saved and charged without stock |
| An unrecognized product has the life of any pending | An old message must not block the link forever |
| The seller's choice is final and carries no mark | The seller is who resolves the doubt |

## Acceptance criteria

1. Order #1048 has S/ 25.00. A photo matches two polos; the seller chooses Polo premium, Negro, M, quantity 1: the order has it once, the total is S/ 74.00, the line has no «Con duda» and **Enviar link** returns.
2. A photo matches four products: the four can be reached by sliding, on a screen 360 wide.
3. The buyer wrote «en negro» and the size is missing: «Negro» arrives marked and only the size is chosen.
4. Size XL has no stock: it reads «Sin stock», can be added, and the order waits for stock under today's rules.
5. A photo that matches nothing shows «No reconocimos el producto»; with **Buscar**, the photo stays visible, and the chosen product is added.
6. A photo that matches nothing in a chat without an order: the action is shown without a strip; adding the product creates the order and the strip appears.
7. Two products to resolve: the strip says 2, the oldest is shown, then the other, and **Enviar link** appears only after the second.
8. **Preguntar** with «Hola Lucía» already written leaves both texts in the box, sends nothing, and the action is one line above the keyboard.
9. The seller chooses Polo premium, presses **Preguntar**, sends the question and the buyer answers «negro M»: the order has it once and the action is gone.
10. **No agregar** leaves order and total equal; **Deshacer** brings the action back.
11. **Deshacer** after adding returns the total to S/ 25.00 and the action comes back.
12. The added product is the order's only one: «Dejaría el pedido sin productos.» replaces **Deshacer**.
13. The buyer answers «M» while the seller presses **Agregar** with M: the product is once, whichever arrives first.
14. The seller added M and the buyer's answer «L» arrives: the order keeps M and the seller gets «Revisa el chat».
15. Two sellers resolve the same product at once: one is saved, and the other sees how it ended.
16. A double tap, and a retry after a lost answer, leave the product once.
17. Without connection, **Agregar** says it was not saved, keeps color, size and quantity, and the total does not change.
18. The buyer pays while the seller chooses: the action disappears and the paid order does not change.
19. Seven days without an order: the product to resolve disappears and no longer hides **Enviar link** of a later order.
20. From the detail of a manual order, **Agregar producto** adds a product and updates the total; on a shipped order the row is not there.
21. Adding a product to a paid order from the detail leaves the difference as balance.
22. With branches and warehouses, the figures are those of the order's warehouse, not the total.
23. The keyboard and the action cover neither the text box nor the last message, 360 wide and with large fonts, light and dark, in Spanish and Portuguese.
24. The bottom menu is hidden in the conversation and returns on leaving it.
25. An installed app from before this change keeps showing its chat and question boxes without errors.

## Open items and questions

Questions (answer with the option number):

1. The buyer sent a photo Yoyos did not recognize and later writes a product's name. Does that name answer the photo?
   (1) Only if the seller asked with **Preguntar**. Recommended: the usual path closes by itself, and «y también una gorra» does not erase the photo's request. If the seller asked outside the app, they close it with one tap.
   (2) Never. The seller always closes it by hand, also after every answered question; **Enviar link** stays hidden meanwhile.
   (3) Always. No taps, but a request for something else silently erases the photo's.

2. Where are unrecognized products seen, besides the chat?
   (1) Only in the app's chat. Recommended: the web does not change, as the task asks. Taking the link from the order detail, on the app or the web, does not warn about them, the same as today.
   (2) Also in «Por resolver» of the detail and the review, app and web. The link never goes out without a warning, but it needs a web change and support for installed apps.

3. Do hidden products appear in the search?
   (1) Yes in **Buscar** and **Agregar producto**, never among the options Yoyos proposes. Recommended: «Nueva venta» and the web already let the seller sell them, and today's notice tells them they can add it.
   (2) No, nowhere. A hidden product can be added only from the web, and that notice's text has to change.

4. Messages that leave no product to resolve («uno más» without saying of what) also show today's question box under them. Does it stay for those?
   (1) Yes, only for those. Recommended: they have no action, so removing it would lose the question.
   (2) No, the box disappears from the chat. A cleaner chat, but the seller writes those questions from scratch.

Decided unless objected:

- A buyer's text that names something the catalog does not have also becomes «No reconocimos el producto», not only photos.
- Without an order in the strip there is no count; the action is shown the same.
- The count includes what a review already showed: a review does not resolve anything.
- With a paid order in the strip, a new product to resolve also hides **Enviar link**, and adding it creates another order.
- If the buyer answers something different after the seller already added, the order does not change and the seller gets «Revisa el chat».
- If the chosen product entered the order after the message, the app asks before adding another.
- **No agregar** leaves a line with **Deshacer**, and undoing in the chat asks for no confirmation.
- The only product of an order cannot be undone, as today.
- Resolving the last product after a «listo» sends no notice.
- What the seller chooses does not open the order review.
- **Agregar producto** in the detail saves at once, one product at a time, and is not shown while editing.
- The lines of the app's order detail show the product's photo, as in the mockup.
- Only the message of the shown action is highlighted, with **Ver mensaje** when it is off screen.
- On iPhone, **Preguntar** copies the question.
