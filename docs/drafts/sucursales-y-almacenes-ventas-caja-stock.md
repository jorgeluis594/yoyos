# Branches and warehouses: product definition

**Status:** draft with open questions (four, at the end; the document is written with the recommended option of each). 2026-12-24. Todoist 6jFQPqm6r28whQM3. In main today: one warehouse per business ([products.md](../products.md)), one cash register ([cash-register.md](../cash-register.md)), roles and business features ([access.md](../access.md)), stock deduction and waiting orders ([orders.md](../orders.md)), discounts ([discounts.md](../discounts.md)). Changes the first four when merged. Every rule of those documents that is not named here stays as it is.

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

Meeting point with other tasks: the administrator's dashboard (6hwh27JQcWXwGvq3) shows the whole business together, without a branch selector.

## Out of this version

| Left out | What unblocks it |
| --- | --- |
| Transfers between warehouses. Meanwhile, two adjustments: one that subtracts in the origin and one that adds in the destination | The founder's later task |
| Prices or catalog per branch, goals, replenishment orders, an order served from two warehouses | The founder's request |
| Voucher series per branch. **Real risk:** a boleta issued in Miraflores carries the business's fiscal address and establishment code, as today; the owner should confirm with their accountant whether each store needs its own | The founder's request |
| Deleting, closing or deactivating a branch or a warehouse. One created by mistake is renamed and reused. **Minor risk:** a store that closes stays in the lists | A business that closes a store |
| Moving a saved order to another branch. One recorded in the wrong branch is cancelled and recorded again | Sellers asking for it |
| Choosing another branch for online sales, or routing them by district | Settled by the founder: always the main branch |
| Branches and warehouses screens, and in-store sale, in the app | As today: occasional work and counter work are web |
| Promotions or discount caps per branch | Settled: discounts belong to the whole business |

## Flow

**Setting up** (administrator, web):

1. Yoyos switches the feature on. «Sucursales» appears in the menu, with the branch «Principal» using the warehouse «Principal». All stock, orders and shifts so far are there. Every seller is assigned to «Principal», so nobody stops selling.
2. **Nuevo almacén** three times: «Gamarra», «Miraflores», «Surco». They start with 0 units of everything.
3. **Nueva sucursal** three times, each with name, address, phone and warehouse.
4. In «Equipo», **Editar acceso**: Rosa sells in Miraflores; Luis sells in Gamarra and Surco; Pedro becomes Almacenero of «Principal».
5. The merchandise of each store is recorded with **Nuevo ajuste**, choosing its warehouse.

**Selling in a store:** Rosa opens «Venta en tienda». It says «Miraflores», her only branch, with nothing to choose. She opens the register of Miraflores with S/ 100.00, scans a polo and charges S/ 45.00. The stock leaves the warehouse Miraflores, the money enters that register, and the ticket carries that store's address and phone.

**Selling with several branches:** Luis opens «Venta en tienda» for the first time in that browser and reads «¿En qué sucursal estás?» with Gamarra and Surco. He chooses once; the browser remembers it and the screen always shows it, with **Cambiar**.

**Receiving merchandise:** Pedro opens the app, Productos → **Movimientos de stock** → **Nuevo ajuste**. The warehouse is «Principal», his only one. He adds 24 units and saves. Paid orders waiting for those units in branches that use «Principal» are deducted, oldest first.

**Buying online:** a buyer orders in the catalog. The order is born in the main branch and takes its stock from that branch's warehouse.

## Screens

**«Sucursales» (web, administrators; menu entry after «Equipo»):**

