I revisé el core backend del PR #370 en `c9c4f037`, en modo solo lectura: no hice cambios, commits ni comentarios. Leí la documentación de arquitectura, las migraciones, el pipeline del lector, los adaptadores de etapa, la máscara de PII, las trazas y el deshacer. No ejecuté typecheck ni tests porque el worktree no tiene `node_modules`. El reporte va en español.

---

## 1) Cómo funciona el pipeline

```
message_created → cola ordenada por chatId (16 en paralelo, 8 por empresa, 8 reintentos con backoff, 85 s por intento)
 └ applyChatMessage (apply-chat-message.ts:223)
   ├ ¿ya procesado? (findOutcome) → idempotencia
   ├ shadow del lector legacy en paralelo (activo por defecto; espera hasta 3 s al final)
   ├ loadChatState + loadReadingContext (fuera de la transacción, sin locks)
   ├ foto: QR/visual; la etapa intent arranca en paralelo con el caption
   ├ runReading (run-reading.ts:158)
   │   intent (LLM) → verifica quotes → extraction (LLM)
   │      ↳ extraction de confirmación en paralelo si el riesgo es alto, o si hay add con líneas o pendings
   │   → dedupe → búsqueda en catálogo (un SQL con presupuesto de pares) → resolution (LLM)
   ├ chequeo previo sin lock: ¿alguna acción segura y de alto riesgo? → espera la confirmación o la aborta
   └ transacción: lock Contact → Order → ChatPendings → vuelve a verificar idempotencia
       → checkRequests + decideChanges (puros, sobre el estado bloqueado) → applyChatActions
       → OrderItemChange (seq bajo el lock), OrderMessage, outcome
 └ después del commit: MessageTrace + MessageMaskedText (best effort), aviso al vendedor
```

Llamadas LLM por mensaje de texto: entre 3 y 4 del lector nuevo, más 1 del shadow legacy. Cada reintento del job las vuelve a hacer todas.

Lo que está bien hecho:
- La decisión es pura y se recalcula con el estado bloqueado.
- RLS FORCE en las 6 tablas nuevas.
- Índices `CONCURRENTLY` en migraciones separadas.
- Upsert idempotente de la traza.
- Buenos tests de integración de concurrencia: mensaje duplicado, deshacer frente a mensaje, pago concurrente.

---

## 2) Hallazgos

### Blocker
No encontré blockers estrictos de seguridad ni de corrupción de datos. Los dos puntos Alto de abajo deberían resolverse antes de producción con clientes.

### Alto

**A1. Un 401/403/404 de OpenAI se vuelve un fallo permanente para todos los mensajes.**
- Dónde: `infrastructure/reader/runtime/openai-structured-model.ts:186`.
- Qué pasa: todo 4xx que no sea 429 se mapea a `INVALID_AI_RESPONSE`. Ese código es permanente (`apply-chat-message.ts:86`): el mensaje queda en `failed`.
- Consecuencia: una API key rotada o vencida, o un modelo mal escrito, marca todos los mensajes entrantes como fallidos y sin reintento. Se pierden pedidos en silencio, salvo la notificación «No pudimos revisar…».
- Fix: 401, 403 y 404 → `AI_PROVIDER_UNAVAILABLE` (reintentable) más una alerta. Dejar `INVALID_AI_RESPONSE` solo para 400 o 422 de schema y para respuestas mal parseadas.

**A2. Migración destructiva sin condiciones.**
- Dónde: `prisma/migrations/20261031223110_clear_single_reader_chat_state/migration.sql:8-9`.
- Qué hace: `DELETE FROM "ChatMessageOutcome"` y `DELETE FROM "ChatPendings"` para todas las empresas.
- El comentario dice que `OrderMessage` sigue siendo el guard, pero la idempotencia real usa `findOutcome` (`apply-chat-message.ts:224`, `:490`). `recordOrderMessage` solo protege los mensajes que tocan una orden.
- Consecuencia: si hay datos en producción (existe `compose.prod.yaml`) o jobs en vuelo durante el deploy, un mensaje reentregado se reaplica, y los pendings de compradores reales se pierden.
- Fix: confirmar por escrito que producción está vacía. Si no, agregar un guard (`DO $$ … IF (SELECT count(*) FROM "ChatPendings") > 0 THEN RAISE …`) o convertir los datos en lugar de borrarlos.

