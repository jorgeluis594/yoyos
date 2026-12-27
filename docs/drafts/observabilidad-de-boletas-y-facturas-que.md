# Alerts and internal query for failed boletas and facturas: product definition

**Status:** definition ready to implement (26/12/2026). Complements [Electronic invoicing](../electronic-invoicing.md), which already defines the states, the checks and the logs. Todoist task `6j8xxPjFw6r782J3`.

## Problem and situation

A boutique issues boleta B001-124 at 6 pm, prints it and hands it over. Factpro rejects it a second later. The seller sees only «· rechazada» in the order, by decision, and the founder learns of it only by reading server logs or when the seller writes days later. The logs of the worker, where most of these failures happen, do not reach New Relic.

## Goal

The founder learns of a failed boleta or factura within minutes, without looking for it, and one command shows what is still failing and lets them act. Hypothesis: the founder writes to the business before the business writes to Yoyos.

## First-version scope

- One email to the founder per document and problem, for the four problems below, in every company.
- Two commands on the server, like `cases:report`: one lists the documents with a problem, the other checks one again.

The seller and the business see nothing new and receive nothing.

## Out of this version

- Notifying the business automatically; an administration screen; alerts by WhatsApp or push; an on/off switch.
- Marking a rejection as handled, or recording its replacement. Trigger: rejections too frequent to follow from the email.
- Sending again from Yoyos a document with «Envío detenido». Trigger: stopped sends frequent enough that issuing them by hand in Factpro does not scale.
- Grouping emails during a provider outage. Trigger: an outage that produces more emails than the founder can read.
- Other failures (business not connected, PDF or XML download, documents voided in Factpro). They stay in the logs.

## The four problems

| Problem | When it starts | Reason shown | What the alert says to do |
| --- | --- | --- | --- |
| **Sin confirmar** | A send or a check ends and Yoyos still does not know whether Factpro has the document. Alerts at once, the first time | «Factpro no respondió a tiempo», «Factpro respondió con un error», «Factpro respondió con otro número» or «Factpro dice que el número ya existe» | «No hagas nada todavía: Yoyos lo comprueba cada 5 minutos el primer día y luego cada hora. Si mañana sigue en la lista, búscalo en Factpro.» |
| **Rechazada** | Factpro refuses it, or SUNAT rejects it, also after it was «Emitida» | «La rechazó Factpro», «Factpro ya tenía ese número», «La rechazó SUNAT» or «La rechazó SUNAT después de emitida» | «Mira el detalle con el comando, escribe a la empresa y emite el reemplazo en Factpro.» |
| **Comprobaciones detenidas** | An «Emitida» document reaches 3 days without SUNAT's confirmation or without its XML, and Yoyos stops checking | «SUNAT no la confirmó en 3 días», «Falta el XML» or both | «Compruébala de nuevo con el comando. Si sigue igual, revísala en Factpro.» |
| **Envío detenido** | The last retry of a send did not reach Factpro; the document stays «Enviando a SUNAT» with nothing scheduled | «Factpro no aceptó el acceso de la empresa», «No se pudo leer el acceso de la empresa» or «No hubo conexión con Factpro» | «Corrige la causa y emítela en Factpro.» |

«Sin confirmar» never reaches «Comprobaciones detenidas»: its checks have no end (founder, 18/12/2026). Only an «Emitida» document stops being checked.

## The email

Subject: «Boleta B001-124 rechazada · Boutique Carla». The other problems read «sin confirmar», «con comprobaciones detenidas» and «con envío detenido».

```text
Empresa:   Boutique Carla
Pedido:    #1042
Documento: Boleta B001-124
Problema:  Rechazada
Motivo:    La rechazó Factpro
Desde:     26/12/2026 18:04
Qué hacer: Mira el detalle con el comando, escribe a la empresa y emite el reemplazo en Factpro.
```

It ends with the command that lists that company, ready to copy. It never carries buyer data, amounts or Factpro's own text, which may quote the buyer's RUC or name.

## The commands

**List, `tax-documents:report`:** every document that has one of the four problems now, across companies, the most recent problem first. Each entry shows the fields of the email, Factpro's or SUNAT's text when there is one, the last and next check, and the command that checks it.

- A rejected document never leaves that state, so it is listed for 30 days (initial value, adjustable). «Sin confirmar» and «Comprobaciones detenidas» are listed until they are resolved, whatever their age.
- A document with «Envío detenido» stays listed for good, also after the founder issues it in Factpro, because Yoyos does not send it again or look it up and keeps «Enviando a SUNAT».
- Filters, all optional: `--company <id>`, `--problem <unconfirmed|rejected|checks-stopped|send-stopped>` and `--since <YYYY-MM-DD>`, which replaces the 30 days.
- Nothing to list: «No hay boletas ni facturas con problemas.» With filters: «Ninguna con estos filtros.» Read failure: «No se pudo leer la lista. Inténtalo de nuevo.», never an empty list.

**Check, `tax-documents:check --company <id> --document B001-124`:** runs the same check as **Comprobar ahora**, for one «Sin confirmar» or «Comprobaciones detenidas» document, and prints the result.