- Two lists on one page. «Sucursales»: name, address, phone, «Almacén: Miraflores», and «Recibe los pedidos en línea» on the main one. «Almacenes»: name and which branches use it, or «Sin sucursal». Main actions **Nueva sucursal** and **Nuevo almacén**; each row has **Editar**.
- Branch form: «Nombre» (required, up to 60 characters), «Dirección» (optional, up to 200), «Teléfono» (optional, up to 30), «Almacén» (required, design-system select; preselected when there is only one). Under address and phone: «Salen en el ticket de esta sucursal.».
- Warehouse form: «Nombre» (required, up to 60 characters).
- Repeated name, ignoring case, accents and spaces, against the same list: «Ya tienes una sucursal con ese nombre.» / «Ya tienes un almacén con ese nombre.», next to the field. A branch and a warehouse may share a name.
- Changing the warehouse of a branch asks first: «¿Cambiar el almacén de Miraflores?», «Desde ahora sus ventas descuentan de Surco. Los pedidos que aún no descontaron stock también lo harán de ahí. Los ya descontados no cambian.», **Cambiar almacén** / **Conservar almacén**.
- Loading: skeleton. Load failure: «No pudimos cargar tus sucursales.» with **Reintentar**. There is no empty state: the main branch and warehouse always exist.
- Success as a toast: «Sucursal guardada.», «Almacén guardado.».

**«Equipo» (web):**

- Under each seller, their branches («Miraflores»); under each almacenero, their warehouses; an administrator shows «Todas las sucursales».
- **Cambiar rol** becomes **Editar acceso**: the role, then «Sucursales» for a seller or «Almacenes» for an almacenero. At least one is required: «Elige al menos una sucursal.» / «Elige al menos un almacén.». With only one, it comes chosen.
- The invitation form asks the same. For a seller the main branch comes chosen.
- Turning a seller or administrator into Almacenero warns in conditional, as the other role changes do: if WhatsApp chats arrive through that person's phone, they will stop, so another person should link WhatsApp first.

**Branch of the sale («Venta en tienda», «Caja» and «Nueva venta» on web; «Nueva venta» on mobile):**

- «Sucursal: Miraflores» at the top. **Cambiar** only with more than one branch. The choice is remembered on that device for that account and shared by the three web screens. An administrator can choose any and starts in the main one. A seller with several is asked once: «¿En qué sucursal estás?».
- Products, stock and stock warnings are those of that branch's warehouse.
- Changing branch with products in the sale keeps them, reads the new stock and marks the short lines. In «Venta en tienda» it also takes that branch's register; if closed, the opening form appears over the sale, as today. It cannot be changed while a charge or a save is unanswered.

**«Caja» (web):** the register of the chosen branch, titled «Caja · Miraflores». «Turnos anteriores» adds the branch to each row and a filter «Sucursal» («Todas las sucursales» by default).

**Product list (web and mobile):** the stock is the total of all warehouses, «Stock total: 37». For an almacenero, the total of their warehouses.

**Product page (web and mobile):**

- «Stock por almacén»: one line per warehouse with its units for each variant («Miraflores 3 · Principal 24 · Surco 0»). This is where a seller looks up other stores.
- For the administrator, a select «Almacén» sits next to the stock fields and says which count is being edited; it starts in the main branch's warehouse. It is disabled while there are unsaved stock counts, with «Guarda o descarta los cambios primero.».
- In a new product or a «Nueva» row the initial stock goes to the chosen warehouse; the others start at 0.

**«Movimientos de stock» and «Nuevo ajuste» (web and mobile):**

- History: a filter «Almacén» («Todos los almacenes») and the warehouse on each row. The resulting stock is that warehouse's.
- Adjustment: «Almacén» is the first field and one adjustment touches only one. It comes chosen with the filtered warehouse, or the person's only one; otherwise it must be chosen before adding variants. Changing it keeps the rows and reads their current stock again.
- An almacenero sees only the movements of their warehouses. «Pedido #1042» is text for them, not a link.

**Sales list and order (web and mobile):** a filter «Sucursal» (several, by default none, meaning all) and the branch in the order's info line: «11 dic, 3:05 p. m. · Miraflores · Venta en tienda». Rows of the web list do not change.

**Almacenero's version:** web menu Inicio and Productos; app tabs Inicio and Productos, and an Inicio without orders. Products open read-only, without purchase price, with **Nuevo ajuste** in the stock movements.

**Ticket:** under the business name, the branch's name, address and phone, omitting what is empty. With boleta or factura, the fiscal address stays and the branch lines are added.

## Rules