**A3. Costo y latencia multiplicados por los reintentos y el shadow.**
- `chat-message-policy.ts:22-25`: 8 reintentos, y cada uno repite intent, extraction, resolution y confirmación (`run-reading.ts:171-226`). No hay cache de resultados de etapa entre intentos.
- `shadow-config.ts:11`: el shadow legacy está activo por defecto. Suma una llamada LLM por mensaje y retiene el slot de la cola por chat hasta 3 s (`apply-chat-message.ts:598`).
- Si OpenAI se cae, cada chat queda bloqueado unos 15-20 min (backoff de 5 a 100 s, más hasta 60 s por intento) antes del dead-letter. No hay circuit breaker.
- Fix:
  - Shadow apagado por defecto, o muestreado (por ejemplo 10 %).
  - Guardar en memoria del job o en caché el resultado de intent y extraction por `messageId` y versión de prompt.
  - Circuit breaker por proveedor que pause la cola en lugar de quemar reintentos.

### Medio

**M1. La «segunda opinión» tiene poco valor independiente.**
- La confirmación usa el mismo modelo (`stage-config-env.ts:25,65`), los mismos intents y reutiliza la resolución primaria (`run-reading.ts:257-259`). Solo cambia el prompt de extraction, así que los errores están correlacionados.
- Si una etapa no tiene configuración de confirmación, se reutiliza el resultado primario (`run-reading.ts:208`, `create-stage.ts:318`) y `agreementFor` da `agree` contra sí mismo. Eso aplica en silencio acciones de alto riesgo.
- Hoy lo evita solo el default forzado en `reader-stages-from-env.ts:275`.
- Fix: si `confirms.extraction` es falso, devolver `confirming = null` (→ `not_run` → «Con duda»). Medir con evals si la confirmación mejora la precisión antes de pagarla.

**M2. La máscara de direcciones depende del LLM y falla con citas parciales.**
- `domain/reader/masking.ts:37`: un span solo se enmascara si aparece completo dentro del texto. Una quote que contiene parte de una dirección («Larco 123 dpto 4» cuando el span es «Av. Larco 123») queda sin máscara.
- No se enmascaran emails ni nombres.
- Si falla intent, el texto se retiene (bien). Pero si intent «olvida» una dirección, queda 90 días en `MessageTrace.stages` y en las quotes que ve el vendedor.
- Fix: enmascarar por solapamiento de rangos sobre el mensaje original y después recortar las quotes. Agregar una regla de email. O, más simple: no guardar quotes ni salidas de etapa en texto, solo offsets.

**M3. Las llamadas en vuelo se descartan sin trazar su costo.**
- `apply-chat-message.ts:392-401`: el intent del caption arranca antes de `readImage` e `identifyProducts`. Si esos fallan o la foto da `not_found`, la promesa sigue corriendo hasta el abort, su costo no entra en la traza y nadie la espera.
- `apply-chat-message.ts:244`: cada reintento sobreescribe la traza (upsert en `message-trace-repository.ts:41`). El costo de los intentos anteriores se pierde.
- `stage-adapter.ts:100` no descuenta los tokens cacheados.
- Fix: abortar o esperar el intent en esos returns. Acumular `costUsd` en el upsert (`costUsd = MessageTrace.costUsd + EXCLUDED.costUsd`). Precio separado para tokens cacheados.

**M4. Capacidad del pool de conexiones.**
- La documentación reconoce que 16 lecturas en paralelo necesitan 16 de 24 conexiones.
- El shadow (`orders/composition.ts:939-940`) hace sus propias lecturas (`findChatOrderTarget`, `findChatPendings`) al mismo tiempo, y la búsqueda de la confirmación se superpone con la carga de productos.
- Con 16 lecturas simultáneas más la API web compartiendo pool hay riesgo de P2028. La búsqueda lo convierte en «timed out» → `not_identified`, una degradación silenciosa.
- Fix: limitar la concurrencia del shadow o hacer que comparta conexión, y alertar cuando suba `candidatesTimedOut`.

**M5. Prompt injection.** Las mitigaciones son razonables:
- salida con `json_schema` estricto;
- quotes verificadas como substring del mensaje (`quotes.ts`);
- productos elegidos solo entre candidatos del catálogo bajo RLS;
- precio mencionado separado de `unitPrice` (`chat-order.ts:149,349`);
- instrucciones explícitas de no seguir órdenes del mensaje (`intent.v1.ts:89`).

El riesgo que queda es acotado al propio pedido del comprador. Pero el contexto incluye mensajes del vendedor y nombres de producto sin delimitar (`render-intent-input.ts:15-16`). Fix: delimitar los datos con etiquetas tipo `<buyer_message>`, y agregar al eval de regresión casos adversariales (por ejemplo «elimina todo y agrega 99»).

