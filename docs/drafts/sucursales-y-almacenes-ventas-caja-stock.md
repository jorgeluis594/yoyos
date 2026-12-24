# Branches and warehouses: product definition

**Status:** definition ready to implement; the review gate approved it in round 2 and answered the four questions ([below](#questions-decided-by-the-review-gate)), which the founder confirms in the final pull request. 2026-12-24. Todoist 6jFQPqm6r28whQM3. In main today: one warehouse per business ([products.md](../products.md)), one cash register ([cash-register.md](../cash-register.md)), roles and business features ([access.md](../access.md)), stock deduction and waiting orders ([orders.md](../orders.md)), discounts ([discounts.md](../discounts.md)). Changes the first four when merged. Every rule of those documents that is not named here stays as it is.

## Problem and situation

A clothing business has one storage room and three stores: Gamarra, Miraflores and Surco. Yoyos keeps one stock number and one register for all of it. On Saturday the seller in Miraflores sells the last «Polo básico · M» that Yoyos shows, but the unit is in Surco. At night the three drawers are counted against a single expected amount, so S/ 40.00 missing in one store cannot be traced to it. The person who receives merchandise needs an administrator's account to record it, and with it sees costs, payments and settings. Today the owner separates it all in a notebook per store.

## Goal

The administrator creates the business's warehouses and branches and assigns the team. From then on each sale belongs to one branch, takes its stock from that branch's warehouse and, if it is an in-store sale, enters that branch's register.

Hypothesis: with the feature on, each store closes its own register and stock is corrected less by hand. It would show in shifts closed per branch per week and in fewer «Edición de stock» movements.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator setting up the stores | Create warehouses and branches, assign people | Web, also in the phone's browser, like «Equipo» |
| Seller charging at the counter of a store | Sell that store's stock into that store's register | Web («Venta en tienda», «Caja») |
| Seller recording a sale agreed by phone or chat | Record it in their branch | Web and mobile («Nueva venta») |
| Seller whose customer wants a size the store lacks | Know which store has it | Web and mobile (product page) |
| Almacenero receiving merchandise | Record what arrived in their warehouse, without seeing sales or money | Web and mobile (Productos, stock movements, adjustment) |
| Administrator checking a store | See its orders, sales figures and shifts | Web and mobile for orders; web for the register; AI assistant for sales figures |

## First-version scope

- One business feature, «Sucursales y almacenes», off by default, switched by Yoyos like any other ([Access](../access.md#business-features)). It is independent of `in_store_sales`: without that one there are branches and warehouses, but no register.
- Branches: create and edit. Warehouses: create and edit.
- Assignment of sellers to branches and of almaceneros to warehouses, in «Equipo» and in the invitation.
- The role «Almacenero».
- A branch on every order, a register per branch, stock per warehouse.
- Branch filter in sales, in the assistant's sales figures and in earlier shifts.
- Every text in Spanish and Portuguese.

Order of the slices: (1) every business has its main branch inside, nothing visible; (2) warehouses, branches, and stock per warehouse; (3) assignment, sales and register per branch; (4) Almacenero; (5) filters. The feature is switched on for a business only when all five are in.

Meeting point with the administrator's dashboard (6hwh27JQcWXwGvq3): it shows the whole business together, without a branch selector, and its «agotadas» and «stock bajo» counters and the list they open use each variant's total across warehouses, as the product list and the assistant do.

## Out of this version

| Left out | What unblocks it |
| --- | --- |
| Transfers between warehouses. Meanwhile, two adjustments: one that subtracts in the origin and one that adds in the destination | The founder's later task |
| Prices or catalog per branch, goals, replenishment orders, an order served from two warehouses | The founder's request |
| Voucher series per branch. **Real risk:** a boleta issued in Miraflores carries the business's fiscal address and establishment code, as today; the owner should confirm with their accountant whether each store needs its own | The founder's request |
| Deleting, closing or deactivating a branch or a warehouse. One created by mistake is renamed and reused. **Minor risk:** a store that closes stays in the lists | A business that closes a store |
| Moving a saved order to another branch. What can be done is in [A sale in the wrong branch](#a-sale-in-the-wrong-branch). **Real risk:** a delivered sale has no complete correction | Sellers asking for it |
| Choosing another branch for online sales, or routing them by district | Settled by the founder: always the main branch |
| Branch filter in the assistant's **Buscar pedidos** | Owners asking for it. The sales list already filters, and the sales tools give each branch's figures |
| Branches and warehouses screens, and in-store sale, in the app | As today: occasional work and counter work are web |
| Promotions or discount caps per branch | Settled: discounts belong to the whole business |

## Flow

**Setting up** (administrator, web):

1. Yoyos switches the feature on. «Sucursales» appears in the menu, with the branch «Principal» using the warehouse «Principal». All stock, orders and shifts so far are there. Every seller is assigned to «Principal», so nobody stops selling.
2. **Nuevo almacén** three times: «Gamarra», «Miraflores», «Surco». They start with 0 units of everything.
3. **Nueva sucursal** three times, each with name, address, phone and warehouse.
4. **The stock is distributed, not added again.** «Principal» still holds everything, including what is on the shelves of the stores. For each store, one adjustment in «Principal» subtracts what is there («−5») and another in the store's warehouse adds it («+5»), in that order, so no unit is counted twice, not even between the two. Up to 50 variants per adjustment. Whoever prefers counting types each warehouse's real count on the product page, starting with «Principal».
5. In «Equipo», **Editar acceso**: Rosa sells in Miraflores; Luis sells in Gamarra and Surco; Pedro becomes Almacenero of «Principal». It goes after the stock, because a store at 0 cannot charge at the counter.

Example: 30 polos in «Principal», 5 of them in Miraflores and 5 in Surco. At the end: «Principal» 20, Miraflores 5, Surco 5, total 30, the same as at the start.

**Selling in a store:** Rosa opens «Venta en tienda». It says «Miraflores», her only branch, with nothing to choose. She opens the register of Miraflores with S/ 100.00, scans a polo and charges S/ 45.00. The stock leaves the warehouse Miraflores, the money enters that register, and the ticket carries that store's address and phone.

**Selling with several branches:** Luis opens «Venta en tienda» for the first time in that browser and reads «¿En qué sucursal estás?» with Gamarra and Surco. He chooses once; the browser remembers it and the screen always shows it, with **Cambiar**.

**Receiving merchandise:** Pedro opens the app, Productos → **Movimientos de stock** → **Nuevo ajuste**. The warehouse is «Principal», his only one. He adds 24 units and saves. Paid orders waiting for those units in branches that use «Principal» are deducted, oldest first.

**Buying online:** a buyer orders in the catalog. The order is born in the main branch and takes its stock from that branch's warehouse.

## Screens

**«Sucursales» (web, administrators; menu entry after «Equipo»):**

- Two lists on one page. «Sucursales»: name, address, phone, «Almacén: Miraflores», and «Recibe los pedidos en línea» on the main one. «Almacenes»: name and which branches use it, or «Sin sucursal». Main actions **Nueva sucursal** and **Nuevo almacén**; each row has **Editar**.
- Branch form: «Nombre» (required, up to 60 characters), «Dirección» (optional, up to 200), «Teléfono» (optional, up to 30), «Almacén» (required, design-system select; preselected when there is only one). Under address and phone: «Salen en el ticket de esta sucursal.».
- Warehouse form: «Nombre» (required, up to 60 characters).
- Under «Almacenes», while one of them has never had a movement: «Un almacén nuevo empieza en 0. Si parte de tu stock ya está ahí, réstalo del almacén donde figura y súmalo en el nuevo. Si solo lo sumas, quedará contado dos veces.», with **Nuevo ajuste**.
- Repeated name, ignoring case, accents and spaces, against the same list: «Ya tienes una sucursal con ese nombre.» / «Ya tienes un almacén con ese nombre.», next to the field. A branch and a warehouse may share a name.
- Changing the warehouse of a branch asks first: «¿Cambiar el almacén de Miraflores?», «Desde ahora sus ventas descuentan de Surco. Los pedidos que aún no descontaron stock también lo harán de ahí. Los ya descontados no cambian.», **Cambiar almacén** / **Conservar almacén**.
- For the main branch the same dialog adds: «Tu catálogo mostrará el stock de Surco. Lo que no haya ahí aparecerá agotado.»; and when the new warehouse has no stock at all: «Surco no tiene stock: todo tu catálogo aparecerá agotado.».
- Loading: skeleton. Load failure: «No pudimos cargar tus sucursales.» with **Reintentar**. There is no empty state: the main branch and warehouse always exist.
- Success as a toast: «Sucursal guardada.», «Almacén guardado.».
- Up to 20 branches and 20 warehouses per business (initial value, adjustable). At the limit the button is disabled with «Llegaste al máximo de 20 sucursales.» / «… 20 almacenes.».

**«Equipo» (web):**

- Under each seller, their branches («Miraflores»); under each almacenero, their warehouses; an administrator shows «Todas las sucursales».
- **Cambiar rol** becomes **Editar acceso**: the role, then «Sucursales» for a seller or «Almacenes» for an almacenero. At least one is required: «Elige al menos una sucursal.» / «Elige al menos un almacén.». With only one, it comes chosen.
- The invitation form asks the same. For a seller the main branch comes chosen.
- With more than one chosen: «En la app, Luis necesita la última versión para vender en varias sucursales. Con una anterior no podrá guardar ventas ahí.» (for an almacenero, «… para ajustar varios almacenes. Con una anterior no podrá guardar ajustes ahí.»). Reason: an app already installed cannot explain it ([Installed mobile apps](#installed-mobile-apps)).
- A reactivated person returns with the role and the branches or warehouses they had.
- Turning a seller or administrator into Almacenero warns in conditional, as the other role changes do: if WhatsApp chats arrive through that person's phone, they will stop, so another person should link WhatsApp first.

**Branch of the sale («Venta en tienda», «Caja» and «Nueva venta» on web; «Nueva venta» on mobile):**

- «Sucursal: Miraflores» at the top. **Cambiar** only with more than one branch. The choice is remembered on that device for that account and shared by the three web screens. An administrator can choose any and starts in the main one. A seller with several is asked once: «¿En qué sucursal estás?».
- Products, stock and stock warnings are those of that branch's warehouse.
- Changing branch with products in the sale keeps them, reads the new stock and marks the short lines. In «Venta en tienda» it also takes that branch's register; if closed, the opening form appears over the sale, as today. It cannot be changed while a charge or a save is unanswered.
- The confirmation names it: the charging dialog is titled «Cobrar en Miraflores», and the review of «Nueva venta» in the app shows «Sucursal: Miraflores» above **Guardar**. Reason: the branch is remembered and a delivered sale cannot be moved.

**«Caja» (web):** the register of the chosen branch, titled «Caja · Miraflores». «Turnos anteriores» adds the branch to each row and a filter «Sucursal» («Todas las sucursales» by default).

**Product list (web and mobile):** the stock is the total of all warehouses, «Stock total: 37». For an almacenero, the total of their warehouses.

**Product page (web and mobile):**

- «Stock por almacén»: one line per warehouse with its units for each variant («Miraflores 3 · Principal 24 · Surco 0»). This is where a seller looks up other stores.
- It is part of the variant: in the web panel of the open variant and in the app's expanded row, one warehouse per line, so it fits a 390 px screen with any number of variants. A product without options shows it under its stock.
- While it loads, a skeleton in its place. If it fails, «No pudimos cargar el stock por almacén.» with **Reintentar**; the rest of the page works and no figure is shown as 0.
- For the administrator, a select «Almacén» sits next to the stock fields and says which count is being edited; it starts in the main branch's warehouse. It is disabled while there are unsaved stock counts, with «Guarda o descarta los cambios primero.».
- In a new product or a «Nueva» row the initial stock goes to the chosen warehouse; the others start at 0.

**«Movimientos de stock» and «Nuevo ajuste» (web and mobile):**

- History: a filter «Almacén» («Todos los almacenes») and the warehouse on each row. The resulting stock is that warehouse's.
- Adjustment: «Almacén» is the first field and one adjustment touches only one. It comes chosen with the filtered warehouse, or the person's only one; otherwise it must be chosen before adding variants. Changing it keeps the rows and reads their current stock again.
- An almacenero sees only the movements of their warehouses. «Pedido #1042» is text for them, not a link.

**Sales list (web and mobile):** a filter «Sucursal» (several, by default none, meaning all). Rows do not change.

**Saved order (web and mobile):** it always says its branch and the warehouse its figures come from.

| Order | What it says |
| --- | --- |
| Info line | «11 dic, 3:05 p. m. · Miraflores · Venta en tienda» |
| «Entrega», stock not deducted | «Sale del almacén Miraflores» |
| «Entrega», stock deducted | «Stock descontado del almacén Miraflores», also when its branch uses another one today. It is where the goods are picked up |
| Waiting | Title «Esperando stock en el almacén Miraflores»; the lines as today, «Polo básico (M): 4 en el pedido, hay 3.» |
| Deducted, with units an edit added still missing | The same title and lines, with the warehouse it was deducted from |
| Deducting | «Ya hay stock en el almacén Miraflores para este pedido; se descontará en menos de un minuto.» |
| Reason that blocks shipping or delivering | «Para enviar falta stock de Polo básico (M) en el almacén Miraflores.», and the same with «entregar» |
| Ship or deliver refused because stock changed | «No hay stock suficiente en el almacén Miraflores para enviar este pedido.» |

The assistant uses the same sentences in an order's readiness. A cancelled order names no warehouse.

**Almacenero's version:** web menu Inicio and Productos; app tabs Inicio and Productos, and an Inicio without orders. Products open read-only, without purchase price, with **Nuevo ajuste** in the stock movements.

**Ticket:** under the business name, the branch's name, address and phone, omitting what is empty. With boleta or factura, the fiscal address stays and the branch lines are added.

## Rules

| Aspect | Behavior |
| --- | --- |
| Branch and warehouse | A branch is where it is sold; a warehouse, where the goods are. A branch uses exactly one warehouse. Several branches may share one, and a warehouse may have no branch |
| Main branch | Every business has one, always the same. It can be renamed and its warehouse changed. It receives catalog and WhatsApp orders |
| Branch of an order | Every order has one, fixed when it is created. Catalog and WhatsApp orders: the main one, whoever works on them. In-store sale: the one whose register charges it |
| Branch of a sale recorded by hand («Nueva venta») | The branch the seller is in, also when it was agreed by WhatsApp. **This row is the only place that decides it**; the rest of the document follows from it |
| Orders and shifts from before | Stay in the main branch |
| Who may sell where | A seller, only in their branches; an administrator, in all. Core refuses the rest. In the in-store sale «Vendedor» offers the people who can sell in that branch |
| What is not limited by branch | A seller sees every order and can edit, collect, ship or deliver any of them, as today. The order keeps its branch and warehouse whoever works on it |
| Warehouse of an order | Until its stock is deducted, the current warehouse of its branch. Once deducted, the warehouse it left from, forever: cancelling, lowering or removing returns there, and units an edit adds are taken or waited for there |
| Changing a branch's warehouse | Applies at once. Orders not yet deducted, waiting ones included, use the new warehouse; a paid one that now fits is deducted within about a minute. Deducted orders do not change. An open shift does not matter |
| Waiting orders | As today, but per warehouse. An adjustment that adds, a cancellation or an edit that returns units serves at once the orders waiting on that warehouse, from every branch that uses it, oldest first. A typed count is not a restock: the orders it covers are deducted within about a minute |
| Shared warehouse | Gamarra and Surco on one warehouse with 3 units: Gamarra sells 2 and both see 1. Their sales and registers stay apart |
| Movements | Per warehouse. For each variant, in each warehouse, the sum of movements equals its stock |
| Deleting a variant | Its stock must be 0 in every warehouse; the other conditions do not change. If it is not, it can be deactivated, as today, and the reason names where: «Tiene 3 unidades en Surco.» |
| Register | One per branch, each with at most one open shift. Several branches can have their shift open at once. Shift, expense and closing rules do not change |
| Prices, discounts, customers, payment methods, numbering | Of the whole business. Orders keep one sequence |
| Delivery | The pickup point and the label sender are the business's. The buyer never sees branches or warehouses |

### A sale in the wrong branch

Luis is in Surco, but the browser still says Gamarra and he charges there: the stock leaves Gamarra and the sale is in Gamarra's register, while the goods and the cash are in Surco. Nobody can move the sale. What can be done depends on whether it was delivered:

| Sale | Correction | What stays wrong |
| --- | --- | --- |
| Delivery pending | An administrator voids its confirmed payments and cancels it, which returns the units to the warehouse they left; it is recorded again in the right branch | The cancelled order stays in the list. If it had a boleta or factura, cancelling does not void it, as today: it stays issued, and a second one for the new order would document the same sale twice. The cancel dialog already warns about it |
| Delivered, in-store sales included | It cannot be cancelled. An administrator corrects **the stock** with two adjustments: adds the units in Gamarra and subtracts them in Surco | The sale counts in Gamarra. If it was an in-store sale paid in cash, Gamarra's register closes short and Surco's closes over by the same amount: S/ 45.00 |

For a delivered sale the way out is partial, and the document says so instead of offering one: voiding the payment and charging again in Surco would fix both registers while Gamarra's shift is open, but would leave the first order «Por cobrar» and count the sale twice. The protection is before charging: the branch is always on screen and in the title of the dialog that charges.

### Where a single stock number is shown today

| Place | With the feature on |
| --- | --- |
| Product list | Total of all warehouses |
| Product page | Per warehouse |
| Product picker, its «Con stock» filter, scan and stock warnings of a sale | The warehouse of the sale's branch |
| Saved order: short lines, «Esperando stock», ship and deliver | The warehouse of the order, named |
| Public catalog: «Agotado», quantity limit, **Continuar** | The warehouse of the main branch. A unit that is only in Surco shows as «Agotado» |
| WhatsApp orders | The warehouse of the main branch. Items are still added with zero stock, and the chat never states stock |
| AI assistant, **Buscar productos** and stock levels | Total of all warehouses. **Ver producto** adds the units per warehouse |
| AI assistant, writing stock | The warehouse is named. If it is missing and there are several, nothing changes and the answer lists them. **Crear producto** without a warehouse uses the main branch's and says so |
| AI assistant, an order's readiness | The warehouse of the order, named |

### Sales figures

The web has no sales report today; the figures are in the assistant's **Resumen de ventas**, **Lo más vendido** and **Productos sin ventas**. Each accepts a branch, and without one covers the whole business. A sale counts in the branch of its order, with the same definitions as today. **Productos sin ventas** with a branch lists the products that branch did not sell and that have stock in its warehouse, and shows that warehouse's stock; without a branch, the total. The weekly publications view does not change: it compares online content with the whole business.

## States

The feature, seen from the business:

| State | What is seen | How it works |
| --- | --- | --- |
| Off, never used | Nothing. Web and app are the same as today | Everything is in the main branch and its warehouse, both «Principal» |
| On | This document | This document |
| Off after use | No branch or warehouse is named: no menu entry, filters, selectors or ticket lines. Each stock number is that of the main branch's warehouse | See below |

Off after use:

- New sales, whoever records them, go to the main branch, its warehouse and its register. Sellers assigned only to other branches sell there too, so nobody is left without selling.
- Orders of other branches stay in the list. The ones not deducted use the main branch's warehouse, because nobody could restock the other one. Cancelling or editing a deducted order still returns the units to the warehouse they left.
- «Turnos anteriores» lists only the main branch's shifts. Those of the others are kept.
- Deleting a variant with units in a warehouse that is not shown is refused with «Tiene unidades en otro almacén. Puedes desactivarla.».
- Stock, open shifts, branches and assignments of the rest are kept, not shown, and return when the feature is switched on again.
- «Almacenero» is no longer offered in «Equipo». Whoever has it keeps it, visible in their row so the administrator can change it, and keeps working only if the main branch's warehouse is one of theirs. Otherwise they read the no-warehouse notice below.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Branch, warehouse or access not sent | «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.», with what was typed | Repeat without risk |
| The same, without an answer | «No sabemos si se guardó.» and the list is read again. Repeating never creates a second one | Check the list or repeat |
| The seller lost that branch while selling | Nothing is recorded: «Ya no vendes en Miraflores. Elige otra sucursal.». The sale stays | Choose another branch, or ask the administrator |
| The chosen «Vendedor» does not sell in that branch | Nothing is recorded; the field is marked | Choose another |
| A sale kept without connection in the new app, whose branch the seller no longer has when it is sent | It carries the branch it was made in and never changes by itself. It is not recorded and waits in «Nueva venta» as «Venta no guardada», with «Ya no vendes en Miraflores. Elige otra sucursal.» | Review it, choose another branch and save |
| The almacenero lost that warehouse while adjusting | Nothing is saved: «Ya no tienes acceso a este almacén.». The rows stay | Choose another warehouse |
| The branch's warehouse changed during a sale | The sale is recorded with the new one. An in-store sale short of stock is refused, with its lines marked | Correct and charge again |
| Subtraction above what that warehouse has | As today, naming it: «En Miraflores quedan 3. No puedes restar 5.» | Lower it or change the warehouse |
| Branches cannot be read when selling | «No pudimos cargar tus sucursales.»; the sale does not start in an assumed one | **Reintentar** |

An unanswered charge, sale or adjustment is verified as today; repeating it uses the same branch or warehouse as the first attempt.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Administrador | Everything | Everything, in every branch and warehouse | — |
| Vendedor | Every order; stock of every warehouse; the open register of their branches | Sell and use the register in their branches; work on any existing order | Sell or open a register in another branch; adjust stock; see «Sucursales» |
| Almacenero | Products without purchase price; stock and movements of their warehouses | Adjust the stock of their warehouses; print product labels | See orders, customers, payments, register or chats; edit products or type a count; see other warehouses |
| Buyer | The same as today | The same as today | Know that branches or warehouses exist |

Almacenero has two permissions: seeing products and stock movements, and adjusting stock.

**People without an assignment.** The screens never leave one: «Equipo» requires at least one, and a seller who never had one chosen (from before the feature, or invited before it) belongs to the main branch. If it happens anyway, access is never assumed:

- Seller without a branch: orders and products work; «Nueva venta», «Venta en tienda» and «Caja» say «No tienes una sucursal asignada.», «Pídeselo a quien administra la tienda.».
- Almacenero without a warehouse: Productos says «No tienes un almacén asignado.», «Pídeselo a quien administra la tienda.», with no stock.

A change of branches or warehouses applies on the person's next action. Core checks the assignment on every sale, register action and adjustment; another business's branch or warehouse answers as one that does not exist.

## Installed mobile apps

An app installed before this feature neither shows nor sends a branch or a warehouse. The rule: **when the person has only one, it is used; when they have several, nothing is recorded in one they were not told about.** What can only happen in one place keeps working for everyone.

| Person | Only one | Several |
| --- | --- | --- |
| Seller | New sales enter their branch, and the stock shown is that warehouse's | Cannot record new sales in that app |
| Almacenero | Adjusts their warehouse and sees its stock | Cannot save adjustments in that app |
| Administrator (has them all) | While the business has one branch, sells as today; while it has one warehouse, adjusts and edits counts as today | With several branches, cannot record new sales in that app; with several warehouses, cannot save adjustments, counts or an initial stock above 0 |

With several, the stock shown in products and in the sale is the total of all warehouses; for an almacenero it is only the sum of their own, as in the new version, never the business's. Everything else works as today: seeing and working on any existing order (each already has its branch and warehouse), WhatsApp and its orders, customers, and editing a product without touching its stock.

What someone with several reads:

- **New sale:** nothing is recorded and the screen keeps it whole, with «No se pudo confirmar la venta. Revisa el intento antes de volver a enviar.».
- **Adjustment:** nothing is saved and the rows stay, with «No se guardó el ajuste. Revisa las cantidades y la nota.».
- **Count of a variant, or a new product with stock:** nothing is saved, not even the other changes of that save, and what was typed stays.
- That app cannot say the reason, because its texts are already on the phone. That is why «Equipo» says it when assigning, and «Sucursales» says it to the administrator when the second branch or warehouse is saved: «Para vender o ajustar stock desde la app, actualízala a la última versión.». The remedy is updating the app or using the web in the phone's browser.
- The refusal must be one that app reads as final. It treats a reason it does not know as a lost answer, and would leave the sale retrying forever or the adjustment locked in doubt.

**A sale that app kept without connection,** also one made before the feature was switched on or before a second branch was assigned: when it arrives, a person with one branch has it recorded there. With several it is not recorded or retried; it waits on the phone as «Venta no guardada» in «Nueva venta», with its products, customer and payments. After updating, the person opens it, chooses the branch and saves it with the same identity, so it can never be recorded twice.

- **Almacenero's other tabs:** Pedidos and WhatsApp remain as tabs, show no data, and say that the role does not allow the action. The almacenero's invitation shows as «Vendedor», because the app does not know the new role and would otherwise fail to read any invitation; on joining, they are Almacenero.
- With the feature off, never used, nothing changes in any app.
- **Switched off after use,** the table above does not apply: everything happens in the main branch, so whoever could not sell in an installed app for having several branches sells again there, into the main branch and its warehouse, and an administrator adjusts and edits counts of that warehouse. The stock shown is that warehouse's. An almacenero follows [Off after use](#states).

## Information that is kept

| Data | How it is kept |
| --- | --- |
| Branch of an order and of a shift | Fixed. The name shown is the current one |
| Warehouse an order was deducted from | Fixed from the deduction |
| Name, address and phone on the ticket | Current: the ticket is drawn each time, as today with the business name |
| Summary of a closed shift | Fixed, as today |
| Branch the person is in | Preference of that device and account; not kept on the server |
| Who changed a branch, a warehouse or an assignment | Not kept, like role changes today |

## Vocabulary

- **Branch** «Sucursal» («Filial»): where it is sold.
- **Main branch** «Principal» at first: the one that receives online sales.
- **Warehouse** «Almacén» («Depósito»): where the merchandise is and the stock is counted.
- **Almacenero** («Estoquista»): the role that sees and adjusts the stock of its warehouses.
- **Online sale:** an order born in the catalog or in a WhatsApp chat.

## Closed decisions

| Decision | Why |
| --- | --- |
| Branch and warehouse are different concepts | Stores share a warehouse, and a warehouse may not sell (founder) |
| One warehouse per branch | An order never leaves from two places (founder) |
| Online sales always go to the main branch, without a setting | One known place for them (founder) |
| One register per branch, never per person | Several people charge in the same drawer (founder) |
| A feature off by default; every business has a main branch inside | One way of working inside, and nothing visible for a single store (founder) |
| Sellers see every order of the business | Only where they sell and charge is limited (founder) |
| Stock returns to the warehouse it left | The merchandise is there, even if the branch changed warehouse (founder) |
| Discounts belong to the whole business | Settled in the task (founder) |

## Acceptance criteria

1. Warehouse «Principal» has 20 polos, Miraflores 5 and Surco 5. Rosa charges 2 in Miraflores: Miraflores has 3, the others do not change, and S/ 90.00 enters only the register of Miraflores.
2. Gamarra and Surco share a warehouse with 3 units. Gamarra sells 2: both show 1. Each register has only its own sales.
3. A catalog order paid in full belongs to the main branch and deducts from its warehouse, even if Rosa, of Miraflores, approves the payment.
4. A unit that exists only in Surco shows as «Agotado» in the catalog, «1» in the list's total and «Surco 1» on the product page.
5. An order of Miraflores deducts 2 units from the warehouse Miraflores. The branch moves to Surco. Cancelling the order returns 2 to Miraflores; Surco does not change.
6. In the same case, adding 1 unit to the order takes it from Miraflores, or waits for it there.
7. A paid order waits for 4 units in Miraflores, which has 1. The branch moves to Surco, which has 10: within about a minute it is deducted from Surco.
8. Pedro adds 24 units to «Principal»: only orders waiting on «Principal» are served, oldest first.
9. Rosa sends a sale, an opening of register or an expense for Surco directly to the server: refused and nothing is recorded.
10. Pedro sends an adjustment of Surco: refused. Orders, customers, payments, register and purchase prices are refused to him too.
11. A branch or warehouse of another business behaves as one that does not exist, when reading and when writing.
12. For every variant, the sum of movements equals the stock in each warehouse after sales, cancellations, edits, adjustments and count edits.
13. Luis, with Gamarra and Surco, chooses Surco once; on returning to «Venta en tienda», «Caja» or «Nueva venta» in that browser he is in Surco.
14. Rosa builds a sale and the administrator takes Miraflores from her: charging records nothing, and she keeps the sale and reads why.
15. Turning the feature on in a business with 3 sellers: all three sell in the main branch without anyone touching «Equipo».
16. With the feature off, every screen of web and app is the same as before this change.
17. Switching it off after use: Rosa's next sale goes to the main branch and register; the open shift and stock of Miraflores come back when it is switched on.
18. In an app installed before, Rosa (only Miraflores) records a sale: it belongs to Miraflores and takes its stock. Luis (Gamarra and Surco) tries: nothing is recorded in either, the sale stays on his screen and is not retried by itself. After updating, he chooses Surco and it is recorded once.
19. In an app installed before, Pedro sees and adjusts his warehouse, and Pedidos shows no data.
20. The ticket of a sale in Miraflores carries its address and phone. Without a phone, that line is not printed.
21. **Resumen de ventas** of each branch for the same dates adds up to the one of the whole business.
22. In an app installed before, an administrator of a business with 4 warehouses saves an adjustment or a count: no warehouse changes. Editing only the price is saved.
23. A sale Luis kept without connection in the old app, sent when he already has two branches: it is not recorded and waits as «Venta no guardada» with everything it had.
24. Setting up with 30 polos in «Principal»: after subtracting 5 and adding 5 for Miraflores, and the same for Surco, the product list says 30 at the end and never more than 30 on the way.
25. An order of Miraflores was deducted from the warehouse Miraflores and the branch now uses Surco: the order says «Stock descontado del almacén Miraflores», on web and mobile.
26. The list says «Stock total: 27» and an order waits: it says «Esperando stock en el almacén Miraflores» and «4 en el pedido, hay 3».
27. A cash sale of S/ 45.00 charged in Gamarra instead of Surco cannot be cancelled. With the two adjustments both stocks are right; the sale stays in Gamarra.
28. With the feature switched off after use, Luis (Gamarra and Surco) records a sale in an app installed before: it enters the main branch and takes stock from its warehouse.
29. In an app installed before, an almacenero with Gamarra 5 and Surco 5, in a business with 30 units, reads 10.
30. Changing the main branch to a warehouse without stock warns that the whole catalog will show as sold out before it is applied.

## Questions decided by the review gate

All four were decided by the product reviewer in round 1 and accepted by the coordinator, 2026-12-24; round 2 approved the document with no open questions. The founder confirms them in the final pull request.

| Question | Answer and reason | Discarded |
| --- | --- | --- |
| 1. Branch of a sale recorded by hand in «Nueva venta» | The one the seller is in. The founder's sentence on online sales names catalog and WhatsApp orders, and a seller sells only in their branches. It does not settle a sale agreed by WhatsApp and typed by hand. **Asked to the founder in chat, no answer yet; the gate's answer applies** | Always the main branch: a seller of Miraflores would sell another branch's stock. If the founder prefers it, the row «Branch of a sale recorded by hand» changes and «Nueva venta» loses its branch selector |
| 2. Branch filter of the sales reports | The assistant's three sales tools, the sales list and the earlier shifts. They are the places with sales figures today | Only the list and the shifts: no total per branch. A new web report: overlaps with the dashboard |
| 3. Stock in the product list | The total, with the detail on the product page. The same number for everyone, equal to the dashboard's counters | The stock of the person's branch: two people would read different numbers |
| 4. Orders not yet deducted when a branch changes warehouse | They use the new one. No order waits on a warehouse its branch left | Keeping the previous one |

## Open items

To be resolved in implementation: how each request of the app and the web names its branch or warehouse, and how the installed app is told apart. For the technical draft: the refusal an installed app receives must be one it reads as final and has no message of its own for, because another would give the person a wrong reason (`INVALID_ORDER` and `INSUFFICIENT_STOCK` have theirs). `INVALID_INPUT` meets both for sales, and for adjustments it gives the text quoted above.

Decided unless objected:

- Changing a sale's branch keeps its products and reads the new stock. A saved order cannot change branch, and a delivered one has only a partial correction.
- A seller can edit, collect, ship and deliver orders of any branch, as today; only recording new sales and using the register are limited.
- On switching the feature on, every current seller is assigned to the main branch. «Equipo» requires at least one branch per seller and one warehouse per almacenero.
- Units added to an order already deducted come from the warehouse it was deducted from.
- The main branch can change its name and warehouse; the catalog then shows the stock of the new one, and the dialog warns about it.
- Switched off after use: new sales and orders not yet deducted use the main branch and its warehouse; the rest is kept and returns when switched on.
- Older installed app: a person with one branch or warehouse works in it; with several, new sales, adjustments and counts are refused until they update, and «Equipo» and «Sucursales» say so.
- An older installed app shows an Almacenero invitation as «Vendedor»; on joining, the role is the correct one.
- The almacenero records adjustments but does not type counts, and does not see other warehouses or orders to dispatch.
- The assistant must name the warehouse to change a stock count when there are several.
- «Sucursales» is managed on the web only, like «Equipo».
- Branches and warehouses are created and edited, not deleted or closed.
- The ticket shows the branch's current address and phone, also when an old sale is printed again.
- Up to 20 branches and 20 warehouses per business (initial value).
- The assistant's **Buscar pedidos** does not filter by branch in this version.
