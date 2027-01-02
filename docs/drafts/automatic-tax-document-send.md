# Automatic send of the boleta or factura: design of the part not built

Rules decided by the founder (31/12/2026) and accepted by the review gates. It completes [sending the document to the buyer](../electronic-invoicing.md#sending-the-document-to-the-buyer), where today the seller uses **Enviar boleta**. It waits for sending through Meta («Modo ahorro»): its single sending port, `sendProviderMessage`. No other port, template or repeated send is built.

## Behavior

| Aspect | Behavior |
| --- | --- |
| Which | Only the boletas and facturas Yoyos issues by itself. One issued by hand is sent by the seller |
| When | As soon as it is «Emitida», so one refused on issuing is not sent. SUNAT can still reject it later: the team is notified and the link stops giving the PDF. If «Emitida» takes so long that the 24 hours pass, it is not sent |
| 24 hours | Counted from the buyer's last message in the order's chat (a rule of the messaging service) |
| Message | The PDF with «Aquí está la boleta B001-124 de tu pedido #1042. ¡Gracias por tu compra!». Fixed text, without AI, Spanish only (it exists only in Peru) |
| Needs | The number connected through Meta and able to send. It depends neither on the option of «Respuestas automáticas» nor on the seller having written in the chat |
| Count | One of the month's messages; it does not spend the limit of messages per purchase of «Modo ahorro» |
| Once | A send in doubt is never repeated by Yoyos |
| Handed over first | If the seller already opened WhatsApp with **Enviar boleta**, Yoyos sends nothing |

Line on the order, next to the button:

| Situation | Line |
| --- | --- |
| Sent | «Enviada al cliente · 11 dic, 4:10 p. m.»; **Enviar boleta** stays |
| More than 24 hours | «No se la enviamos: el cliente no escribe hace más de 24 horas.» |
| No number able to send, or no chat | «Envíale la boleta a tu cliente.» |
| Any other failure | «No pudimos enviársela.» |
| In doubt | «No sabemos si le llegó. Revisa el chat.» |

When Yoyos did not send it (or does not know) and nobody was on a screen when the order was completed, the team gets «Envía la boleta B001-124». This replaces sending that notice as soon as the document is «Emitida».

## Design

1. The verdict that makes the document «Emitida» sets `sendDueAt` on its `SaleDocumentShare`; the event `document_send_due` publishes it and the minute job `recover-due-documents` recovers it, at most 50 per company and run, oldest first.
2. The job locks the share and stops if it was handed over or already started. Without a chat or a connection that can send: `not_sent: no_channel`. Window closed: `not_sent: window_closed`.
3. It commits `sendStartedAt`, then calls `sendProviderMessage` with an outgoing message `{ kind: "document", url, filename, text }`, `url` being the public link, and `afterLimit: "stop"`.
4. It settles `sent`, `not_sent` or `in_doubt`; found started and not settled is `in_doubt`. A retryable refusal is `not_sent: other`: one attempt.

Columns of `SaleDocumentShare`: `sendDueAt`, `sendStartedAt`, `sendState`, `sendReason`, `sentAt`, `externalMessageId`, with their `CHECK`s; partial indexes `(companyId, sendDueAt)` and `(sendDueAt, companyId)` where the send is due and not settled; a `SECURITY DEFINER` function that lists the companies with due sends. Log event `issued_document_sent`. Job `send-issued-document`: no retries, expires at 60 s.

## Acceptance criteria

1. The buyer wrote 2 hours ago and the number can send: the PDF arrives once, the order says «Enviada al cliente» and the monthly counter adds one.
2. The buyer wrote 30 hours ago: the boleta is issued, no message goes out, and the order says why.
3. SUNAT rejects the boleta before it is sent: the buyer receives nothing and the seller is notified. Rejected after it was sent: the seller is notified, the button goes away and the link says it is no longer valid.
4. The seller handed it over before «Emitida»: Yoyos sends nothing.
5. No answer in time: «No sabemos si le llegó. Revisa el chat.», not repeated, counted once.
6. The month's limit was reached: «No pudimos enviársela.» and, if nobody was acting, the notice.
7. A lost event: the minute job sends it, once.
