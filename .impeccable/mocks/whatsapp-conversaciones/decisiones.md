# Conversaciones de WhatsApp en móvil: decisiones del fundador (2026-12-21)

Mocks aprobados: `resumen.png` (sin cliente) y `resumen-pedidos.png` (con cliente y pedidos).

- **Contacto:** nombre del cliente, si no número, si no `@username`, si no el identificador abreviado de hoy.
- **Con nombre, el número siempre se ve:** en la lista, pequeño al lado del nombre; en el chat, debajo. Si no hay número, el `@username`.
- **Cliente:** sale del enlace guardado `Contact.customerId`, nunca de comparar números.
- **Lista:** primero la conversación con el mensaje más reciente.
- **Chat:** el último mensaje abajo; recibidos a la izquierda, enviados a la derecha; separador por día.
- **Cruce con pedidos:** bajo el mensaje que creó o cambió un pedido, «Creó el pedido #N» o «Cambió el pedido #N», que abre ese pedido. Fuente: `OrderMessage`.
- **Franja del pedido:** «Pedido #N», estado de pago y total. Se queda hasta que el pedido se completa o se cancela, aunque ya tenga pago y los mensajes no puedan cambiarlo.
- **Sin conexión:** el chat se ve sin marcas ni franja.
