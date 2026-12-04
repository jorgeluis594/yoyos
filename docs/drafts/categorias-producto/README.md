# Categorías de producto — propuesta visual aprobada

Mockups aprobados por Jorge el 2026-12-04 para la tarea de categorías de producto. Son **maquetas sobre capturas reales** de la app (tienda demo local, modo oscuro en el panel y claro en el catálogo): codifican decisiones de UI, no son capturas del estado actual. Los nombres, precios y conteos son de la tienda demo y no son datos reales.

Reglas de diseño aplicadas: `DESIGN.md` (radios badge 4 / control 6 / card 8 / panel 12; «flat by default»; «Active filter» con `accent` + marca de selección; `caption` para metadatos) y el piso de craft de `.agents/skills/impeccable` (nada de tarjeta sobre tarjeta, nada de píldoras para todo).

## 1. `formulario-producto.png` — panel, ficha del producto

- La columna derecha, debajo de **Fotos**, lleva una tarjeta **«Categorías»** con el mismo estilo que «Variantes».
- Dentro de la tarjeta hay tres niveles: título, una línea `caption` («Agrupan tus productos en el catálogo.») y los chips de las categorías asignadas.
- **No** hay label repetida ni campo con borde dentro de la tarjeta: las categorías van como chips y la acción es el enlace «+ Agregar categoría».
- Vacío: misma tarjeta sin chips, sólo título, caption y el enlace.
- El buscador de categorías se abre al tocar el enlace: escribe y filtra las existentes; si no hay coincidencia, la primera opción es «Crear «texto»».
- Desde **Productos** hay además una entrada **«Gestionar categorías»** que lleva a la pantalla donde se crean, renombran y borran, sin depender de abrir un producto.
- **Móvil incluido**: el formulario de producto de la app (`apps/mobile/.../product-form.tsx`) lleva la misma tarjeta de categorías en crear y editar, y la API móvil acepta el campo; la lista de productos del móvil no cambia.
- Cuando existan marca, proveedor u otros campos de organización, la tarjeta pasa a llamarse «Organización» y cada campo lleva su label.

## 2. `ficha-producto.png` — catálogo público, página de producto

- **Sin pan de navegación.** `ficha-producto.png` muestra el tema Clásico y `ficha-categorias-temas.png` los cinco temas (Clásico, Boutique, Antojo, Suave, Noche) para comprobar que la línea funciona en todos.
- Las categorías del producto se listan en **una sola línea bajo el nombre**: «Polos · Liquidación», en el tono muted y el tamaño `caption` del tema, separadas por punto medio. Cada categoría enlaza al índice filtrado por ella.
- Si el producto tiene una sola categoría, la línea la muestra sola; si no tiene, la línea no existe.
- «Volver al catálogo» sigue donde está hoy, sobre la foto.
- Sin chips, sin botones y sin pan: en esta página la categoría es metadato del producto, no un filtro.

## 3. `catalogo-filtros.png` — catálogo público, índice

- Fila de filtros entre el buscador y la grilla, alineada con ambos.
- Controles de 32 px con radio 6 y borde `input`; nombre 14/500 y conteo 12 en `muted-foreground` con cifras tabulares.
- La categoría activa es la única con `accent` + check; «Todos» es el estado por defecto.
- Con 7 categorías o menos, la fila las muestra todas. Con más, muestra 5 y al final «Ver todas N» como texto sin borde.
- Los 5 visibles se ordenan por cantidad de productos (descendente).
- Una categoría a la vez; se combina con la búsqueda por texto y se refleja en la URL para que sobreviva a recargar y a volver desde un producto.

## 4. `catalogo-panel.png` — catálogo público, índice con muchas categorías

- «Ver todas» abre un panel de 380 px por la derecha en escritorio (bottom sheet en móvil): radio 12, borde de 1 px y una sola sombra suave.
- Título «Categorías» 18/600, cerrar con «×», buscador de 36 px con borde `input` (sólo cuando pasan de ~12 categorías) y la lista completa con conteos alineados a la derecha.
- Las filas son de 44 px y se separan **sólo por espacio**: sin líneas divisorias ni cajas por fila.
- La fila activa lleva `accent` de ancho completo y check.
