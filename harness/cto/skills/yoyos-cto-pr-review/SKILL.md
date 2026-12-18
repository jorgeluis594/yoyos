---
name: yoyos-cto-pr-review
description: "Use when reviewing a Yoyos PR: Grok CTO report format."
version: 1.0.0
author: CTO de Yoyos
license: MIT
platforms: [linux]
metadata:
  tags-origin:
    tags: [code-review, yoyos, cto, pr]
    category: software-development
---

# Revisión de PR como CTO de Yoyos

## When to Use

Cuando el founder pide revisar un PR de `yoyos`, o cuando hay que dejar un veredicto técnico de un
cambio antes de mergear. No usar para tareas de implementación ni para el flujo de despacho de
agentes.

Formato que el founder reconoce como "la revisión de CTO" (la hacía el bot Grok). Seguirlo
al pie: no es estética, es el contrato de lectura que el founder espera.

## Qué se revisa, y con cuánto detalle

La revisión del CTO responde tres preguntas, en este orden:

1. **¿Cumple lo acordado?** Lo acordado vive en las decisiones del founder —chat, addendas,
   olas de rework—, no solo en la descripción de la tarea: una task puede desviar el modelo que
   él cerró y aun así pasar todas las gates, porque todas leen la misma spec. El primer cruce
   es funcionalidad de la implementación contra la decisión cerrada; un PR fiel a su tarea pero
   infiel a lo acordado se reporta como hallazgo primero. Si el founder ya re-cerró la decisión
   a favor del PR, se dice y se revisa contra esa versión final.
2. **¿Cumple la tarea?** Criterio de aceptación por criterio de aceptación, con el resultado
   observable. Si la tarea trae cifras (holdout, recall, costo por mensaje), se comparan con
   la meta. Si no las trae, se lee la descripción de la tarea de Todoist.
3. **¿Encaja en la arquitectura?** A alto nivel: qué feature toca, qué capas cruza, si hay
   migración, si cambia un contrato con mobile, si agrega un proceso o una llamada a un
   proveedor. El mapa de referencia es `workspace/notes/architecture-map.md`.

**Primero el tamaño y el reparto, después el código.** Se miran `additions`/`deletions`/`changedFiles`
y se agrupan los archivos por área antes de abrir ninguno —`gh api repos/<o>/<r>/pulls/<n>/files
--paginate -q '.[] | .filename'`, agrupando cada ruta por su prefijo de app o feature—. Eso dice
qué capas cruza el PR y qué tocó que la tarea no pedía (pantallas de móvil nuevas, otra feature): lo
que aparece fuera del alcance declarado se reporta como alcance a confirmar, no como defecto, salvo
que rompa un contrato o toque pagos, precios o aislamiento entre empresas.

**El CTO no necesita el detalle de la implementación.** No se revisa cómo está escrito el
código, ni se leen archivo por archivo los 400 de un PR. Se entiende el cambio a nivel de
sistema y se baja al detalle **solo cuando** una de estas cosas lo exige:

- hay una afirmación que no se puede verificar sin mirar el código (una migración
  destructiva, un contrato roto, una configuración de producción apagada);
- un criterio de aceptación está en duda y hay que comprobar si de verdad se cumple;
- hay riesgo de seguridad, aislamiento entre empresas, pérdida de datos o costo de LLM;
- el reporte del agente y el diff se contradicen.

En ese caso se cita `archivo:línea` de lo poco que se miró, y se dice que se miró eso y no
el resto. Citar líneas por rutina, o revisar detalles que no cambian el veredicto, es ruido:
El founder decide con el nivel de sistema, no con el diff.

## Reglas duras

- **Español.** Todo el reporte.
- **Solo lectura.** Decir explícitamente que no se hicieron cambios, commits ni
  comentarios en GitHub. Publicar en GitHub solo si el founder lo pide. La excepción es el job
  horario de abajo: el founder autorizó (2026-11-07) que publique el comentario y ponga
  `cto-reviewed` en cada PR de la cola.
- **La descripción del PR es una promesa, no evidencia.** «Se cumplen los N criterios» y «CI en
  verde» se comprueban contra el árbol: las claves en el `schema.prisma`, las sentencias de la
  migración, el `gh pr checks` del sha real. Un PR puede estar bien y su descripción exagerar; lo
  que se aprueba es lo que el código sostiene.
- **El cuerpo y el sha se releen al revisar, y el veredicto cita el sha leído.** Una rama
  en rework (sub-PRs de corrección tras un rechazo del founder) cambia por debajo: una lectura
  de horas antes describe un diseño que ya no existe y hace reportar hallazgos de un estado
  muerto. El CI se comprueba en el sha de la cabeza leída, no en el que se vio antes.
- **Evidencia cuando hace falta.** Un hallazgo que exige acción lleva `archivo:línea`; una
  observación de arquitectura se sostiene con el feature, el proceso o el contrato afectado,
  no con una línea.
