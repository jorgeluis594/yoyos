# Panel web: usar TanStack Query y borrar el manejo de peticiones hecho a mano

Status: definition ready to implement. Copy of Todoist task 6jFc2CwRvpg75x6V, closed by the founder on 2026-12-23; it is a technical change with no product phase. The behavior the user sees today is the definition of every screen.

## Problema

En el panel web, cada pantalla que pide datos al servidor maneja a mano lo mismo: carga, error, reintento, cancelación, tiempo de espera, caché y respuestas que llegan tarde. Son unos 25 archivos con su propia versión. `use-catalog-search.ts` y `use-payment-methods.ts` son ejemplos claros. Además, el rechazo por permisos se interpreta en dos lugares (`privateFetch` y `accessRefusalOf` en `app/lib/private-fetch.ts`).

## Resultado esperado

El panel web usa **TanStack Query** para todas las peticiones que hace el navegador. Hay una sola forma de pedir y guardar datos, con mucho menos código propio. El usuario no nota cambios.

## Decisiones

- **TanStack Query** para leer y guardar desde el navegador (decisión de Jorge, 2026-12-23).
- **Se migra todo el panel en esta tarea.** No quedan dos formas conviviendo. El código propio que TanStack Query reemplaza se borra; no se envuelve en otra capa.
- **Desaparecen `privateFetch` y `accessRefusalOf`.** Se usa el `fetch` normal: la cookie de sesión ya viaja sola. Lo único compartido es una función de pocas líneas que lanza un error si la respuesta no es correcta y valida el JSON; no sabe nada de permisos ni de navegación. Sesión vencida, cuenta desactivada, sin permiso y funcionalidad apagada se manejan una vez, en la configuración global de TanStack Query.
- **Una petición de datos con la sesión vencida responde 401 en JSON,** no una redirección al login. Así el navegador no tiene que adivinar a partir de una página HTML. Las páginas siguen redirigiendo.
- **La carga inicial de las páginas sigue en los loaders de React Router.** TanStack Query cubre lo que se pide después, desde el navegador. No se pide dos veces el mismo dato al abrir una página.
- **Todo en un solo worktree, con un solo PR a `main`** (decisión de Jorge). Sin worktrees hijos ni PRs por partes: es el mismo cambio repetido y las partes chocarían entre sí. Se avanza por commits, pantalla por pantalla.

## Restricciones

- **Nada que guarde se reintenta solo.** Esto importa sobre todo en cobros, caja y comprobantes. Se mantienen los ids que evitan duplicados y el estado «no sabemos si se guardó», con su verificación.
- **Precio, stock, caja y estado de un pedido no se muestran viejos.** Lo que hoy se pide siempre fresco sigue igual, y al guardar se actualiza lo que depende de ese dato.
- **Los datos nunca se cruzan entre empresas ni usuarios:** la caché no se comparte entre peticiones del servidor y se vacía al cerrar sesión o cambiar de cuenta.
- El permiso se sigue validando en el servidor. Esto es solo la pantalla.
- Se respetan las reglas de dependencia de `docs/architecture.md`.

## Criterios de aceptación

- Ninguna pantalla del panel llama a `fetch` fuera de TanStack Query ni maneja a mano carga, caché o cancelación de una petición. Una regla automática lo impide en código nuevo.
- `private-fetch.ts` ya no existe.
- Con la pantalla abierta: si desactivan la cuenta, la persona va a «acceso desactivado»; si le quitan el permiso o vence la sesión, ve el mismo aviso que hoy.
- Al buscar productos rápido, siempre queda el resultado del último texto escrito.
- Un cobro que se queda sin respuesta no se envía dos veces y se verifica como hoy.
- El PR final borra más código del que agrega, sin contar pruebas ni documentación.
- `docs/access.md` y las guías para agentes explican la forma nueva, para que las próximas pantallas nazcan así.

## Fuera de alcance

La app móvil, la tienda pública y el checkout, y cambiar los loaders o las rutas del servidor, salvo la respuesta 401.

## Depende de

Venta POS (6jFQCR52rFgCjfv3) y descuentos (6jFQV5RM82rPVRJ3) en `main`: las dos cambian estas mismas pantallas.
