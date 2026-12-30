# Branches and warehouses

A business with several stores sells each one from its own goods and counts each one's own drawer. Every order belongs to one branch, takes its stock from that branch's warehouse and, if it is an in-store sale, enters that branch's [register](cash-register.md). It is the business feature `branches_and_warehouses` («Sucursales y almacenes»), off by default ([Access](access.md#business-features)) and independent of the in-store sale: without that one there are branches and warehouses but no register. Every text is in Spanish and Portuguese.

Code: `apps/core/src/features/branches/` (branches, assignments, where a person works), `apps/core/src/features/products/` (warehouses, stock, movements), `apps/mobile/src/features/branches/`; contract `shared/contracts/branches.ts`, limits `shared/place-limits.ts`; `Branch`, `BranchAssignment`, `WarehouseAssignment`, `Warehouse` and the view `BranchStockWarehouse` in `apps/core/prisma/`.

## Vocabulary

| Term | Meaning |
| --- | --- |
| Branch («Sucursal», «Filial») | Where it is sold |
| Main branch («Principal» at first) | The one that receives online sales |
| Warehouse («Almacén», «Depósito») | Where the goods are and the stock is counted |
| Warehouse keeper («Almacenero», «Estoquista») | The [role](access.md#roles-and-permissions) that sees and adjusts the stock of its warehouses |
| Online sale | An order born in the catalog or in a WhatsApp chat |

## Rules

| Aspect | Rule |
| --- | --- |
| Branch and warehouse | Two concepts: a branch uses exactly one warehouse, several branches may share one and a warehouse may have no branch. Reason: stores share a storage room, a warehouse may not sell, and an order never leaves from two places |
| Main branch | Every business has exactly one, also with the feature off, and it is always the same one. It can be renamed and its warehouse changed. The main warehouse is the one it uses; a warehouse carries no mark of its own. Reason: one way of working inside, and nothing visible for a single store |
| Limits | Up to 20 branches and 20 warehouses (initial values, adjustable). Created and edited, never deleted or closed; one created by mistake is renamed and reused |
| Whole business | Prices, catalog, discounts, customers, payment methods, order numbering and vouchers. A boleta or factura of any branch carries the business's fiscal address and establishment code. The pickup point and the label sender are the business's too, and the buyer never sees branches or warehouses |
| Branch of an order | Every order has one, fixed when it is created and kept whoever works on it. Catalog and WhatsApp orders belong to the main branch, without a setting, so they land in one known place. An in-store sale belongs to the branch of the register that charges it. A sale recorded by hand («Nueva venta») belongs to the branch the seller is in, also when it was agreed by WhatsApp, because a seller sells only in their branches |
| Who may sell where | A seller, only in their branches; an administrator, in all. Core checks the assignment on every sale and register action |
| What is not limited by branch | A seller sees every order and edits, collects, ships and delivers any of them |
| Warehouse of an order | Until its stock is deducted, the current warehouse of its branch. Once deducted, the warehouse it left from, for good: cancelling, lowering or removing returns units there, and units an edit adds are taken or waited for there. Reason: the goods are there, even if the branch changed warehouse |
| Changing a branch's warehouse | Applies at once and rewrites no order. Orders not yet deducted, waiting ones included, use the new one, and a paid one that now fits is deducted within about a minute. No order waits on a warehouse its branch left. An open shift does not matter |
| Shared warehouse | Gamarra and Surco on one warehouse with 3 units: Gamarra sells 2 and both see 1. Their sales and registers stay apart |
| Label printer | Each branch has its own [store printer](dispatch-preparation.md#stores-printer) for order labels, set up by whoever prints them there. With the feature off it is the main branch's |
| Waiting orders | Per warehouse: a restock serves at once the orders waiting on that warehouse, from every branch that uses it, oldest first ([Orders · Stock deduction](orders.md#stock-deduction)) |
| Moving goods between warehouses | Two adjustments: one subtracts in the origin and one adds in the destination |

## Where a person works

| Person | Branches they sell in | Warehouses whose stock they see and adjust |
| --- | --- | --- |
| Administrator | All | All |
| Seller | The assigned ones | Sees all; adjusts none |
| Warehouse keeper | None | The assigned ones |

- Assignments are explicit and made in [«Equipo»](access.md#team). A seller who never had a branch chosen (who joins without one, or sold before the business used branches) belongs to the main one.
- A person without an assignment is never assumed to have one. A seller without a branch works on orders and products, cannot print order labels, and «Nueva venta», «Venta en tienda» and «Caja» say «No tienes una sucursal asignada.», «Pídeselo a quien administra la tienda.». A warehouse keeper without a warehouse reads «No tienes un almacén asignado.» with no stock.
- A change of assignment applies on the person's next action. A screen already open keeps the places it loaded until a refusal or a reload.
- A branch or warehouse that does not exist, belongs to another business or is not the person's gets the same refusal, when reading and when writing, so the answer reveals nothing.

## With the feature off

| State | What is seen | How it works |
| --- | --- | --- |
| Never switched on | Nothing about branches or warehouses, on web or app | Everything is in the main branch and its warehouse |
| On | This document | This document |
| Switched off after use | No branch or warehouse is named: no menu entry, filters, selectors or ticket lines. Each stock number is that of the main branch's warehouse | Below |

After switching off:

- New sales, whoever records them, go to the main branch, its warehouse and its register, so sellers assigned only elsewhere can still sell.
- Orders of other branches stay in the list. Those not deducted use the main branch's warehouse, because nobody could restock the other one. Cancelling or editing a deducted order still returns units to the warehouse they left.
- «Turnos anteriores» lists only the main branch's shifts.
- Deleting a variant with units in a warehouse that is not shown is refused: «Tiene unidades en otro almacén. Puedes desactivarla.».
- «Almacenero» is no longer offered in «Equipo». Whoever has it keeps it, and keeps working only if the main branch's warehouse is one of theirs.
- Stock, open shifts, branches and assignments are kept and return when the feature is switched on again.

## «Sucursales»

Web only, also from a phone's browser, for administrators (`branches.manage`), with the menu entry after «Equipo».

| Part | Rule |
| --- | --- |
| Lists | «Sucursales»: name, address, phone, «Almacén: Miraflores» and «Recibe los pedidos en línea» on the main one. «Almacenes»: name and the branches that use it, or «Sin sucursal». «Nuevo almacén» is a secondary button |
| Branch form | «Nombre» (required, up to 60 characters), «Dirección» (optional, up to 200), «Teléfono» (optional, up to 30) and «Almacén» (required). «Salen en el ticket de esta sucursal.» |
| Warehouse form | «Nombre» (required, up to 60 characters) |
| Names | Unique within their list ignoring case, accents and spaces; a branch and a warehouse may share one |
| Retries | Branches and warehouses carry an id created by the client, so repeating a creation never makes a second one |
| Changing a branch's warehouse | Asks first and says that new sales and undeducted orders will use the new one. For the main branch it adds that the catalog will show the new warehouse's stock, and, when it has none, that the whole catalog will show as sold out |
| New warehouses | Start at 0. While one has never had a movement, the page warns that stock already there must be subtracted where it figures and added in the new one, or it counts twice |
| Installed apps | Saving a second branch or warehouse says «Para vender o ajustar stock desde la app, actualízala a la última versión.» |

### Setting up stores that already have stock

The stock is distributed, not added again, because the main warehouse still holds everything.

1. Create the warehouses, then the branches.
2. For each store, one adjustment in the main warehouse subtracts what is on its shelves and another in its warehouse adds it, in that order, so no unit is counted twice on the way. Counting instead means choosing each warehouse in the product page's [warehouse selector](products.md#warehouse-selector), typing its count and saving, starting with the main one.
3. Assign people in «Equipo» afterwards: a store at 0 cannot charge at the counter.

## Choosing the branch of a sale

- «Venta en tienda», «Caja» and «Nueva venta», on web and mobile, show «Sucursal: Miraflores», with **Cambiar** only when the person has several (the app's «Caja» names it in its title, and [cannot change it when opened from a sale](cash-register.md#caja-in-the-app)).
- The choice is remembered on that device for that account (web: a cookie, so the page opens in it; app: secure storage) and is not kept on the server. An administrator starts in the main branch; a seller with several is asked once: «¿En qué sucursal estás?».
- Products, stock and stock warnings are those of the branch's warehouse. Changing branch keeps the products of the sale and reads their stock again; it cannot be changed while a charge or a save is unanswered. In «Nueva venta» it also keeps the delivery, its day and its quotation, and choosing a delivery keeps the branch: delivery options are the whole business's ([Delivery](delivery.md)).
- On mobile the remembered branch also decides [where order labels come out](dispatch-preparation.md#stores-printer).
- The action that records the sale names the branch («Cobrar en Miraflores»; «Sucursal: Miraflores» in the app's review). Reason: the branch is remembered and a delivered sale cannot be moved.
- If the branches cannot be read, the sale does not start in an assumed one: «No pudimos cargar tus sucursales.» with **Reintentar**.
- A seller who lost the branch records nothing, keeps the sale and reads «Ya no vendes en Miraflores. Elige otra sucursal.».

Stock shown per warehouse is in [Products](products.md#stock-per-warehouse), the register in [Cash register](cash-register.md#cash-register), the texts of a saved order in [Orders](orders.md#order-detail-waiting-for-stock) and the assistant's tools in [AI assistants](assistants.md#branches-and-warehouses).

### A sale in the wrong branch

A saved order cannot change branch.

| Sale | Correction | What stays wrong |
| --- | --- | --- |
| Delivery pending | An administrator voids its confirmed payments and cancels it, which returns the units, and it is recorded again in the right branch | The cancelled order stays in the list. A boleta or factura is not voided by cancelling |
| Delivered, in-store sales included | It cannot be cancelled. Two adjustments correct the stock: add in the branch that recorded it, subtract in the one that sold | The sale counts in the wrong branch. A cash in-store sale leaves that register short and the other one over |

## Installed mobile apps

An app published without branches neither shows nor sends a branch or a warehouse. When the person has only one, it is used; when they have several, nothing is recorded in one they were not told about.

| Person | Only one | Several |
| --- | --- | --- |
| Seller | New sales enter their branch, and the stock shown is that warehouse's | Cannot record new sales |
| Warehouse keeper | Adjusts their warehouse and sees its stock | Cannot save adjustments |
| Administrator | With one branch sells; with one warehouse adjusts and edits counts | With several branches cannot record new sales; with several warehouses cannot save adjustments, counts or an initial stock above 0 |

- With several, the stock shown in products and in the sale is the total of all warehouses (for a warehouse keeper, of their own). Everything else works: seeing and working on existing orders, WhatsApp, customers and editing a product without touching its stock.
- A refused sale or adjustment stays on the screen with the app's own message for a rejected one, which cannot say why; that is why «Equipo» and «Sucursales» say it on the web.
- A sale the app kept without connection is recorded in the person's only branch. With several it is not recorded or retried and waits as «Venta no guardada»; after updating, the person chooses the branch and saves it with the same identity, so it is never recorded twice. With the feature off it goes to the main branch.
- A warehouse keeper's invitation shows as «Vendedor», because the app cannot read an unknown role; on joining, the role is the correct one. Its Pedidos and WhatsApp tabs show no data.

The app is told apart by the missing header `x-branches: 1`, which the web (in browser requests) and the current app send in one place each. It only decides the shape of answers and which error an unnamed place gets; it grants nothing. Rejected: telling apps apart by version, which would make a version check decide a write.

| Situation | With the header | Without it |
| --- | --- | --- |
| No place named, person with one | Used | Used |
| No place named, none or several | `400 BRANCH_REQUIRED` or `WAREHOUSE_REQUIRED` | `400 INVALID_INPUT`, which the app already treats as final for sales, adjustments and products |
| Named place not allowed | `409 BRANCH_NOT_ALLOWED` or `WAREHOUSE_NOT_ALLOWED` | Cannot happen |

The refusal of a place is never `PERMISSION_DENIED`, which would make the app show the role notice and reload the access.

## Design

- **One decision of where a person works.** Core builds it on each request from permissions, assignments and the feature (`branches/application/load-workplaces.ts`), and every page or route that sells, adjusts or shows stock to a person takes its branch or its list of warehouses (`StockScope`) from it. `products`, `orders` and `cash-register` receive ids already authorized and read no assignment; a static test keeps the assignment tables inside `branches`. Code with no person (public catalog, WhatsApp, jobs) uses the main branch.
- **The feature is asked in few places.** With it off, that decision answers the main branch and its warehouse, and SQL over orders reads the view `BranchStockWarehouse`, which answers the warehouse each branch's sales use now. Reason: one path through the rest of the code. The view is `security_invoker`, so tenant [RLS](rls-with-prisma.md) applies to it, and `scripts/provision-role.sql` grants it explicitly.
- **Computed, not copied.** An order stores its branch and, from the first deduction, the warehouse the units left; an undeducted one reads its warehouse when needed.
- **A missing stock row is 0.** The stock engine creates it under its own lock when a movement needs it, so a new warehouse or variant writes no rows elsewhere.
- **Locks:** company (branches, warehouses and team changes), then register shift, order and the stock rows of one warehouse by variant. No transaction locks stock of two warehouses, except deleting a variant. A deduction that commits just after a change of warehouse equals one done just before it, and the order says which warehouse it used.
- **Main places of a new company** are created after registration by the `company_created` handler ([Event bus](event-bus.md#registry-and-lifecycle)).

## Logs

| Event | Level | Fields |
| --- | --- | --- |
| `branch_saved` | info | `companyId`, `userId`, `branchId`, `created`, `warehouseChanged` |
| `warehouse_saved` | info | `companyId`, `userId`, `warehouseId`, `created` |
| `member_places_changed` | info | `companyId`, `userId`, `memberId`, `branchCount`, `warehouseCount` |
| `place_refused` | info | `companyId`, `userId`, `operation`, `reason` (`not_allowed`, `required`), `readsBranches`, which tells who is still held back by an old app |
| `main_branch_missing` | error | `companyId`, `stage` |

Names, addresses, phones, amounts, quantities and notes are never logged.
