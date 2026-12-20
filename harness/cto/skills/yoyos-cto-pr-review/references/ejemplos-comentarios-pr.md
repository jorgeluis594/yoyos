# Ejemplos reales de revisión del CTO (comentarios de issue en PRs)
Estos son comentarios publicados en PRs del repo, no reviews de GitHub. Copiar el tono,
la longitud y el nivel de detalle. El veredicto va en la primera línea y el merge nunca se
apropia: es del founder.

---

## PR #304

```markdown
Revisión del CTO — veredicto: bien. Cumple la tarea 6hrqQ4cCp8pWVjq3 con CI en verde (core, mobile, landing) en 54fb6c1. No hay migración, ningún pago se borra ni se rechaza, y el stock solo se mueve por el listener (`order_edited`).

**Qué cambia y cómo cumple la tarea**
- Web: «Nueva venta» y el detalle pasan a ser una sola vista (`order-view.tsx`) con Productos, Pagos, Cliente, Enlace del pedido y Entrega. Ya no está «Detalles internos». El selector flotante (`product-picker-dialog.tsx`) se abre con «Agregar producto» o `/` y muestra un chip por variante con su stock, también «Sin stock». La lista plana desapareció. El enlace se ve gris con «Disponible al guardar» hasta que se guarda. Las etiquetas «Venta completada» / «Pagada»·«Pago pendiente» / «Entregada»·«Enviada»·«Entrega pendiente» se usan en la cabecera y en la lista. Lo bloqueado se ve deshabilitado con una nota.
- Core: nuevo caso de uso `editOrder` (solo lo llama la acción web `save_changes`, no hay ruta `/api`). Bloquea el pedido y revisa un digest por parte (items/customer/delivery) para detectar conflictos, con los errores `ORDER_CHANGED`, `ITEMS_LOCKED`, `DELIVERY_LOCKED` y `ORDER_CANCELLED`. Si cambian los productos o la entrega, publica `order_edited` en la transacción y el listener existente descuenta el stock si corresponde. No descuenta ni restaura nada por su cuenta. Los pagos no se tocan: el estado de pago se recalcula y un sobrepago se ve como «Exceso recibido». `saveItemChanges` ahora hace un número fijo de sentencias. Hay `saveOrderCustomer` y `findSellableVariantStock` nuevos.
- Reglas del founder: los pagos solo se pueden aprobar, rechazar a mano o anular, igual que antes (`order-payments-panel` replica a `order-payments-card`). Un borrador de pago se puede quitar antes de guardar, pero eso no es un pago guardado. El recojo en tienda sigue con «Marcar entregado» directo (pending → delivered).

**Lo que no cuadra**
1. La tarea pedía «sin documentación ni pruebas nuevas», pero el PR agrega un caso de uso de core, un evento nuevo, muchas pruebas y `docs/order-view.md`. Era necesario porque la tarea suponía que el backend ya editaba los productos de un pedido guardado, y no era así. Está en las decisiones para el founder (n.º 1).
2. Criterio «en un pedido pendiente guardado se pueden agregar, quitar y cambiar productos»: no se cumple si el stock ya se descontó. Es el caso típico de un pedido pagado completo con stock y entrega pendiente: responde `ITEMS_LOCKED` y la salida es cancelar y crear otra venta. Es coherente con «el stock solo lo mueve el listener / solo se restaura al cancelar», pero es una restricción que el founder tiene que confirmar (decisión 2).
3. Ahora el vendedor puede vaciar el cliente de un pedido que el comprador ya confirmó. Para eso se relajaron `checkoutState` y `publicCheckoutSchema`: un confirmado puede no tener comprador. Esto cambia la memoria 9990ffcf (decisión 6). El checkout lo sirve core mismo, así que no rompe apps instaladas.
4. Si se bajan productos de un pedido pagado, queda «Exceso recibido» sin ningún flujo de devolución. Los pagos quedan intactos, como manda la regla, pero falta ese flujo.
5. La edición es solo web. El móvil no puede editar productos, y según la memoria de4d23f5 eso es lo que bloquea el lanzamiento de pedidos por chat. No tiene tarea en Todoist.
6. La web renombra «Despachada» a «Enviada» (también el filtro «Enviado desde») y el móvil sigue diciendo «Despachado». Las etiquetas quedan distintas entre plataformas.
7. `GET /api/orders/catalog` ahora acepta `inStock=true` (aditivo) y limita `variantIds` a 100. Un cliente que mande más de 100 recibe 400. Es improbable, porque `maxOrderLines` es 100.
8. Pruebas: la integración no pasó en una sola corrida (un worker de Vitest se cayó por memoria y pasó con `--maxWorkers=1`). En E2E, `mobile-order-creation.spec.ts` dio timeout y pasó cuando se corrió solo. El E2E no corre en CI.
9. Deuda declarada que conviene tener en el radar para 2/3: `pin()` pierde `quoteEpoch`, así que tras una recuperación se puede borrar una tarifa recién elegida, y ninguna prueba de componente cubre la re-cotización. Además, las líneas cambian de orden al guardar y «Guardar cambios» sale duplicado por debajo de 1280 px.
10. La descripción dice que los productos se bloquean «once stock is deducting». Eso solo lo hace la web: core no bloquea «Descontando stock» (así está documentado en `docs/orders.md`). Fuera de eso, la descripción está al día: lista de sub-PR completa, «No migration» confirmado y borradores borrados. Hay commits directos fuera de sub-PR: los dos de diseño (a475b87, 5f4743e) y el merge de `main` (54fb6c1).

Despliegue: solo core, sin migración ni env nuevas, y no hace falta build móvil.

Merge directo del CTO (bloquea Pedido web 2/3; autorizado por el founder)
```