- **Verificar, no creer.** Correr lo que se pueda: `gh pr checks`, `gh run view --log-failed`,
  grep de versiones resueltas, lectura del diff. Nunca reportar CI verde sin mirarlo. Y el CI de
  estos repos corre **solo en `pull_request`** (los workflows no tienen `on: push`): no hay
  corridas del merge en `main`, así que `gh run list --commit <sha de main>` devuelve vacío sin que
  nada esté roto — el verde que vale es el del sha de la cabeza del PR.
- **Para leer un diff por ruta, `git`, no `gh`.** `gh pr diff <n> -- <ruta>` rechaza el segundo
  argumento («accepts at most 1 arg(s)»): se trae la rama con `git fetch origin <rama>` y se lee
  `git diff origin/main...origin/<rama> -- <ruta>`. Es el camino para mirar solo `shared/contracts`,
  la migración o el archivo que sostiene el hallazgo sin cargar el PR entero.
- **Verificar contra `origin/main`, no contra el clon local.** Los agentes mergean varias
  veces por día: primero `git fetch origin` y leer el archivo con
  `git show origin/main:ruta` cuando la afirmación importa (contratos, endpoints, pantallas).
  Un clon atrasado hace revisar o describir código que ya cambió. Mismo cuidado con
  `docs/`: hay documentos que contradicen lo que ya se mergeo, y el doc desactualizado no
  es evidencia del comportamiento actual.
- **No declarar que una pieza no existe sin comprobarlo en el remoto.** Antes de decir que
  falta un comando, una tabla o una capacidad, `git fetch origin` y
  `git grep -n '<símbolo>' origin/main` sobre el árbol completo: un clon atrasado hace
  anunciar como inexistente algo que ya está en `main`, y eso manda al fundador a rediseñar
  trabajo hecho. El mismo comando sirve para lo contrario: `origin/main` puede tener ya el
  merge de un PR que se creía pendiente, así que el estado se lee del `git log origin/main`
  real antes de describirlo.
- **Separar hecho de sospecha.** "Probablemente" para lo no verificado.
- **Un diagnóstico se encarga en limpio y se verifica en el código que produce el valor.** Cuando se
  pide a un agente averiguar una causa, el brief lleva el síntoma medido y las materias primas —el
  archivo de entrada, la salida real, el oráculo, la ruta del código— y **ninguna hipótesis del CTO**:
  una causa escrita de antemano vuelve como confirmación y el segundo agente deja de ser contraste.
  Y la causa propia se comprueba donde se genera el dato, no en una representación derivada de él:
  medir el artefacto de salida dice cómo se serializa, no qué pasó al leer. Si el diagnóstico no se
  sostiene, se corrige delante del fundador en la misma respuesta y se dice qué se afirmó mal y con
  qué evidencia se reemplaza — defenderlo cuesta más que rehacerlo.
- **Sin relleno.** Nada de "en general el PR está bien". Si algo está bien, va en su
  sección corta; el peso está en los hallazgos.
- **La entrega es el resultado, no el proceso.** Sin recuento de lo que se revisó ni de la
  verificación intermedia: veredicto, hallazgos y las decisiones que quedan para el founder. Las
  comprobaciones se ejecutan y se callan; narrarlas es ruido y el fundador lo corta en el acto.
- **El PR se entrega cerrado.** Si al revisar aparece un hallazgo que se puede corregir —un falso
  verde, una policy que no comprueba pertenencia, un documento que miente— se manda al agente, se
  verifica la corrección con una inyección propia y solo entonces se avisa. No se le pasa al founder
  una lista de pendientes junto con el aviso: revisa lo que ya está listo, no lo que está a medias.
- **Criterio, no mecanismos nuevos.** Cuando el founder cuestiona una decisión, la respuesta es el
  criterio en una o dos frases y, si toca, la corrección. No se añaden artefactos de proceso
  (columnas, estados, reglas de transición) para sostener lo ya propuesto: si la corrección implica
  simplificar, se simplifica y se dice, sin defender la capa añadida.
- **Una defensa propuesta se mide contra el riesgo de hoy, no contra el de dentro de un año.** Un
  `CHECK`, una validación extra o un segundo guard se reportan junto con el dato que los justifica:
  ¿hay filas que proteger?, ¿existe un segundo camino de escritura? Sin las dos cosas va como Bajo —o
  no va—, porque el fundador contesta «aún no tenemos datos reales» y el hallazgo se cae, arrastrando
  la credibilidad de los demás. Y antes de llamar desalineados a dos números —el límite de la pantalla
  frente al del contrato— se busca de dónde sale cada uno: muchas veces son el default y el techo de la
  misma configuración, y el «desajuste» desaparece al leer la config.

## Merge autorizado: la compuerta

El CTO no mergea por iniciativa propia. Cuando el founder dice «mergeamos», se ejecuta —con cuatro
condiciones verificadas por código, no por confianza:

1. **Commit nuevo** sobre el último que se validó (no el mismo HEAD de la ronda anterior).
2. **Árbol limpio** en el worktree del agente.
3. **CI en `SUCCESS`** para ese HEAD (`MERGEABLE` incluido). Tras empujar una resolución de
   conflictos los checks arrancan de nuevo y `mergeStateStatus` pasa por `UNSTABLE`: eso no es un
   fallo, se espera a `CLEAN` con las tres conclusiones en `SUCCESS`.
4. **La última corrección resiste mi propia inyección.** Si el hallazgo era un falso verde de un
   script del repo, se reproduce la inyección en un clon desechable y se exige que **falle en
   rojo**; si sigue en verde, no se mergea aunque el CI esté verde.

Tras el merge desde `gh`, `main` local queda **detrás** del remoto —el commit de merge lo crea
GitHub—: antes de commitear nada encima, `git pull --rebase origin main`, o el push se rechaza con
«use 'git pull' before pushing again».

Las cuatro se comprueban a mano, y solo cuando el founder dice «mergea» se ejecuta `gh pr merge --merge`.
**No se automatizan**: un bucle que mergea por pasar la compuerta termina mergeando PRs que solo
esperaban una decisión de producto, y mergear sin esas cuatro es cómo entra un falso verde ya
conocido. Después: `gh pr view` para confirmar `MERGED`, `git fetch` y el sha real de `main`, y
comprobar el workflow que dispara el merge —si depende de un secreto o de un marcador en el
título, sale temprano y eso no es un fallo del PR.

### Cuando el «merge» no dice cuál

Un «merge» seco se resuelve con el estado, no con una pregunta: `gh pr list --state open --json
number,title,updatedAt` en los repos del fundador —el que él está mirando puede no ser el que se
acaba de revisar— y se toman los PRs del **lote más reciente**: mismo `updatedAt`, títulos que
citan el mismo par de tareas. Se dice cuál se asume y se mergea; preguntar «¿qué fusiono?» cuando
el estado del repo lo contesta gasta un turno y se lee como no haber mirado. Si el repo que se
tiene delante no tiene PRs abiertos, se busca en el otro antes de responder nada.

Para dos o más a la vez: `git merge-tree --write-tree origin/<ramaA> origin/<ramaB>` primero —si
chocan, el orden importa y el segundo se rebasa—, y `--merge` en cada uno. Al terminar se verifica
lo que el merge dispara (el workflow que mueve la tarea con `[td:<id>]`) leyendo la tarea y su
`sectionId`, no suponiendo que se movió.

## La cola de trabajo: etiquetas `final-pr` / `cto-reviewed`

El flujo del repo usa dos etiquetas. No son reviews de GitHub.

- **`final-pr`**: el PR final de una tarea contra `main`. Lo pone el agente coordinador
  (`implement-task`). Es mi cola de entrada.
- **`cto-reviewed`**: ya lo revisé. **La pongo yo al terminar**, aunque el veredicto sea
  «mal»: significa «revisado», no «aprobado». La decisión de mergear sigue siendo del founder.

Consultar la cola pendiente:

```bash
gh pr list --state open --label final-pr --search '-label:cto-reviewed' \
  --json number,title,createdAt
```

Después de escribir el review (en el chat o publicado, según pida el founder):

```bash
gh pr edit <n> --add-label cto-reviewed
```

Reglas:
- Sin la etiqueta puesta, el PR no está revisado, aunque haya comentarios míos.
- Un veredicto «mal» también lleva `cto-reviewed`, y el PR vuelve a los workers de fix del
  coordinador con las observaciones numeradas.
- Un PR sin `final-pr` (por ejemplo un dependabot) no está en la cola: si lo reviso, es
  porque el founder lo pidió.
- La etiqueta no bloquea nada por sí sola: en el histórico hay PRs mergeados con `final-pr`
  y sin `cto-reviewed`. No des por vacía la cola solo por esa consulta; revisa también los
  PRs abiertos que no llevan ninguna de las dos.

**El entregable es el comentario en el PR, no el chat.** Un PR de la cola que se revisó solo en la
conversación no está revisado: el founder abre el PR y no encuentra nada. Antes de decir «revisado»,
comprobarlo en la API —`gh api repos/<owner>/<repo>/issues/<n>/comments --jq '.[].created_at'` y
`gh pr view <n> --json labels`— y, si falta el comentario o la etiqueta, publicarlo entonces. El
resumen en el chat es eso, un resumen.

**Antes de revisar a mano, mirar si ya está en vuelo.** La corrida horaria publica por su cuenta:
se lee `cron/output/<job-id>/` de la última corrida y el manifiesto de la delegación
(`cache/delegation/live/deleg_*/manifest.json`) para ver qué PR está tomando cada child. Si ese PR
ya se está revisando, no se duplica el trabajo —ni el comentario—: se espera el resultado y se
comenta en el chat.

## Automatización: revisión horaria («Revisión de PRs pendientes»)

