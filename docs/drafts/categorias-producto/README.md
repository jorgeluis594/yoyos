# Categorías de producto — propuesta visual aprobada

Mockups aprobados por Jorge el 2026-12-04 para la tarea de categorías de producto. Son **maquetas sobre capturas reales** de la app (tienda demo local, modo oscuro en el panel y claro en el catálogo): codifican decisiones de UI, no son capturas del estado actual. Los nombres, precios y conteos son de la tienda demo y no son datos reales.

Reglas de diseño aplicadas: `DESIGN.md` (radios badge 4 / control 6 / card 8 / panel 12; «flat by default»; «Active filter» con `accent` + marca de selección; `caption` para metadatos) y el piso de craft de `.agents/skills/impeccable` (nada de tarjeta sobre tarjeta, nada de píldoras para todo).

## 1. `formulario-producto.png` — panel, ficha del producto

- La columna derecha, debajo de **Fotos**, lleva una tarjeta **«Categorías»** con el mismo estilo que «Variantes».
- Dentro de la tarjeta hay tres niveles: título, una línea `caption` («Agrupan tus productos en el catálogo.») y los chips de las categorías asignadas.
- **No** hay label repetida ni campo con borde dentro de la tarjeta: las categorías van como chips y la acción es el enlace «+ Agregar categoría».
- Vacío: misma tarjeta sin chips, sólo título, caption y el enlace.
- El buscador de categorías se abre al tocar el enlace: escribe y filtra las existentes; si no hay coincidencia, la primera opción es «Crear «texto»».
- Cuando existan marca, proveedor u otros campos de organización, la tarjeta pasa a llamarse «Organización» y cada campo lleva su label.

## 2. `ficha-producto.png` — catálogo público, página de producto

- El pan de navegación **«Catálogo › Polos»** va en la columna de información, encima del nombre, en rol `caption` y gris muted; reemplaza al enlace «Volver al catálogo» que hoy está sobre la foto.
- El nombre del producto no se repite como último elemento del pan.
- Si el producto está en varias categorías, el pan muestra **una sola**, la principal. Las demás no aparecen en la ficha.
- Sin chips ni botones de categoría en la ficha: ahí competirían con las variantes y con «Agregar al carrito».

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