---

## PR #150

```markdown
Revisión del CTO — veredicto: mal. En código cumple la tarea, pero hoy no se puede mergear: tiene conflictos con `main` y la configuración de producción no activa los avisos push.

**Qué cambia y cómo cumple la tarea [td:6hq77XxMVfMp7wc3]**
- Cada foto o texto de WhatsApp actualiza el pedido abierto del chat con dos pasadas separadas: identificación (QR, búsqueda visual o candidatos por texto, con certeza) e interpretación (Decision API elige la tool; Luna solo cuando hay que extraer argumentos).
- La infra de IA genérica (registry, orquestador, ejecutor) vive en `shared/ai-tools`, y los casos de negocio (agregar, quitar, cantidad, variante) son tools registradas, como pedía la tarea.
- Cola nueva `apply-chat-message`: un chat a la vez en orden de llegada, 8 reintentos, deadline de 85 s y dead letter que libera el chat. Reemplaza a `add-message-products-to-order`.
- Score bajo o caso dudoso: no agrega y manda push al teléfono que registró el mensaje. El flujo nunca cierra, cobra ni manda el checkout.
- Migración aditiva: columnas nuevas en `ChatMessage` y `OrderItem`, tabla `ChatMessageOutcome` con RLS y `PushDevice` global. No borra datos.
- Los 14 PR de subtarea (#131 a #149) entraron a la rama de integración y el CI (`core`, `mobile`, `landing`) está en verde.

**Lo que no cuadra**
1. **Conflictos con `main`.** GitHub marca la rama como no mergeable. Por ejemplo, el `compose.prod.yaml` de la rama todavía no tiene lo de #134 (`CATALOG_BASE_URL` en `migrate`, routers `*.yoyos.lat`). Hay que traer `main`, resolver y volver a correr el CI.
2. **Producción no activa los avisos.** El worker de `compose.prod.yaml` no recibe `PUSH_PROVIDER` (por defecto vale `none`, así que en prod no sale ningún push y el criterio 4 no se cumple), ni `EXPO_ACCESS_TOKEN` ni `PUSH_NOTICE_TTL_SECONDS`.
3. **Pool de base de datos en prod.** `DATABASE_POOL_MAX` solo se agregó a `compose.yaml` (local). En prod el worker queda con el pool por defecto de 10 conexiones, mientras `APPLY_CHAT_MESSAGE_CONCURRENCY` es 16 y la doc dice que el worker usa 24.
4. **Contrato web ↔ móvil.** `orderItemSchema` y los ítems de `orderAggregateSchema` son `strictObject` y ahora traen `mentionedPrice`. Una app móvil vieja que valida esas respuestas va a fallar con un campo desconocido. El backend y la app tienen que salir juntos, o hay que forzar la actualización.
5. **App móvil nueva y credenciales.** Los push necesitan un build nuevo con `expo-notifications`, `EAS_PROJECT_ID` y `GOOGLE_SERVICES_JSON` (FCM v1), que no están en el repo. La tarea suponía push «existentes en móvil». Esto es infra nueva.
6. **Cola eliminada.** `add-message-products-to-order` se quita. No vi qué pasa con los jobs que sigan pendientes en esa cola al desplegar (si se drenan o se pierden). Es una sospecha y hay que verificarla.
7. **Precio mencionado.** La tarea decía que el estado refleja el precio interpretado (criterio 2). El PR deja el precio del catálogo y solo muestra una nota. Eso lo decidieron los revisores, no el founder, y está en la lista de decisiones por confirmar junto con las otras 5.
8. **FK `ON DELETE RESTRICT`** de `ChatMessageOutcome` a `ChatMessage`: cualquier borrado de mensajes o chats fuera de la limpieza de message-to-order quedaría bloqueado. Conviene confirmar que no hay otro camino que borre mensajes (desvincular WhatsApp, borrar empresa).
9. **Pruebas que faltan.** El E2E no corre en CI (110/111 en local, con `checkout.spec.ts:174` fallando igual que en `main`), y siguen pendientes las pruebas manuales en Android e iPhone reales con Decision API y Luna reales (agrupación, lector de pantalla, latencia, cierre de sesión offline).
10. **Release gates abiertos.** La edición de ítems de un pedido abierto todavía no tiene tarea creada, y la importación de historial (`6hpwRQHhchRq9v43`) no está en `main`. Según el propio PR, ningún negocio real debería usar esto antes.
11. **Commits fuera de PR de subtarea.** `2c90cef0` y `66514c67` (borradores de diseño) y `a9340ac2` (promoción de docs) entraron directo a la rama de integración, sin PR revisado por Orca. Solo tocan docs, pero quedan sin revisión.
12. **Numeración.** La descripción salta de T12 a «verification fixes» (rama `-t14`) y no hay T13. Conviene aclarar si se descartó o se fusionó.

No apruebo ni pido cambios formales; el merge es decisión del founder.
```