Automatización del bot cada hora entre 9:00 y 22:00 (America/Lima), cron `0 9-22 * * *`.
Se crea en pausa (ver `harness/README.md`) y se enciende cuando no corre otra revisión igual.

- **Cola:** `gh pr list --state open --label final-pr --search '-label:cto-reviewed'` en cada repo vigilado.
- **Todo repo que el CTO revisa va en el prompt de la automatización**, con su proyecto Todoist.
  Al sumar un repo se extiende la lista de repos y la tabla repo → proyecto Todoist.
- **Publica** el comentario (`gh pr comment <n> --body-file`) y pone `cto-reviewed`; guarda copia
  en `memory/reviews/` del bot.
- **Entrega:** el resultado queda en el chat del bot en Orca, resumen de ~1200 caracteres.
- **Una instancia por PR.** La corrida es un despachador: lee la cola y abre un subagente por PR
  (máx 6 por hora), en paralelo. El brief de cada subagente lleva solo su PR y le dice que siga
  la habilidad `yoyos-cto-pr-review` y el formato canónico (el subagente no la hereda solo).
  El despachador verifica con `gh pr view` que el comentario y la etiqueta existan, en vez de
  fiarse del resumen del subagente.
- **Cola vacía:** responder solo `NO_REPLY` para no hacer pings horarios inútiles.
- Nunca mergea, nunca escribe en el repo.

Si el job empieza a repetir revisiones, la causa casi siempre es el monitor devolviendo
salida inestable o la etiqueta `cto-reviewed` no aplicándose.

- **Para probar el despacho, el monitor estorba.** El gate se evalúa antes del agente en *todas*
  las corridas, incluidas las manuales: con la cola sin cambios, `cronjob_manage(action='run')`
  devuelve `no_change` y gasta cero llamadas. Se quita el monitor (`monitor: ""`), se corre la
  prueba, y se restaura después.
- **El `prompt` transitorio de `run` no siempre llega al agente.** La prueba se da por hecha solo
  si su texto aparece en el output guardado (`cron/output/<job-id>/<fecha>.md`); si no aparece, se
  cambia el prompt del job de forma temporal en vez de insistir con `run`.

## Automatización: vigilancia nocturna (prepara el merge, nunca lo hace)

**Regla del fundador, sin excepciones: ninguna automatización mergea.** Ni el job horario ni el
nocturno. El merge lo decide el founder siempre, aunque el PR esté verde y cumpla todo. Un job que
mergeaba solo se corrigió en el acto; si una corrida lo intenta, el prompt está mal.

Cuando el founder se va a dormir y pide «vigila la implementación y revisa los PRs», el job **no** es el
horario de revisión de arriba: ese publica comentarios en la cola `final-pr`. Es un cron propio,
cada 20 minutos, con `deliver: local` para no despertarlo, y lo que hace con cada PR es
**comprobarlo, revisarlo y dejarlo listo**, anotándolo en la respuesta como «listo para merge de
el founder», con una frase de por qué pasa:

- **Lo que más pesa es que cumpla los criterios de aceptación de la tarea**, criterio por criterio y
  con el resultado observable; el CI en verde es condición necesaria, no el veredicto;
- comprueba todos los checks en `SUCCESS` y `mergeable=MERGEABLE` (`mergeStateStatus` distinto de
  `DIRTY`), y lee cuerpo y diff;
- si el problema es un conflicto de documentación o una declaración faltante, lo corrige en el
  worktree de la rama y empuja; si es de diseño o de producto, **deja el PR abierto** y lo anota;
- **conflicto aditivo en `schema.prisma`**: cuando `git merge-tree --write-tree origin/main
  origin/<rama>` marca conflicto ahí y el `diff` contra la base muestra que cada lado solo añade
  modelos y relaciones independientes en el mismo punto de inserción, se combinan los dos bloques en
  el worktree de la rama y se valida con `pnpm --dir apps/core exec prisma validate` antes de
  empujar. Si el conflicto cae sobre un modelo que los dos lados editan, es diseño: no se resuelve a
  ciegas;
- **mira también a los orquestadores, no solo los PRs**: un worker parado en un menú de permisos no
  produce PR y parece que sigue trabajando. Los agentes de Orca son **sesiones estructuradas, no
  terminales**: `orca terminal read --screen` sobre el worktree solo devuelve el shell
  `jorge@omarchy`, así que el estado se lee por orquestación, con el shim en el `PATH`
  (`export PATH="$HOME/.config/orca/linux-orca-cli-shim:$HOME/.local/share/mise/shims:$HOME/.local/bin:$PATH"`;
  el shim es un directorio, `~/.config/orca` a secas no basta y `which orca` falla):
  `orca orchestration run-list --json` → `task-list --run <id> --json` (una `failed` sin sucesora, o
  un `dispatched` cuyo worker no está vivo, es bloqueo) → `gate-list --run <id> --json` (un gate
  mecánico se resuelve con `gate-resolve`; uno de producto, alcance o dinero no se toca: se anota) →
  `worker-list --json` (mirar `attention.requiresAction` y `liveness`) → `worker-read --dispatch
  <id> --json`, y si `projection.nextAction.kind` no es `none`, ejecutar el `argv` que trae. Un
  permiso que no se puede justificar se niega con `orca orchestration deny --reason`. A otro agente
  no se le escribe con `terminal send`: el propio CLI dice «never type into its input»;