| Outcome | What the founder sees |
| --- | --- |
| Resolved | «Boleta B001-124: emitida.» or «Boleta B001-124: rechazada.» with the reason |
| No verdict yet | «Sigue igual: Factpro no dio una respuesta definitiva.» The document does not change |
| Factpro does not have it, more than 10 minutes after the last send | «Factpro no tiene la boleta B001-124. Yoyos la enviará de nuevo con el mismo número.» It is queued again, as with **Comprobar ahora** |
| Being checked at that moment | «Se está comprobando ahora. Inténtalo en unos minutos.» |
| «Envío detenido» | «Yoyos ya no envía este documento. Resuélvelo en Factpro.» Nothing changes: it is not sent, looked up or scheduled |
| Nothing to check, for example a rejected one | «Este documento no se puede comprobar.» |
| It does not exist in that company | «No existe ese documento en esa empresa.» |

Repeating a check is always safe: it asks Factpro and never creates another document.

## Rules

| Aspect | Behavior |
| --- | --- |
| One alert | One email per document and problem, for good. A document that is «Sin confirmar», is resent and is «Sin confirmar» again does not alert twice. |
| Another problem | It alerts again: a «Sin confirmar» document that is later rejected produces two emails. |
| Send in progress | Every send passes through «Sin confirmar» for a second or two. That moment does not alert and is not listed. |
| It resolves by itself | No second email. The document leaves the list; the «Sin confirmar» alert already says that Yoyos keeps checking. |
| Who triggered it | The alert goes out whether the send, the scheduled check or a person's check found the problem. |
| Recipient | One address, from the server configuration, never in the repository. |
| Times | America/Lima. «Desde» is when the problem started, not when the document was issued. |
| Access | Both commands ask for the same personal token as `cases:report` and log who ran them; that line goes to the terminal of whoever runs the command and is not kept. Risk closed: reading data of every company without a name behind it. |
| Documents from before | No alert for problems that already existed at deployment; the list shows them. |

## When something fails

| Situation | What happens |
| --- | --- |
| The email cannot be sent | It is retried a few times. If it still fails, it is logged as an error and the list shows the document anyway. |
| It is unknown whether the email left | It is retried as the same email, so the provider can discard the duplicate. |
| No recipient configured | One error in the log at startup. Issuing, sending and checking go on as usual, and so do the commands. |

An alert never delays, repeats or changes a send, a check or the document's state.

## Information that is kept

For each document and problem: when it started, its reason, and that it was alerted. Without it, the list could not show the reason of a «Sin confirmar» or «Envío detenido» document, which today is only in the logs.

## Closed decisions

| Decision | Why |
| --- | --- |
| Email through the existing sending service | No new provider; New Relic does not receive the worker's logs and could not carry the details |
| Commands, no screen | Yoyos has no administration screen across stores (founder, 27/11/2026) |
| The seller and the business are not notified; «Sin confirmar» alerts at once | The founder contacts the business (18/12/2026) and the task asks to know instantly |

## Acceptance criteria

1. Factpro refuses B001-124: one email arrives with the company, order #1042, number, reason and time, without buyer data, amounts or Factpro's text. The list shows Factpro's text.
2. SUNAT rejects F001-37 two hours after it was «Emitida»: one email with «La rechazó SUNAT después de emitida».
3. A send gets no answer: one email. Twelve more checks without a verdict send none. The document is then found: no email, and it leaves the list.
4. A normal send that ends «Emitida» in two seconds sends no email and never appears in the list.
5. A «Sin confirmar» document is rejected by a later check: a second email, for «Rechazada».
6. An «Emitida» boleta reaches 3 days without SUNAT's answer: one email. `tax-documents:check` finds it accepted and it leaves the list.
7. A send exhausts its retries because the access was refused: one email with that reason; the seller still sees «· enviando a SUNAT».
8. `tax-documents:check` on that document answers «Yoyos ya no envía este documento. Resuélvelo en Factpro.»; nothing is sent, then or later, and it stays in the list.
9. A rejection from 40 days ago is not listed by default and is listed with an earlier `--since`.
10. A command run without a valid token prints no document.

## Questions decided by the review gate

1. How does the founder settle an «Envío detenido» document once the cause is fixed?
   - **Answer:** by hand in Factpro, as today.
   - **Decided by:** the coordinator (this internal change has no product review gate). The founder confirms it in the final pull request.
   - **Reason:** the founder's recorded rule says nothing sends a document again after giving up, and the task limits the actions to checking again or reviewing in Factpro.
   - **Discarded:** `tax-documents:check` sends it again with the same number. Yoyos would end up showing its real state, but it contradicts that rule.

## Risk and notes for the next phases

- **Risk:** whether Factpro reports boletas to SUNAT without a daily summary is not verified yet. If it does not, every boleta would raise «Comprobaciones detenidas» on its third day. The first real boletas will show it.
- **To be resolved in implementation:** the worker has no email configuration today.
- **For the documentation step:** [Electronic invoicing](../electronic-invoicing.md) contradicts itself on a lookup that answers another number. Assumptions A-v2-2 and A1 say the checks stop; «Resolving doubt» and the code keep checking. The assumptions are corrected to match the code.
