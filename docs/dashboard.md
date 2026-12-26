# Dashboard

Web «Inicio» (`/dashboard`) shows the administrator what to resolve today and how the day is going, without opening lists. Reason: a reported payment or a late dispatch was noticed only when the buyer complained in the chat. A seller sees only the greeting, and the mobile app has no dashboard.

Code: `apps/core/src/features/dashboard/` (domain, use case, screens) and `apps/core/src/composition/administrator-dashboard.ts` (the reads of orders, products and catalog).

## Who sees it

Only a person with `dashboard.view`, held by the administrator ([Access · Roles and permissions](access.md#roles-and-permissions)). The page is open to any active person: without the permission nothing of the business is read and the answer carries no figure or link, instead of refusing the page. Reason: a seller must not read the store's sales and debt totals, and refusing would take away their own Inicio.

## What it shows

Under the greeting, «Por resolver hoy» and then «Hoy», in one column on a phone.

### Por resolver hoy

| Counter | Counts | Opens |
| --- | --- | --- |
| «3 pagos por revisar» | Not cancelled orders with at least one reported payment neither approved nor rejected, fully paid ones included. Two reports on one order count 1 | [Ventas](orders.md#filters-drawer), «Pago»: «Pago por revisar» |
| «5 pedidos por despachar», marked «2 atrasados» when some are late | Orders with delivery pending (not cancelled, shipped or delivered) scheduled for today or earlier, any delivery method. Late is scheduled before today. They are the orders of the assistant's dispatch list | Ventas, «Fecha de despacho»: «Atrasado» and «Para hoy» |
| «4 variantes agotadas» | Active variants at the «Agotado» [stock level](products.md#stock-levels) | [Productos](products.md#screens), «Stock»: «Agotado» |
| «6 variantes con stock bajo» | Active variants at the «Stock bajo» level | Productos, «Stock»: «Stock bajo» |

- A counter equals the total of the list it opens, over all its pages; counter and list apply the same criteria. A new counter needs its list filter.
- Each counter is one link, its late mark included and written in words, not only color. A counter at zero is not shown; with all at zero the block says «No tienes nada por resolver hoy.».
- Variants of hidden products count, because they are still sold by hand.
- The stock counters and the list each opens add up every [warehouse](products.md#stock-per-warehouse) (with branches and warehouses off, the main one). The page has no branch selector: every figure is of the whole business.
- «Por despachar» differs from the «Por entregar» toggle of Ventas, which also includes shipped orders and orders without a scheduled date.
- The stock counters count variants, not products. Reason: stock levels belong to a variant, and the list row names what to restock.

### Hoy

| Figure | Content |
| --- | --- |
| «Vendido» | Today's sales, delivery included and discounts taken off, with «Ayer: S/ 410.00» under it |
| «Recibido» | Confirmed payments of today's sales («De las ventas de hoy») |
| «Pedidos» | Number of today's sales |
| «Ticket promedio» | Sales divided by orders; not shown without sales |
| «Por cobrar» | The balance of every not cancelled order not fully paid, of any date, with the number of orders, opening Ventas with **Por cobrar** on. With nothing owed it shows zero and «En toda la tienda», without a link |

- Sale, «Recibido», «Por cobrar» and average ticket are the definitions of [AI assistants · Sales vocabulary](assistants.md#sales-tools), so the dashboard, the lists and the assistant give the same numbers. An unconfirmed catalog order does not exist.
- A day runs from 00:00 to 23:59 in America/Lima, by the order's creation date.
- «Ayer» is the whole calendar day before today, also on the 1st of a month; it is not the assistant's previous period. No percentage or arrow: a day in progress against a whole day would read as a drop every morning.
- Currencies are never added: one line per currency, the store currency first, and a single number of orders. Each average divides that currency's sales by its own orders.
- Without sales today: zero sold and received in the store currency, and 0 orders.

Example: order #1001 of S/ 120.00 is paid, #1002 of S/ 80.00 unpaid and #1003 of S/ 50.00 cancelled, all of today: «Vendido» S/ 200.00, «Recibido» S/ 120.00, «Pedidos» 2, «Ticket promedio» S/ 100.00.

## First steps

While the business never had an order, «Primeros pasos» replaces both blocks: «Crea un producto» (new product), «Publica tu catálogo» (the publication card of «Apariencia de la tienda») and «Registra una venta» (new sale). A step already done shows a check and «Listo» and still opens its page. One order, even cancelled, shows the dashboard. First steps does not need the business's [main branch](branches.md) to exist yet, so a company just registered sees it.

## Reading

| Aspect | Behavior |
| --- | --- |
| Freshness | Read on each visit to Inicio, without cache, precomputed totals, background jobs or refresh while open, so the figures always match the lists |
| Consistency | One read-only snapshot for every figure, so the blocks agree with each other |
| Failure | Any failed read replaces both blocks with «No pudimos cargar el resumen de tu negocio.» and **Reintentar**; the greeting and the menu stay. Zeros or first steps are never shown for a failed read, and a partial dashboard could read as «nothing to resolve» |
| Time budget | Under one second with 10,000 orders (initial value, adjustable). Statement and transaction limits are `dashboardReadBudget` in the composition |
| Sales read slots | It does not take the [sales summary](assistants.md#sales-tools) slots: they protect the pool from reads of up to 366 days, and this one reads two |
| Logs | `dashboard_read_failed` (`companyId`, `errorCode`, `durationMs`) for a failure of the snapshot; the reused reads keep their own events and are not logged twice. Amounts, counters, names and searched text are never logged |

## Limits

- Pending orders without a scheduled dispatch date are in no counter. The date is optional: it comes from the buyer's choice in the checkout or the seller's in the order, on web and mobile ([Delivery · Dispatch days and arrival](delivery.md#dispatch-days-and-arrival)), so a business without dispatch days that never notes one does not see «Por despachar».
- The log events of the reused order reads (`unable_to_summarize_sales`, `unable_to_summarize_unpaid_orders`, `unable_to_count_order_aggregates`) carry no `companyId`.