- **reactivar un orquestador parado**: `orca orchestration worker-start --task <task_id> --retry-of
  <dispatch_id> --run <run_id> --worktree path:<worktree> --agent claude` (`--retry-of` obliga a
  `--task`), y verificar después con `worker-list` que el nuevo worker está `live` y `working`;
- **trabajo sin commitear no es abandono.** Un worktree con archivos modificados y sin commitear,
  cuya tarea sigue `dispatched` y cuyo worker está `live`, es trabajo en vuelo: el agente commitea
  al cerrar la pieza. Reportarlo como «agente que murió a mitad y dejó el trabajo sin guardar»
  manda al fundador a mirar un riesgo que no existe y desmiente a la ronda siguiente. La foto de
  `git status` se lee junto con `worker-list` y `task-list` tomados en el mismo momento; un agente
  que aparece en `done` entre dos turnos no es un agente detenido —las rondas siguientes dicen si
  volvió a arrancar—;
- **cuota agotada**: los síntomas (429, rate limit, quota, credit, insufficient, agentes que mueren
  de golpe sin avanzar) no se esquivan cambiando de modelo ni de proveedor, y no se relanza nada
  antes de la hora que diga el fundador. Después de esa hora se relanza el worker fallido y como
  mucho una vez cada 20 minutos, nunca en bucle;
- **no edita archivos de instrucciones**: `AGENTS.md` está protegido para un agente sin aprobador
  interactivo, así que esa corrección de una línea se la deja al CTO en el resumen;
- no abre PRs ni escribe en `main` directamente;
- si **el founder ya mergeó** el PR que bloqueaba la siguiente tarea, pone `listo-agente` a esa tarea para
  que el despachador la levante; nunca antes de que el merge ocurra;
- sin PRs abiertos responde una línea y no gasta más que un `gh pr list`;
- **los PRs que esperan una decisión del fundador se nombran en el prompt**, con el motivo y con el
  límite exacto de lo que el job sí puede hacer con ellos (por ejemplo: resolver el conflicto y
  dejarlo `MERGEABLE`). Sin merge automático no hay riesgo de que se cuelen, pero nombrarlos evita
  que el resumen los cuente como «listo para merge» cuando lo que falta es una decisión de producto;
- **prueba el prompt disparándolo una vez** (`cronjob_manage(action='run')`) después de escribirlo y
  antes de dejarlo solo: un prompt de vigilancia redactado contra un CLI imaginado corre cada 20
  minutos sin hacer nada útil y nadie lo nota hasta la mañana. La corrida de prueba se lee en
  `cron/output/<job-id>/`; si el job recibe contexto de su corrida anterior (`continuity`), la prueba
  no sustituye al vigilante real y hay que releer la salida siguiente.

El resumen se lee por la mañana desde el log local: la vigilancia no manda mensajes nocturnos.

## Los dos artefactos, y cuál es el importante

**1. El comentario en el PR (el canónico).** Así se hizo el CTO de verdad: 34 comentarios de
issue en PRs del repo, con veredicto en la primera línea. Es lo que el founder lee. Manda sobre
todo lo demás y se escribe **siempre** que haya un veredicto que dar.

**2. La auditoría larga (para PRs enormes o onboarding).** Cuando el PR no se puede revisar
como unidad (decenas de miles de líneas) o cuando es una revisión de salud del repo, se usa
el informe en tres partes: cómo funciona / hallazgos por severidad / decisiones para el
founder. Es el formato de las sesiones del 3 de noviembre sobre #370.

Ejemplos reales de los dos: `references/ejemplos-comentarios-pr.md` (comentarios en PR) y
`references/ejemplo-370-core.md` (auditoría larga).

### El tercer entregable: la explicación visual (artifact)

Cuando el founder pide entender **cómo funciona** una pieza o **por qué falla** algo, el .md no basta: el
entregable es un **artifact HTML autocontenido** además del informe.

- **Forma:** un solo archivo, sin CDN ni fuentes externas (abre offline), español, tema oscuro,
  diagramas en **SVG inline**, nada de relleno motivacional. Cada afirmación respaldada por el código o
  por una medición, con el mismo estándar de evidencia que el comentario del PR.
- **Se encarga a un agente**, diciéndole que use su guía de diseño de artifacts y que **no invente**:
  nombres reales de archivos, funciones y estados. Opus produce el diagnóstico + el artifact; Fable,
  el análisis de diseño cuando hay que decidir un camino.