| Aspect | Behavior |
| --- | --- |
| Branch and warehouse | A branch is where it is sold; a warehouse, where the goods are. A branch uses exactly one warehouse. Several branches may share one, and a warehouse may have no branch |
| Main branch | Every business has one, always the same. It can be renamed and its warehouse changed. It receives catalog and WhatsApp orders |
| Branch of an order | Every order has one, fixed when it is created. Catalog and WhatsApp: the main one. In-store sale and «Nueva venta»: the one the seller is in (question 1) |
| Orders and shifts from before | Stay in the main branch |
| Who may sell where | A seller, only in their branches; an administrator, in all. Core refuses the rest. In the in-store sale «Vendedor» offers the people who can sell in that branch |
| What is not limited by branch | A seller sees every order and can edit, collect, ship or deliver any of them, as today. The order keeps its branch and warehouse whoever works on it |
| Warehouse of an order | Until its stock is deducted, the current warehouse of its branch. Once deducted, the warehouse it left from, forever: cancelling, lowering or removing returns there, and units an edit adds are taken or waited for there |
| Changing a branch's warehouse | Applies at once. Orders not yet deducted, waiting ones included, use the new warehouse (question 4); a paid one that now fits is deducted within about a minute. Deducted orders do not change. An open shift does not matter |
| Waiting orders | An increase in a warehouse serves the orders waiting on that warehouse, from every branch that uses it, oldest first |
| Shared warehouse | Gamarra and Surco on one warehouse with 3 units: Gamarra sells 2 and both see 1. Their sales and registers stay apart |
| Movements | Per warehouse. For each variant, in each warehouse, the sum of movements equals its stock |
| Deleting a variant | Its stock must be 0 in every warehouse; the other conditions do not change |
| Register | One per branch, each with at most one open shift. Several branches can have their shift open at once. Shift, expense and closing rules do not change |
| Prices, discounts, customers, payment methods, numbering | Of the whole business. Orders keep one sequence |
| Delivery | The pickup point and the label sender are the business's. The buyer never sees branches or warehouses |

### Where a single stock number is shown today

| Place | With the feature on |
| --- | --- |
| Product list | Total of all warehouses (question 3) |
| Product page | Per warehouse |
| Product picker, its «Con stock» filter, scan and stock warnings of a sale | The warehouse of the sale's branch |
| Saved order: short lines, «Esperando stock», ship and deliver | The warehouse of the order |
| Public catalog: «Agotado», quantity limit, **Continuar** | The warehouse of the main branch. A unit that is only in Surco shows as «Agotado» |
| WhatsApp orders | The warehouse of the main branch. Items are still added with zero stock, and the chat never states stock |
| AI assistant, **Buscar productos** and stock levels | Total of all warehouses. **Ver producto** adds the units per warehouse |
| AI assistant, writing stock | The warehouse is named. If it is missing and there are several, nothing changes and the answer lists them. **Crear producto** without a warehouse uses the main branch's and says so |
| AI assistant, an order's readiness | The warehouse of the order |

### Sales figures

The web has no sales report today; the figures are in the assistant's **Resumen de ventas**, **Lo más vendido** and **Productos sin ventas**. Each accepts a branch, and without one covers the whole business (question 2). A sale counts in the branch of its order, with the same definitions as today. The weekly publications view does not change: it compares online content with the whole business.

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
- Stock, open shifts, branches and assignments of the rest are kept, not shown, and return when the feature is switched on again.
- «Almacenero» is no longer offered in «Equipo». Whoever has it keeps it, visible in their row so the administrator can change it, and keeps working only if the main branch's warehouse is one of theirs. Otherwise they read the no-warehouse notice below.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Branch, warehouse or access not sent | «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.», with what was typed | Repeat without risk |
| The same, without an answer | «No sabemos si se guardó.» and the list is read again. Repeating never creates a second one | Check the list or repeat |
| The seller lost that branch while selling | Nothing is recorded: «Ya no vendes en Miraflores. Elige otra sucursal.». The sale stays | Choose another branch, or ask the administrator |
| The chosen «Vendedor» does not sell in that branch | Nothing is recorded; the field is marked | Choose another |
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

An app installed before this feature does not know branches. It keeps working with one rule: **what it does not say is done in the person's default branch or warehouse**, and the stock it shows is that same one, so what it reads and what it changes always match.