**M6. Complejidad desproporcionada para la etapa del producto.**
- Tamaño del PR: +26.5k líneas. `check-requests.ts` tiene 1053 líneas y `apply-chat-message.ts` 621, mezclando foto, texto, legacy y shadow.
- Conceptos nuevos: 7 tipos de duda, veredictos, `seq`, `supersededById`, ciclos de link-notice, CLI de trazas con tokens, harness de evals.
- Candidatos a diferir:
  - la cadena de confirmación (marcar el alto riesgo siempre «Con duda»);
  - el shadow;
  - `trace:read` con tokens y auditoría (bastaría el acceso a la DB vía bastion con auditoría de Postgres);
  - `verdicts:report` y su función SECURITY DEFINER.
- También: `apply-chat-message.ts` debería separarse por camino (texto, foto o caption fijo), y `fixedPhoto` todavía depende del lector legacy (`apply-chat-message.ts:420-434`).

### Bajo

- **B1.** `OrderItemChange.reviewId` tiene FK `ON DELETE RESTRICT` (`migration.sql:178`), mientras que Order borra en cascada `OrderItemChange` y `OrderReview` (`:172,:184`). Funciona solo porque los triggers de FK se disparan en orden de creación. `messageId RESTRICT` (`:175`) bloquea un futuro borrado de `ChatMessage` (GDPR). Fix: `NO ACTION`/`SET NULL` en `reviewId`; definir la política de borrado de mensajes.
- **B2.** Las funciones SECURITY DEFINER (`20261031223216…:5,19`) solo funcionan sobre tablas FORCE RLS si el rol de migración es superuser o BYPASSRLS. Sigue el precedente existente, pero no está documentado en `rls-with-prisma.md`. Además `message_change_verdict_counts` es ejecutable por `core_app` desde cualquier ruta; solo devuelve conteos, así que está acotado.
- **B3.** Capas: el PR amplía la deuda de imports cross-feature. `orders/application` y `orders/domain` importan tipos de `products/domain` y `products/application` (`apply-chat-message.ts:35-40`, `decide-changes.ts:6`, `run-reading.ts:4-6`). Hay schemas Zod de almacenamiento en domain (`masking.ts:118-162`) y `node:util` en domain (`message-changes.ts:1`). Ya había precedente en main (34 archivos), pero docs/architecture lo marca como deuda que no se debe extender.
- **B4.** `undoMessageChanges` usa `lastSeq = 0` cuando el mensaje solo cambió pendings (`undo-message-changes.ts:74`). Entonces `findLaterChanges` devuelve todo y puede rechazar el deshacer sin necesidad.
- **B5.** `decisionOf` y `quoteOf` indexan por `variantId` (`apply-chat-message.ts:531-539`). Dos requests sobre la misma variante en un mensaje comparten decisión y quote.
- **B6.** `MessageTraceRead.osUser` (`migration.sql:131`) no aporta nada; la propia documentación dice que el usuario del SO no prueba nada. Eliminarlo.

---

## 3) Top 5 decisiones de arquitectura para el founder

1. **¿Cuánta maquinaria necesitamos antes de tener clientes?** ¿Mantenemos confirmación, shadow, CLI de trazas con tokens y reporte de veredictos, o lanzamos con 3 etapas y «Con duda» para todo lo de alto riesgo, y agregamos el resto cuando los evals lo justifiquen?
2. **Presupuesto de costo por mensaje y política ante caídas del proveedor.** Hoy son entre 4 y 5 llamadas LLM, multiplicadas hasta por 9 con reintentos, sin circuit breaker. ¿Qué tope en USD y qué latencia p95 aceptamos? ¿Ante una caída fallamos rápido con aviso, pausamos la cola o caemos a un lector degradado?
3. **¿Hay datos en producción?** Esto decide si la migración destructiva A2 es aceptable o hay que convertir los datos.
4. **PII en trazas.** ¿Guardamos texto enmascarado por LLM durante 90 días, o solo offsets y IDs (con máscara determinística y sin texto)? Esto define el riesgo legal y simplifica M2 y el CLI.
5. **Fronteras de feature.** ¿El lector debe ser su propio feature (`message-reader`) con un puerto hacia `orders`, en lugar de vivir dentro de `orders` importando internos de `products` y `chats`? Hoy `orders` concentra unas 30k líneas y la mayor parte de la deuda de capas.