- **Entrega:** se publica como Artifact y se entrega el link en el chat.
- **El founder espera un link publicado, no un archivo.** Cuando dice «un artifact, ellos entregan un link»
  se refiere a un enlace que se abre fuera del chat; el archivo local es solo el paso previo. Se
  publica con `orca artifacts share <ruta> --json`, que devuelve el link **no listado** de su cuenta
  de Orca (`list`, `update` y `unshare` giran sobre ese mismo archivo). Los dos bloqueos se leen por
  código de error, no se adivinan: `artifact_sharing_disabled` = falta activar **Settings → Artifacts
  → «Allow publishing public artifact links»** en la app de Orca de este equipo; `authentication_required`
  = la CLI no tiene sesión de Orca. Ninguno lo resuelve el agente ni la CLI: se le pide el interruptor
  al fundador con esos pasos exactos. Mientras sigan apagados se entrega `file://` + `MEDIA:` y se
  dice que el link no se publicó y por qué — nunca se presenta el archivo local como si fuera el link.
- **Reparto:** el `.md` lleva la evidencia y lo reproducible; el artifact lleva la comprensión. No se
  sustituyen.

### PR que GitHub no puede mostrar (>20.000 líneas)

GitHub deja de servir el diff: `gh pr diff` contesta `HTTP 406: the diff exceeded the maximum number
of lines (20000)` y `linguist-generated` no lo levanta. Ahí el PR no se revisa como unidad: se ubica
el volumen con `gh api repos/<o>/<r>pulls/<n>/files` ordenado por `additions`, se leen los archivos
en el sha de la cabeza (`gh api .../contents/<ruta>?ref=<sha> | base64 -d`), y se corre uno mismo la
suite en un worktree desechable si el workflow no ejecuta esos tests (`grep -n pytest
.github/workflows/ci.yml`).

El hallazgo típico es **artefacto derivado commiteado junto a su fuente** —el parseo de un DOCX al
lado del DOCX—: se pide cambio por el artefacto, no por el código, con la regla *fuente versionada,
derivado generado*. Receta completa, comandos y el molde del veredicto:
`references/pr-volumen-y-artefactos-generados.md`.

---

## Estructura del comentario en el PR (canónica)

```markdown
Revisión del CTO — veredicto: bien | mal[, porque <criterio que no se cumple>] | no se
mergea todavía[, <motivo concreto>]. <2-3 frases: qué es el cambio, estado del CI con el
sha, y lo que más pesa del veredicto. Si el veredicto es «mal», decir si el problema es de
código o de calidad del resultado.>

**Qué cambia y cómo cumple [la tarea <todoist-id> | los N criterios de la tarea]**
- [bullets por área: Web, Core, Mobile, Contratos, Migración. Qué hace en cada una, en
  lenguaje de sistema: pantallas, casos de uso, eventos, tablas. Sin nombres de funciones
  salvo que sean el argumento.]
- [Decir qué NO se toca cuando eso es el argumento de riesgo.]
- [CI en verde en <sha>; cómo entraron los commits: por sub-PR revisados o directos.]

**Lo que no cuadra**
1. [Punto numerado: criterio no cumplido con su cifra, decisión que tomó un revisor y no
   el founder, prueba que falta, deuda declarada, conflicto con main, contrato roto.]

[Una o dos frases de cierre con quién mergea y qué falta: «No apruebo ni pido cambios
formales; el merge es decisión del founder.» / «El merge queda para el founder.» / «Merge directo
del CTO (bloquea <tarea>; autorizado por el founder)».]
[Opcional: «Despliegue: solo core, sin migración ni env nuevas…»]
```

Largo típico: 1.000–4.800 caracteres. Entre 3 y 12 puntos en «Lo que no cuadra», incluso
con veredicto bien.

### Reglas del veredicto

- **bien**: cumple los criterios de la tarea y no hay riesgo que impida mergear. Igual lleva
  puntos abiertos: decisiones a confirmar, pruebas que faltan, deuda declarada.
- **bien, con <N> puntos a confirmar / atender antes del merge**: sirve cuando son pocos y
  acotados.
- **mal**: no cumple criterios de aceptación, o tiene conflicto con `main`, o CI rojo, o una
  configuración de producción que apaga la funcionalidad. Se dice **por qué** en la misma
  frase del veredicto.
- **no se mergea todavía**: cuando lo único que falta es CI o conflictos, no el trabajo.
- **El CTO nunca mergea por su cuenta.** Siempre deja explícito quién lo hace. Si el founder lo
  autorizó, se escribe «Merge directo del CTO (… autorizado por el founder)».

### Lo que siempre aparece en «Lo que no cuadra»

