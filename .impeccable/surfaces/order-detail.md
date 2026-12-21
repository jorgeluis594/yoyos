---
version: 2
slug: "order-detail"
primary_target: "apps/mobile/src/features/orders/presentation/order-detail-screen.tsx"
related_targets: ["apps/mobile/src/features/orders/presentation/order-detail-*.tsx", "apps/mobile/src/features/orders/presentation/message-changes-block.tsx"]
---

# Order detail — option B, fixed bar

Mode: Operate. The founder approved option B on 2026-12-21 (`.impeccable/mocks/pedido-movil/b-*.png`, source `mock.html?o=b`). It replaces the «Resumen conectado» composition. Behavior and texts: `docs/orders.md` · Mobile order detail; this file records only the visual decisions.

## Why

The former screen stacked four link buttons, the message changes, repeated states and a blocked button, so the payment fell off the first screen. The web's saved order is the model for texts and data.

## Composition

| Ingredient | Implementation | Commitment |
| --- | --- | --- |
| App bar | Back, title, `ActionMenu trigger="vertical"` | Secondary and destructive actions live in the native menu, with symbols |
| State labels | `order-detail-summary.tsx` | Warning, info and neutral tags (4 dp radius); «Pagado» and «Completado» are a check with muted text; no card repeats them |
| Two buttons | `Button variant="outline"` with icon | Equal widths on the page background; never more than two |
| Cards | `DetailCard` in `order-detail-card.tsx` | Heading of 48 dp with a `Button variant="link"` action, 16 dp padding, 8 dp radius, 1 dp border; no disclosures |
| Product row | `order-detail-products-card.tsx` | 40 dp tile with initials, text, subtotal centered on the right |
| Message change | `message-changes-block.tsx` | One row under a divider; the list opens in place |
| Amounts | `order-detail-payment-card.tsx` | Alone and aligned in the right column, tabular figures; marks like «Pago en destino» under the label |
| Fixed bar | `order-detail-bottom-bar.tsx` | Amount on the left, one primary button filling the rest; a sibling of the scroll, so it never covers the last card |

## Grammar

Inter through the native weight adapter; body 16/24 for rows, compact 14/20 regular for secondary lines, 18/24 semibold for headings, the total and the bar amount. Theme roles only, in light and dark. Touch targets of 48 dp. Large text wraps; amounts never truncate.
