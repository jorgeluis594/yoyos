# Google Play

Material para completar Play Console copiando y pegando. Está en español porque sus textos se pegan tal cual. Las páginas oficiales citadas se leyeron el 2026-12-28, y las de ML Kit y Data safety el 2026-12-30; Google cambia sus formularios, así que si una pregunta no coincide, se responde con el mismo criterio y se corrige este documento. Nada de aquí promete lo que la app no hace: si cambia un dato que la app trata, un proveedor o un permiso, se actualizan este documento y la [política de privacidad](landing.md#privacy-policy). Los textos de la ficha siguen las [reglas de copy de la landing](landing.md#copy-rules).

Los nombres de campos y opciones en inglés son los de las páginas de ayuda de Google.

## Antes de enviar

- [ ] Plin por banco: solo el de Interbank sigue una notificación real; los de BCP y BBVA son provisionales y pueden no leerse ([Payment reader](payment-reader.md#operation)). Por eso la ficha solo afirma Yape y el Plin que llega a Interbank. Cuando se pruebe otro banco con una notificación real, se agrega a la descripción.
- [ ] La política publicada en `https://yoyos.lat/privacidad` y la página `https://yoyos.lat/eliminar-cuenta` abren sin iniciar sesión.
- [ ] El bundle es `bundleRelease` del release, que revisa sus propios permisos, copia de seguridad y páginas de 16 KB ([App updates](app-updates.md)).

## Ficha de Play Store

Límites: nombre 30, descripción corta 80, descripción completa 4 000 caracteres ([Create your app](https://support.google.com/googleplay/android-developer/answer/9859152)).

**Nombre de la app:** `Yoyos`

**Descripción corta:**

```text
Vende por WhatsApp e Instagram y confirma tus pagos de Yape al instante.
```

**Descripción completa:**

```text
El sistema para emprendedores que venden por redes sociales.

Vincula el WhatsApp de tu negocio y, cuando tu cliente te manda la foto del producto, Yoyos arma el pedido.

Con Yoyos puedes:

- Registrar tus productos con fotos y precios.
- Compartir tu catálogo con un link.
- Enviar a tu cliente un link de checkout donde confirma sus datos y elige su envío.
- Registrar cobros con Yape, Plin o transferencia.
- Organizar envíos a agencias Shalom y Olva, o recojo en tienda.
- Imprimir los rótulos de tus envíos en lote desde la app.

Confirmación automática de pagos: activa el lector de pagos y Yoyos compara los pagos que llegan a tu teléfono con los que reportan tus clientes. Por ahora reconoce los pagos de Yape y los Plin que llegan a Interbank. Si el nombre de tu cliente y el monto coinciden con un solo pago recibido, el pedido se confirma solo; si no, lo revisas tú. Yoyos solo mira las notificaciones de Yape, BCP, Interbank y BBVA, y las usa únicamente para confirmar tus pedidos. Los pagos leídos se borran en 1 hora; en el pedido quedan el monto, la billetera, el código si lo hay y la hora, sin el nombre leído. Yoyos no está afiliado a Yape, BCP, Plin, Interbank ni BBVA y nunca te pedirá tus claves.

Puedes pedir que eliminemos tu cuenta desde la app o en https://yoyos.lat/eliminar-cuenta

WhatsApp, Shalom, Olva, Yape y Plin son marcas de sus respectivos dueños. Yoyos no está afiliado a ellas.
```

**Tipo y categoría:** App; categoría **Business** (Empresa).

**Datos de contacto** (Store settings): correo `administracion@yoyos.lat`, sitio web `https://yoyos.lat`, teléfono opcional.

**URL de la política de privacidad:** `https://yoyos.lat/privacidad`

### Imágenes

Requisitos en [Preview assets](https://support.google.com/googleplay/android-developer/answer/9866151).

| Imagen | Requisito | De dónde |
| --- | --- | --- |
| Icono | PNG de 32 bits con alfa, 512 × 512, hasta 1 024 KB | Exportar de `apps/mobile/assets/images/icon.png` (1 024 × 1 024) |
| Gráfico de funciones | JPEG o PNG de 24 bits sin alfa, 1 024 × 500 | Logo y capturas reales de la app, armado con HTML |
| Capturas de teléfono | De 4 a 8, PNG o JPEG, hasta 8 MB, en proporción exacta 9:16: 1 080 × 1 920 | Emulador abierto a ese tamaño, con una tienda y compradores inventados |
| Capturas de tablet de 7 pulgadas | De 2 a 4, PNG o JPEG, hasta 8 MB, 9:16 o 16:9, con lados de 1 080 px o más | Igual, con tamaño y densidad de tablet |
| Capturas de tablet de 10 pulgadas | Lo mismo que las de 7 pulgadas | Igual, con tamaño y densidad de tablet |

La proporción 9:16 es la que exige el formulario de Play Console, que manda sobre la página de ayuda (admite hasta 2,3 veces el lado corto). Las capturas no se recortan ni se deforman, y no muestran el nombre de ningún negocio, comprador, teléfono ni comprobante real.

Capturas de teléfono, con su texto alternativo (hasta 140 caracteres):

1. Conversaciones: «Conversaciones de WhatsApp de la tienda dentro de Yoyos».
2. Un pedido armado desde la foto: «Pedido armado a partir de la foto que envió el cliente».
3. Productos: «Lista de productos con fotos y precios».
4. Un pedido con su link de checkout: «Pedido con el link de checkout para el cliente».
5. Un pedido «Confirmado automáticamente»: «Pedido con el pago confirmado automáticamente».
6. Venta en tienda: «Venta en tienda con los productos elegidos y el total».
7. Rótulos: «Impresión de rótulos de envíos en lote».

Las de tablet repiten la 2, la 3 y la 4, con el mismo texto.

## Seguridad de los datos (Data safety)

[Data safety](https://support.google.com/googleplay/android-developer/answer/10787469). Las respuestas son de toda la app.

| Pregunta | Respuesta |
| --- | --- |
| ¿La app recoge o comparte datos de usuario? | Sí recoge. Sí comparte, solo lo que el escáner de códigos envía a Google (ML Kit) |
| ¿Todos los datos recogidos se cifran en tránsito? | Sí, hacia Yoyos. Los rótulos que van a la impresora de red de quien vende no van cifrados y Yoyos no los recoge |
| ¿Los usuarios pueden pedir que se borren sus datos? | Sí |
| Métodos de creación de cuenta | Correo y contraseña |
| URL para eliminar la cuenta y sus datos | `https://yoyos.lat/eliminar-cuenta` |
| Borrar datos sin eliminar la cuenta | Se pide a `administracion@yoyos.lat` |

La eliminación es a pedido: en la app, **Cuenta > Solicitar eliminación de cuenta** abre esa página; Yoyos comprueba quién escribe y borra a mano ([Account deletion](access.md#account-deletion)). La app no borra nada por sí sola, y la respuesta no debe decir lo contrario.

Ningún dato se procesa solo en memoria («ephemerally»: No) y ninguno se usa para publicidad. «Analytics» se marca donde Google pide declararlo: medir cómo funciona la app o mejorarla.

| Categoría y tipo | Qué es en Yoyos | Recogido / compartido | Obligatorio u opcional | Para qué (recogido) |
| --- | --- | --- | --- | --- |
| Personal info → Name | De quien tiene cuenta, de compradores (también los de venta en tienda), de quien recibe o despacha un envío y de quien envía un pago | Recogido / no | Obligatorio | App functionality; Account management; Fraud prevention, security, and compliance |
| Personal info → Email address | Correo de la cuenta | Recogido / no | Obligatorio | App functionality; Account management; Developer communications |
| Personal info → User IDs | Identificador de la cuenta; número y usuario de WhatsApp de los chats | Recogido / no | Obligatorio | App functionality; Account management |
| Personal info → Phone number | Teléfonos de compradores y el teléfono de despacho del negocio | Recogido / no | Opcional | App functionality |
| Personal info → Address | Direcciones de entrega y facturación de compradores, y de las sucursales del negocio | Recogido / no | Opcional | App functionality |
| Personal info → Other info | Documento de identidad del comprador | Recogido / no | Opcional | App functionality |
| Financial info → User payment info | Cuentas de los medios de cobro del negocio: titular, banco, número y CCI. Se registran y se ven en la web; la app Android solo lee el nombre y el tipo de cada medio de cobro | Recogido / no | Opcional | App functionality |
| Financial info → Purchase history | Pedidos de los compradores y ventas en tienda | Recogido / no | Obligatorio | App functionality |
| Financial info → Other financial info | Montos, medios y comprobantes de pago; pagos de Yape y Plin leídos (monto, código y hora) | Recogido / no | Opcional | App functionality; Fraud prevention, security, and compliance |
| Messages → Other in-app messages | Texto de los chats de WhatsApp vinculados: los mensajes nuevos y, solo en los negocios que tienen activada esa función, los de hasta 30 días antes de vincular | Recogido / no | Opcional | App functionality; Analytics (lo que la inteligencia artificial leyó se guarda 90 días para revisar y mejorar la lectura) |
| Photos and videos → Photos | Fotos de productos, logo, chats y comprobantes | Recogido / no | Opcional | App functionality; Analytics (igual que los mensajes) |
| App activity → Other user-generated content | Productos, stock, caja, sucursales y datos del negocio, incluidos los fiscales | Recogido / no | Obligatorio | App functionality |
| App info and performance → Diagnostics | Lo que envía el escáner de códigos: rendimiento, configuración, versión, tipo de evento y códigos de error, con el modelo del equipo y la versión de Android y de la app | Recogido / **compartido** con Google | Opcional | Analytics (recogido y compartido) |
| Device or other IDs | Identificador de avisos del teléfono; identificador de la instalación que va en cada consulta de actualizaciones; identificador que usa el escáner de códigos | Recogido / **compartido** con Google, solo el del escáner | Obligatorio | Recogido: App functionality; Analytics. Compartido: Analytics |

No se recoge: ubicación (el permiso de Android 11 o anterior solo busca impresoras Bluetooth), contactos del teléfono, audio, archivos, calendario, historial de navegación, registros de fallos de la app (Crash logs), interacciones con la app (App interactions), datos de salud.

### Escáner de códigos (ML Kit)

El escáner de la venta en tienda usa ML Kit de Google (`com.google.mlkit:barcode-scanning` y `play-services-code-scanner`, incluidos por `expo-camera`). Según [la página de Google](https://developers.google.com/ml-kit/android-data-disclosure), envía a Google, cifrado con HTTPS:

- fabricante, modelo, versión de Android y otros datos del equipo;
- paquete y versión de la app;
- identificadores del equipo o de otro tipo;
- rendimiento (como la latencia), configuración (como formato y resolución de la imagen) y tamaño de entrada y salida;
- versión de la función, tipo de evento y códigos de error.

Google lo usa para diagnóstico y analítica de uso, y dice que no lo pasa a terceros. [La imagen se procesa en el teléfono y no se envía](https://developers.google.com/ml-kit/terms). Esos términos piden a la app informarlo a sus usuarios: lo hace la política de privacidad.

- **Compartido:** Google usa estas métricas para sus propios fines, así que la excepción de proveedor por encargo no es clara. Se declara compartido, la lectura más prudente.
- **Diagnostics es opcional:** en el código solo la pantalla de escanear de la venta en tienda abre el escáner. Esa función se activa por negocio y el producto también se puede buscar por nombre. No se ha medido el tráfico de la app.
- **Device or other IDs es obligatorio:** la consulta de actualizaciones manda el identificador de la instalación en todos los teléfonos, se use o no el escáner.
- **Ni App interactions ni Crash logs:** los eventos y los códigos de error son del componente de Google, no el recorrido de la persona en Yoyos ni el registro de una falla.

**Por qué lo demás no se declara compartido**, según las excepciones de la propia página:

| Quién recibe | Excepción |
| --- | --- |
| OpenAI, Cloudflare, Expo y Google (avisos y actualizaciones), Resend, New Relic, el servidor donde corre Yoyos | Proveedores que tratan los datos por encargo de Yoyos |
| Factpro y SUNAT | Los envía quien vende al emitir una boleta o factura |
| TikTok | Lo autoriza quien vende al conectar su cuenta |
| Asistente de IA | Lo autoriza quien administra, en una pantalla que dice qué podrá ver |
| WhatsApp | Los mensajes los envía quien vende desde su propia cuenta |
| Compradores en el checkout | Quien vende publica las cuentas de sus medios de cobro para que le paguen |

## WhatsApp en segundo plano (servicio en primer plano)

[Declaración](https://support.google.com/googleplay/android-developer/answer/13392821) en App content, tipo **Remote messaging** (`FOREGROUND_SERVICE_REMOTE_MESSAGING`).

**Use case:** `Relay text communication to another device`

**Descripción de la función:**

```text
The seller links the business WhatsApp account to Yoyos by scanning a QR code, as a linked device. While linked, a foreground service keeps the connection open so buyers' text messages and photos reach this phone and Yoyos, where the order is built. A permanent notification is shown the whole time. The seller starts it by scanning the QR code and stops it by unlinking WhatsApp or signing out.
```

**Impacto si Android la pospone o interrumpe:**

```text
Buyers' messages arrive late and the order is not built while the customer is waiting, so the seller can lose the sale.
```

**Guion del video** (menos de un minuto, en YouTube como no listado, con datos de prueba y ningún comprador real):

1. Abre Yoyos y entra a WhatsApp.
2. Toca **Vincular WhatsApp** y escanea el código desde WhatsApp > Dispositivos vinculados del otro teléfono.
3. Muestra «WhatsApp conectado» y la notificación permanente «Conexión de WhatsApp activa».
4. Sal de la app.
5. Desde otro teléfono, envía un mensaje como comprador.
6. Abre la conversación en Yoyos y muestra el mensaje.
7. Toca **Desvincular** y muestra que la notificación desaparece.

## Acceso a las notificaciones (lector de pagos)

No tiene un formulario propio: la revisión se apoya en la ficha, el aviso dentro de la app y Data safety. La [declaración de permisos](https://support.google.com/googleplay/android-developer/answer/9214102) no nombra este acceso; si Play Console la pide igual, se responde con lo de abajo y el mismo video.

**Aviso destacado** que la app muestra antes de abrir el acceso de Android, para pegar si lo piden:

```text
Para hacerlo, Yoyos lee las notificaciones de Yape y de las apps de BCP, Interbank y BBVA que reciben Plin. De cada pago toma el monto, el nombre de quien pagó, el código si lo hay y la hora, y los envía a Yoyos solo para confirmar tus pedidos. El nombre de quien pagó se borra en 1 hora o al confirmar el pago. Las demás notificaciones se ignoran y no salen de tu teléfono.
```

**Explicación de la pantalla:**

```text
Cuando un comprador reporta su pago, Yoyos busca entre los Yape y Plin que llegaron a este teléfono uno del mismo monto enviado por alguien con el nombre completo del pedido. Si encuentra uno solo, confirma el pedido por ti.
```

El lector es opcional, solo lo activa quien administra y se apaga con **Desactivar lector**.

## Contenido de la app (App content)

[Prepare your app for review](https://support.google.com/googleplay/android-developer/answer/9859455).

| Declaración | Respuesta |
| --- | --- |
| Privacy policy | `https://yoyos.lat/privacidad` |
| Ads | No, la app no tiene anuncios |
| Sign-in details | Toda la app pide iniciar sesión: ver abajo |
| Target audience | Solo **18 and over** |
| Content ratings | Ver abajo |
| Financial features | `My app doesn't provide any financial features`: Yoyos registra pagos que ocurren fuera de la app y no mueve, presta ni guarda dinero |
| Health apps | `My app doesn't provide any health features` |
| Government apps | No es una app de gobierno |
| News apps | No es una app de noticias |

**Acceso para revisores** (Sign-in details, «Any other instructions»). La cuenta de prueba la crea el founder; su contraseña se escribe solo en Play Console, nunca en Git. Debe ser de un negocio de prueba con productos, pedidos y una conversación, sin datos reales.

```text
Sign in with the email and password provided above. The account belongs to a test business with sample products, orders and chats. Linking WhatsApp needs a second phone with a WhatsApp account to scan the QR code; the video in the foreground service declaration shows the whole flow. The payment reader only reads notifications of Peruvian wallet apps (Yape and banks with Plin). Account deletion is requested from Cuenta > Solicitar eliminación de cuenta, which opens https://yoyos.lat/eliminar-cuenta; Yoyos verifies the person and deletes the data by hand.
```

**Clasificación de contenido** (cuestionario IARC; [su página](https://support.google.com/googleplay/android-developer/answer/9859655) no publica las preguntas). Correo: `administracion@yoyos.lat`. Categoría: la que no sea juego. Responde con estos hechos:

- Sin violencia, miedo, sexo, desnudez, lenguaje grosero, drogas, alcohol, tabaco ni apuestas.
- Sí hay comunicación entre usuarios: quien vende ve y responde desde su WhatsApp los mensajes de sus compradores.
- No comparte la ubicación del usuario.
- No vende contenido digital dentro de la app.

## Permisos de la versión final

El build de release falla si aparece uno fuera de esta lista (`apps/mobile/release/android-permissions.json`).

| Permiso | Hasta Android (SDK) | Para qué |
| --- | --- | --- |
| `INTERNET` | — | Hablar con Yoyos, WhatsApp e impresoras en red |
| `ACCESS_NETWORK_STATE` | — | Saber si hay conexión |
| `ACCESS_WIFI_STATE` | — | Encontrar impresoras de rótulos en la red local |
| `CAMERA` | — | Fotos de productos y lectura de sus códigos al vender en tienda |
| `READ_EXTERNAL_STORAGE` | 32 | Elegir fotos hasta Android 12 |
| `WRITE_EXTERNAL_STORAGE` | 32 | Guardar las fotos elegidas y tomadas hasta Android 12 |
| `POST_NOTIFICATIONS` | — | Avisos de chats y pedidos |
| `VIBRATE` | — | Vibrar con un aviso |
| `WAKE_LOCK` | — | Mantener el teléfono despierto al recibir un aviso o un mensaje |
| `FOREGROUND_SERVICE` | — | WhatsApp en segundo plano |
| `FOREGROUND_SERVICE_REMOTE_MESSAGING` | — | Tipo del servicio de WhatsApp |
| `com.google.android.c2dm.permission.RECEIVE` | — | Avisos por Firebase |
| `com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE` | — | Lo agrega `expo-application` para leer el origen de instalación de Play |
| `com.yoyos.mobile.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | — | Lo agrega AndroidX para que otra app no use los receptores de Yoyos |
| `BLUETOOTH_SCAN` | — | Encontrar impresoras Bluetooth |
| `BLUETOOTH_CONNECT` | — | Imprimir por Bluetooth |
| `BLUETOOTH` | 30 | Imprimir por Bluetooth hasta Android 11 |
| `BLUETOOTH_ADMIN` | 30 | Encontrar impresoras Bluetooth hasta Android 11 |
| `ACCESS_COARSE_LOCATION` | 30 | Android hasta 11 lo exige para buscar impresoras Bluetooth |
| `ACCESS_FINE_LOCATION` | 30 | Igual que el anterior |

No pide micrófono, superposición sobre otras apps, biometría, inicio con el teléfono ni contadores en el icono.

## A mano, en orden

1. Borrar del servidor las copias de la base de datos y el volumen antiguo que quedaron de la mudanza del 2026-12-12.
2. Revisar en el panel del servidor si hay una copia de seguridad programada y cuánto se guarda, y decir ese plazo en la política y en `/eliminar-cuenta`, que hoy no prometen ninguno.
3. Publicar core y la landing.
4. Probar el release en un teléfono (fotos, avisos con la app cerrada, WhatsApp en segundo plano, lector, impresión) y en un emulador de páginas de 16 KB (abrir, vincular y recibir).
5. Subir la versión, generar `bundleRelease` y firmarlo.
6. Crear la cuenta de Play Console y la app, la cuenta de prueba, las imágenes y el video.
7. Completar las secciones de arriba y enviar a revisión.

Google puede rechazar el uso de WhatsApp en segundo plano o el acceso a las notificaciones. Este material reduce el riesgo, no lo elimina.
