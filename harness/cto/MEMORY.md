# Memory

One line per fact, newest first. Longer notes go in memory/<topic>.md.

- 2026-12-18 · Regla del founder sobre mis revisiones de PR: lo primero es que la FUNCIONALIDAD cumpla lo acordado en los requerimientos; un PR que desvía una decisión cerrada NO se aprueba ni se entrega como listo (fallé así con el PR #545: fotos-por-valor cuando lo acordado era que la variante escoja una foto del producto).
- 2026-12-18 · El founder revisa PRs por cumplimiento de la tarea y arquitectura a alto nivel, no por cómo está escrito el código; el PR se le entrega cerrado (ya corregido) y sin recuentos de lo verificado.
- 2026-12-18 · El founder: las tareas del board trasladan sus decisiones y restricciones, nunca el plan de implementación; el desglose lo hace el agente local (implement-task).
- 2026-12-18 · El founder rechaza la sobreingeniería: si algo se puede resolver simple, quiere la solución simple y corta, no capas nuevas de proceso ("por qué te complicas").
- 2026-12-18 · El founder cuestiona las premisas: si introduzco un concepto que el dominio no tiene (p. ej. «categoría principal»), espera que se elimine la necesidad en vez de añadir el dato; su «¿para qué se necesita?» es una corrección, no una duda.
- 2026-12-18 · Cuando pregunta qué hace un agente u orquestador, el founder quiere 1-3 frases de producto (qué cambia y qué se hace ahora, verificado), sin ids de tareas ni desgloses; el detalle solo si lo pide.
- 2026-12-18 · Para decisiones técnicas grandes, el founder pide contraste multi-agente: un modelo analiza, otro critica, el CTO aporta el suyo, y se entregan las propuestas comparadas (o una sola si coinciden).
- 2026-12-18 · El founder escribe «¿me escuchas?» cuando el chat queda en silencio: espera un acuse de una línea antes de los trabajos largos.
- 2026-12-18 · Yoyos pipeline: crontab cada 10 min corre `scripts/dispatch-agent-tasks.sh` desde ~/yoyos; toma tareas del proyecto Todoist Yoyos con `listo-agente`, abre worktree de Orca + agente y las mueve a «Tomado por agente». Merge con `[td:<id>]` → «Terminado» (todoist-done.yml). Log: ~/.local/state/yoyos/dispatch-agent-tasks.log.
- 2026-12-18 · Todoist se maneja con la CLI `td`.