| Person | Default |
| --- | --- |
| Administrator | The main branch and its warehouse |
| Seller | The main branch if it is theirs; otherwise the oldest of theirs |
| Almacenero | The main branch's warehouse if it is theirs; otherwise the oldest of theirs |

- **Seller with one branch:** the sale enters the correct branch with the correct stock. Only the name is missing.
- **Seller with several:** sales always enter the default one. To sell in another they update the app or use the web.
- **Administrator:** the count they edit and the adjustment they save are of the main branch's warehouse.
- **Almacenero:** Productos, movements and adjustments work. Pedidos and WhatsApp remain as tabs, show no data, and say that the role does not allow the action. Their invitation shows as «Vendedor», because the app does not know the new role and would otherwise fail to read any invitation; on joining, they are Almacenero.
- A sale kept without connection and sent later follows the same rule when it arrives.
- With the feature off, nothing changes in any app.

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
- **Online sale:** an order born in the catalog or in a WhatsApp chat. One a seller records by hand is not.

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
18. In an app installed before, Rosa (only Miraflores) records a sale: it belongs to Miraflores and takes its stock. An administrator edits a count: only the main branch's warehouse changes.
19. In an app installed before, Pedro sees and adjusts his warehouse, and Pedidos shows no data.
20. The ticket of a sale in Miraflores carries its address and phone. Without a phone, that line is not printed.
21. **Resumen de ventas** of each branch for the same dates adds up to the one of the whole business.

## Open items and questions

To be resolved in implementation: how each request of the app and the web names its branch or warehouse, and how the installed app is told apart.

Questions (answer with the option number):

1. Which branch does a sale recorded by hand in «Nueva venta» belong to?
   (1) The branch the seller is in. Recommended: the task says a seller sells only in their branches, and online sales are those of the catalog and WhatsApp. A seller of Miraflores takes stock from Miraflores.
   (2) Always the main branch. A single place for everything outside the counter, but a seller outside the main branch could not record it, or would take stock from a branch that is not theirs.

2. Where does the branch filter of the sales reports go, given that the web has no sales report?
   (1) In the AI assistant's three sales tools, besides the sales list and the earlier shifts. Recommended: it covers every place that has sales figures today, without new screens.
   (2) Only in the sales list and the earlier shifts. Less work; no total per branch, except for in-store sales in each shift.
   (3) A new web report of sales by branch. It answers best how each store is doing, but adds a screen that overlaps with the dashboard tasks.

3. Which stock does the product list show?
   (1) The total of all warehouses, with the detail per warehouse on the product page. Recommended: one number that means the same for everyone, and nothing to choose.
   (2) The stock of the branch the person is in. More direct for a seller at the counter, but the same product shows different numbers to two people, and the list needs a branch selector.

4. When a branch changes warehouse, what happens to its orders that have not deducted stock yet, paid and waiting ones included?
   (1) They use the new warehouse. Recommended: a single rule, and no order waits on a warehouse the branch no longer uses.
   (2) They keep the previous one. Respects where the goods were expected, but each order must remember a warehouse before taking anything from it, and may wait for merchandise that will not arrive there.

Decided unless objected:

- Changing a sale's branch keeps its products and reads the new stock. A saved order cannot change branch.
- A seller can edit, collect, ship and deliver orders of any branch, as today; only recording new sales and using the register are limited.
- On switching the feature on, every current seller is assigned to the main branch. «Equipo» requires at least one branch per seller and one warehouse per almacenero.
- Units added to an order already deducted come from the warehouse it was deducted from.
- The main branch can change its name and warehouse; the catalog then shows the stock of the new one.
- Switched off after use: new sales and orders not yet deducted use the main branch and its warehouse; the rest is kept and returns when switched on.
- Older installed app: whatever does not name a branch goes to the main one if the person has it, otherwise to their oldest. A seller with several needs the new app or the web to choose.
- An older installed app shows an Almacenero invitation as «Vendedor»; on joining, the role is the correct one.
- The almacenero records adjustments but does not type counts, and does not see other warehouses or orders to dispatch.
- The assistant must name the warehouse to change a stock count when there are several.
- «Sucursales» is managed on the web only, like «Equipo».
- Branches and warehouses are created and edited, not deleted or closed.
- The ticket shows the branch's current address and phone, also when an old sale is printed again.