---

## PR #313

```markdown
Revisión del CTO — veredicto: mal, porque no cumple tres criterios de aceptación de la tarea (0 acciones ignoradas, holdout v4 ≥ 88 % y 0 cambios equivocados sin aviso). El código, la migración y la configuración están bien; lo que falla es la calidad del lector en datos no vistos.

**Qué cambia y cómo cumple la tarea**
- Punto 1 (foto con texto sin intención): ya se trata como foto sin texto; los fallos de `int-photo-emoji-caption` desaparecieron en el test congelado.
- Punto 2 y decisión del founder sobre pagos: nueva acción `payment_request` y resultado `payment_requested`, con aviso propio en es y pt-BR (con pedido, con pendiente y sin pedido). Preguntar por medios de pago o reportar un pago no avisa. La instrucción incrustada cuenta como un problema más del mensaje. Ningún flujo elimina ni rechaza pagos: el pedido de pago solo avisa.
- Puntos 4 y 5: cambios de cantidad (fijar, subir, bajar, «una más de X») sin aviso, y «3 de esos» tras una foto, con la memoria de la última foto en `ChatPendings.lastIncomingPhoto`.
- Puntos 7 a 13: presupuesto de tokens medido con el tokenizador real (25.000 de entrada, 1.000 de salida), producto sin variante activa da «Producto no disponible», otra moneda se descarta, el precio dicho se conserva, textos sin letras ni dígitos no llaman al lector y la consistencia es métrica propia.
- Punto 14: holdout v4 privado y diagnósticos solo en dev.
- Pendiente técnico: las variables del lector llegan al worker en `compose.prod.yaml` con topes en Zod, y `assertChatMessageBudget()` hace fallar el worker al arrancar si el modelo no tiene precio.
- Punto 3: la lista de pasos de WhatsApp está en la descripción para que el founder la marque.
- Costo por mensaje: US$0,00032, bajo el tope de US$0,003. CI en verde (core, mobile y landing) en 7a5dc9e y sin conflictos con main.

**Lo que no cuadra**
1. Criterios de aceptación no cumplidos: holdout v4 sin foto en 85,9 % (meta ≥ 88 %), 5 acciones ignoradas en el test congelado y 10 en el holdout v4 (meta 0), y 3, 2 y 5 cambios equivocados sin aviso en dev, test y v4 (meta 0). En el test congelado el lector pasa de 89,7 % a 90,2 % con las mismas 5 ignoradas: la mejora de dev es casi toda sobreajuste.
2. Las frases de confirmación («confirmo») ahora se leen como «sin intención»: es una regresión nueva que reemplaza a la de los emojis.
3. El holdout v3 de fotos (punto 6) quedó a medias: 7 de 12 casos y ninguna de las 5 conversaciones, por una caída de Vitest. No se volvió a correr.
4. Decisiones tomadas por los revisores y no por el founder (11 en la descripción). La que más va más allá de lo que pidió es la 1: «3 de esos» también cambia un ítem que la foto creó, no solo su pendiente.
5. Se hicieron 7 corridas completas de dev contra un tope de 6. La descripción dice que el gasto fue de unos US$1,5 y el informe dice US$1,8.
6. La migración `add_chat_last_incoming_photo` es aditiva (una columna JSONB que admite nulos, con `lock_timeout`). Core hay que desplegarlo con migración, y el worker no arranca si `AI_READER_MODEL` en producción apunta a un modelo sin precio en `model-prices.ts`.
7. `DATABASE_POOL_MAX` sube a 28 en el worker (unas 78 de 100 conexiones con el servidor web). Queda poco margen si se escala a más de un worker.
8. La tarea 6hrqHJghCXGwX26V baja `READER_MAX_PRODUCTS` a 19; aquí el tope queda en 24, así que no chocan, pero esa tarea tiene que partir de este presupuesto de tokens.
9. Pendiente menor que el propio informe reconoce: quedan comentarios y el README de evals con referencias a la orquestación («T10», «Todoist task»).

Aunque este PR bloquea a 6hrqHJghCXGwX26V, no lo mergeo: no cumple las metas de calidad y la descripción exige la prueba real en WhatsApp antes del merge. El founder decide entre (a) aceptarlo así y abrir una tarea de ajuste por familias medida con un holdout v5, o (b) hacer esa ronda antes de integrar.

El merge queda para el founder.
```
