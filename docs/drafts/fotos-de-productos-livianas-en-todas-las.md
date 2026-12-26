# Fotos de productos livianas en todas las pantallas

Status: definition ready to implement. Verbatim from Todoist task 6jGGHfqJWVCC9Hg3, approved by the founder on 2026-12-26; there was no product review gate.

**Objetivo:** que las fotos de productos carguen rápido, sobre todo con datos móviles. Hoy todas las pantallas descargan la foto original: en Kira Store pesan 1.4 MB en promedio (PNG de 1024 px) y no quedan en la caché de Cloudflare. Achicadas a 400 px pesan unos 7 KB.

Jorge aprobó este enfoque el 2026-12-26.

**Cómo va a funcionar**
- Cloudflare achica la foto cuando alguien la pide (Image Transformations sobre `img.yoyos.lat`). No se generan ni se guardan copias, y sirve también para las fotos ya subidas.
- Hay solo dos tamaños, los mismos en todo Yoyos: chico, hasta 400 px, y grande, hasta 1200 px. Cloudflare cobra por cada combinación de foto y tamaño, así que no se agregan otros. El formato se elige según el navegador y nunca se agranda una foto.
- Chico: venta en tienda, listas de productos, carrito, checkout, pedidos y catálogo público.
- Grande: la foto principal de la ficha del producto.
- Original: al ampliar la foto, y en todo lo que lee la foto para reconocer productos con IA.
- La dirección la arma el servidor, para que la app móvil ya instalada mejore en sus listas sin un APK nuevo.
- Si Cloudflare no puede achicar una foto, incluido cuando se pasa el límite mensual, se muestra la original. Nunca queda una foto rota.

**Restricciones**
- La foto original no se modifica ni se borra. Las entidades siguen guardando solo el id de la imagen.
- Los QR de cobro y otras imágenes que no son fotos de productos se quedan como están.
- Las fotos no salen giradas ni recortadas distinto a hoy.
- No cambia la forma de las respuestas que lee la app instalada.
- En desarrollo y pruebas, sin Cloudflare, todo funciona con la original.
- Tiene que poder desplegarse antes o después de activar la opción en Cloudflare: mientras esté apagada, las fotos se ven como hoy. Comprobarlo de verdad, porque con la opción apagada Cloudflare responde 404 y no usa la foto original por su cuenta.
- La pantalla nueva de venta en tienda llega en el PR 732. Si todavía no está en `main`, avanzar con lo demás e incluirla al actualizar la rama.
- Preferir lo simple: sin tablas, procesos ni librerías nuevas.

**Fuera de alcance:** generar copias propias, borrar fotos sin uso, cambiar límites de subida y el comportamiento de la galería al tocar una miniatura.

**Listo cuando**
- Cada pantalla de la lista pide el tamaño que le toca, y ampliar una foto muestra la original.
- Con la opción apagada o con error, las fotos se siguen viendo.
- `docs/images.md` explica la decisión, los dos tamaños, el límite gratis y cómo se activa en Cloudflare.
- El PR trae el peso de las fotos antes y después en venta en tienda, catálogo público y ficha. Si la opción no está activa al medir, lo dice.

**Comentario del 2026-12-26**

La opción ya está activa en Cloudflare para yoyos.lat desde el 2026-12-26 1:05 pm. Probado con fotos reales de Kira Store en https://img.yoyos.lat/cdn-cgi/image/width=400,fit=scale-down,format=auto,onerror=redirect/<clave>: responde 200 en AVIF y queda en la caché. Promedio de 4 fotos: original 1.36 MB, 400 px 11 KB, 1200 px 85 KB. Sigue haciendo falta que en desarrollo y pruebas, sin Cloudflare, se use la original.
Tomada por agente el 2026-12-26 13:10. Worktree de Orca: /home/jorge/orca/workspaces/yoyos/fotos-de-productos-livianas-en-todas-las, rama fotos-de-productos-livianas-en-todas-las.