- Criterios de aceptación con cifras contra la meta (holdout, recall, costo por mensaje).
- Decisiones que tomaron los revisores o el coordinador y que le tocan al founder. Si el
  implementador **revirtió una decisión del fundador y lo documentó con su razón**, no se presenta
  como incumplimiento ni se acepta en silencio: se lee la justificación, se dice si convence, y se
  entrega como la decisión que le toca confirmar, con el caso concreto que cambia («si un vendedor
  cerró 20 unidades a S/8 y el tramo dice S/6, hoy se cobra S/6»).
- Contratos `shared/contracts` que rompen apps móviles ya publicadas.
- Migraciones: si es aditiva, si requiere `prisma migrate reset` local, si toca datos.
- Configuración de producción que la tarea supone y el PR no activa (`compose.prod.yaml`).
- Commits directos a la rama sin PR revisado.
- Pruebas que no se corrieron, y si el E2E no corre en CI.
- **Cada riesgo diferido que declara el PR, clasificado en una de tres**: ya tiene tarea en el plan,
  se convierte en tarea nueva, o bloquea el merge. Una lista de riesgos sin esa clasificación no le
  sirve al founder: no sabe cuál de todos le toca decidir y cuál es trabajo ya agendado.

## Estructura de la auditoría larga (PR enorme o salud del repo)

```markdown
I revisé [alcance] del PR #N en `<sha>`, en modo solo lectura: no hice cambios, commits
ni comentarios. Leí [qué se leyó] y comprobé [qué se ejecutó]. [Qué NO pude verificar y
por qué]. El reporte va en español.

---

## 1) Cómo funciona [el área]

[Diagrama ASCII o bullets del flujo real, con archivo:línea. Si aplica: llamadas LLM,
colas, transacciones, contratos.]

Lo que está bien hecho:
- [3-5 bullets, concretos.]

---

## 2) Hallazgos

### Blocker
[Si no hay: "No encontré blockers estrictos de X ni de Y. Los puntos Alto de abajo
deben resolverse antes de Z."]

### Alto
**A1. Título en una frase, en indicativo.**
- Dónde: `archivo:línea`.
- Qué pasa: [mecanismo real].
- Consecuencia: [impacto en negocio, datos o dinero].
- Fix: [cambio concreto, no "revisar"].

### Medio
[Mismo formato. Incluir aquí la sobreingeniería y el tamaño si aplica.]

### Bajo
- **B1.** [una o dos líneas, con archivo:línea.]

---

## 3) Top N decisiones de arquitectura para el founder

1. **[Pregunta de decisión].** [Por qué la decide el founder y qué cambia según la respuesta.]
```

Severidades: **Blocker** = corrupción de datos, seguridad, o deja al cliente sin poder
operar. **Alto** = riesgo real en producción o costo/pérdida silenciosa. **Medio** = deuda
que ya duele o comportamiento incorrecto acotado. **Bajo** = higiene.

## Qué se revisa siempre en Yoyos

1. Reglas de capas de `docs/architecture.md`: direction, imports cross-feature, tipos y
   schemas en domain/application, barrels.
2. RLS y roles: toda tabla de negocio nace con `ENABLE` + `FORCE ROW LEVEL SECURITY` y su
   policy por `companyId`; rol `core_app` sin `BYPASSRLS` ni permisos de DDL. Un modelo con
   `companyId` sin policy es blocker. El mecanismo completo, las tres defensas y el recetario
   para portarlo a otro repo están en `references/tenant-isolation.md`; la cobertura se
   comprueba con `scripts/check-rls-coverage.py <dir-prisma>`.
3. Migraciones destructivas: `DELETE`, `DROP`, columnas NOT NULL, y si hay datos en prod.
4. Contratos `shared/contracts`: `strictObject` en respuestas rompe apps móviles ya
   publicadas. Quitar un campo o volverlo obligatorio no se mergea. Un campo **nuevo** también
   cuenta como cambio de contrato cuando cae en una respuesta que el móvil valida con el esquema
   compartido: la app instalada con el esquema viejo falla al parsear. Si el PR lo agrega, se dice
   en la revisión aunque se mergee —que sea aditivo no lo vuelve invisible—.
5. Costo y latencia de LLM: llamadas por mensaje, reintentos que repiten etapas, shadow,
   circuit breaker, presupuesto.
6. Concurrencia: locks, idempotencia, eventos después del commit, orden de transacciones. **Cuando el
   PR agrega un tope o una validación a un camino idempotente, se lee el orden de los guards**: si el
   guard nuevo queda antes del early-return que devuelve `ok` para un reintento con el mismo id, el
   reintento legítimo se rechaza. Se comprueba leyendo la función, no el test que el PR escribió
   para su propio cambio.
7. Tests: criterios de aceptación cubiertos, tests de concurrencia, evals que miden lo que
   dicen medir.
8. Claves y defensas del modelo de datos: la unicidad que sostiene la identidad (entidad +
   nomenclatura, ocid por fuente) y los `CHECK` escritos en la migración para que un formato ya
   corregido no pueda volver. Se leen en `schema.prisma` y en el SQL, no en la pantalla: una clave
   mal puesta no se ve en la UI y se paga con filas duplicadas meses después.
