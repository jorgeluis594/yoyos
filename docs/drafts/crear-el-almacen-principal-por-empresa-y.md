# Almacén principal por empresa con stock por variante

Status: definition ready to implement (closed by the founder in Todoist task 6jCVFF9qGcV2h6p3; copied verbatim, product phase skipped).

## Problema
El stock de Yoyos es un número por variante (`ProductStock`, `apps/core/prisma/schema.prisma:628`), sin noción de almacén. Cuando el producto necesite almacenes, mover ese stock exigiría una migración de datos sobre tiendas en producción. Queremos pagar esa migración ahora, mientras es barata, sin cambiar nada visible.

## Resultado
Cada empresa tiene un almacén principal y el stock por variante vive en ese almacén. Para el vendedor, el comprador y el asistente nada cambia: la app sigue viéndose y comportándose como si los almacenes no existieran.

## Decisiones cerradas (no se reabren en la implementación)
1. **Solo el modelo.** Almacén con lo mínimo (empresa, nombre, marca de principal). El «Principal» se crea **de forma asíncrona**: al crear la empresa se publica un evento nuevo (`company_created`, en `app-events.ts`) y su handler crea el almacén (`docs/event-bus.md`). La migración crea el de cada empresa existente. No hay pantalla, acción, API ni herramienta MCP para crear, editar, archivar o listar almacenes.
2. **Un solo almacén por empresa en la práctica**, el principal; el modelo admite más, pero nada los crea.
3. **El stock vive en una tabla intermedia almacén–variante** (almacén, variante, cantidad; única por par), que reemplaza a `ProductStock`. La migración lleva el stock actual de cada variante al principal de su empresa sin perder ni alterar ninguna cantidad.
4. **Toda lectura y escritura de stock va a esa tabla, en el almacén principal**: compra (descuento por pedido) y su restauración, modificación manual del stock (web, móvil, MCP `editar_variante`) y alta de producto (`docs/orders.md` §Stock deduction). Las reglas de pedidos no cambian: nunca negativo, nunca doble descuento, mismo orden de bloqueo.
5. **Creación idempotente, sin red de respaldo.** Un solo principal por empresa (restricción única); el handler puede correr más de una vez sin duplicar. Si el job falla, se apoya en la política de reintentos del bus (`docs/event-bus.md` §Delivery and failures) y queda guardado para reprocesarlo a mano. Si la **publicación** del evento falla al crear la empresa, la creación de la empresa no se revierte: se registra un log de error con el `companyId`. Ninguna operación de stock crea el almacén por su cuenta: si no lo encuentra, falla con un error claro y registrado.
6. Almacén y stock por almacén son datos de la empresa: RLS como el resto (`docs/rls-with-prisma.md`, `tenant-classification.ts`).

## Criterios de aceptación
- Tras migrar, el stock de cada variante en cada empresa es idéntico al de antes.
- Una empresa nueva tiene su almacén principal tras procesarse el evento.
- Si falla la publicación del evento, la empresa se crea igual y queda un log de error con su `companyId`.
- Reprocesar el evento no crea un segundo principal.
- Ninguna pantalla web, móvil ni respuesta del MCP muestra almacenes ni cambia su comportamiento.
- Contratos de `shared/contracts` que valida el móvil publicado sin cambios.
- Tests de pedidos (descuento, restauración, espera de stock) siguen en verde; `test:unit` y `typecheck` en verde.

## Fuera de alcance
- Cualquier UI o gestión de almacenes, traslados entre almacenes, elegir almacén en un pedido.
- Ajustes de stock e historial de movimientos (tarea aparte, va después de esta).
- Actualizar `docs/products.md` y `docs/orders.md` para decir que el stock vive en el almacén principal sí entra.