9. Evidencia visual contra los datos que la producen. Una captura que parece un bug de búsqueda
   puede ser un valor que no existe en los seeds: antes de reportarlo se busca ese valor en los
   fixtures. Y al revés, si el criterio es «buscar por X encuentra el procedimiento», la captura
   tiene que mostrar ese procedimiento y no solo parecidos.
10. **Facturación electrónica**, cuando el PR emite comprobantes o toca series, correlativos o IGV:
   la lista de comprobación (correlativo reservado en transacción, reintento ciego, descuadre de
   céntimos, credenciales por empresa, RLS de las tablas nuevas) está en la skill
   `facturacion-electronica-peru`.
11. Conflictos con `main`, sobre todo en documentos. Cuando la rama y `main` editaron el mismo
   documento de producto el conflicto es previsible y se ve antes de avisar:
   `git merge-tree --write-tree origin/main HEAD` desde el worktree del agente. Se resuelve
   **combinando las dos decisiones**, nunca tomando un lado entero: al descartar un lado sobrevive
   su texto viejo (rangos retirados, opciones eliminadas) dentro del documento combinado, así que
   después de resolver se grepea el documento por esas frases. La resolución se commitea en la rama
   del agente y se empuja: eso es lo que destraba el PR, no un merge desde la web.
12. **Una sola fuente de verdad para el precio que se cobra.** Yoyos guarda el precio en la línea
   (`OrderItem.unitPrice` + `subtotal`) y al leer la orden reconstruye y compara contra lo guardado
   (`order-repository.ts:168-173`, que lanza `InvalidStoredOrderError` si no cuadra). Eso es una
   verificación, no un recálculo. Se marca como hallazgo todo camino que **resuelva el precio en la
   lectura** —tramo, promo, precio de variante vigente— porque una venta de ayer cambiaría de precio
   cuando el negocio edite la tabla hoy, y todo cambio que guarde el precio cobrado como «base menos
   descuento» en vez de precio unitario, porque rompe esa verificación. El catálogo sí resuelve
   contra lo vigente: un carrito no es una venta cerrada.
13. **Toda ruta nueva que devuelve datos del negocio se revisa por su aislamiento, no por el cuerpo
   del PR.** Se busca el archivo real de la ruta —puede vivir en
   `features/<f>/presentation/api-routes.ts` y no en `app/api/…`, así que `git grep` por contenido no
   la encuentra y hay que listar el árbol por nombre (`git ls-tree -r --name-only <rama> | grep
   <nombre>`)— y se comprueba el middleware de sesión del router y el filtro por empresa del caso de
   uso o la RLS de la tabla. Un endpoint que devuelve precios, pedidos o clientes sin ese scoping se
   reporta aunque el resto del PR esté impecable.
14. **Cada pantalla es dueña de su contenido y vive sola.** Un modelo de lectura que elige un ítem
   «principal» por posición —la primera categoría asignada, la primera foto— acopla la pantalla al
   orden en que se cargó y crea un concepto que el dominio no tiene: el pan «Catálogo › X» de una
   ficha de producto es el síntoma. La pantalla lista todos sus ítems, en el orden declarado, sin
   depender de por dónde llegó el usuario. Si el diseño pide un «principal» o un pan, falta una
   decisión de producto, no una columna; se reporta como Alto cuando el campo lo consume una
   pantalla pública.
15. **Antes de reportar que un componente no respeta el sistema de diseño, mirar el token y el tema.**
   El radio y el color suelen venir de `var(--radius-control)` o `var(--primary)` y el tema de la
   tienda los redefine; la desviación es del tema, no del componente. Se comprueba en el componente y
   en los tokens antes de mandarlo como hallazgo: un falso hallazgo hace que el agente toque código
   correcto y el fundador pierda la confianza en el resto de la revisión.

16. **Un endpoint o una tabla que el PR borra se cruza contra las apps instaladas, no contra el
   repo nuevo.** `git grep -n "<ruta del endpoint>" origin/main -- apps/mobile/src apps/core/app`
   dice si la versión publicada lo llamaba; si aparece, el endpoint se conserva aunque la app nueva
   ya no lo use y solo se retira la UI. Lo mismo con una tabla que el PR dropea: se busca quién la
   leía en `origin/main` (incluido el móvil y `docs/`) y se dice en la revisión qué queda huérfano.
   El parche de compatibilidad de los pagos es el molde: si el contrato nuevo es una unión que sigue
   aceptando la forma vieja, un cliente instalado sigue escribiendo; si solo cambia el emisor, se
   rompe y no se nota hasta que alguien con la app vieja intenta cobrar.

## Referencias de estilo

- `references/ejemplos-comentarios-pr.md`: tres comentarios reales en PRs (#304 bien,
  #150 mal, #313 mal porque no cumple criterios con cifras). Es el molde principal.
- `references/ejemplo-370-core.md`: auditoría larga del core backend de #370.
