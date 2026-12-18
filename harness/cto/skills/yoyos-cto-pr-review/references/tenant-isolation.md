# Aislamiento por empresa en Yoyos

Datos de negocio separados por `Company`; las tablas de autenticación son globales. La defensa no
es un filtro en el código: es Postgres negándose a devolver filas fuera del contexto.

## El mecanismo, en orden

1. **Sesión → empresa.** El `companyId` sale de la base, nunca del request: se valida la sesión
   (cookie o Bearer JWT) y se lee la pertenencia con el cliente **sin contexto** (`systemPrisma`).
   Se relee en cada request a propósito: si el `companyId` viajara en el token, un cambio de
   empresa o de rol no se reflejaría hasta que expire la sesión.
2. **El borde.** Sin sesión → 401. Con sesión pero cuenta sin empresa → 409 (`COMPANY_REQUIRED`),
   porque el registro puede estar a medias. Con empresa → el handler entero se envuelve en
   `withTenantIsolation(companyId, …)`.
3. **La propagación.** `AsyncLocalStorage`: guarda la empresa del request, no abre transacción.
4. **La ejecución.** Una extensión de Prisma intercepta `$allOperations` y, para modelos,
   `$queryRaw`, `$executeRaw` y las variantes `Unsafe`, abre una transacción corta y ejecuta
   `set_config('app.company_id', $1, true)`. El `true` es la pieza clave: la variable es **local a
   la transacción** y muere al commit, así que una conexión del pool no arrastra el tenant
   anterior. Sin contexto, `getCompanyId()` lanza: **falla cerrado**.
5. **La agrupación.** `withinTransaction` agrupa operaciones en una sola transacción con una sola
   configuración; aborta si un `Result` falla o si alguien intenta cambiar de empresa dentro.
   `prisma.$transaction` está bloqueado a propósito, para que nadie se salte el contexto.
6. **La base.** `core_app` con `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`, sin `TRUNCATE`
   ni ownership; cada tabla con `ENABLE` **y** `FORCE ROW LEVEL SECURITY`; policy con
   `USING` y `WITH CHECK (companyId = NULLIF(current_setting('app.company_id', true), '')::uuid)`.
   Sin contexto no se lee **ni se escribe** una fila, y `FORCE` hace que ni el dueño de la tabla se
   libre.

## Las tres defensas, y qué pasa si falta una

- **Rol sin `BYPASSRLS` ni DDL.** Sin esto, RLS es decorativo: la app puede leer todo y dropear el
  esquema. Es prerrequisito, no adorno.
- **`FORCE` además de `ENABLE`.** Sin `FORCE`, el dueño de la tabla (el rol que migra) se salta la
  policy y cualquier consulta con ese rol ve todo.
- **`WITH CHECK`, no solo `USING`.** Sin `WITH CHECK` se puede escribir una fila con `companyId`
  ajeno, que después nadie puede leer: corrupción silenciosa.

RLS **solo restringe**: se suma al `WHERE` de la aplicación y nunca lo amplía. Por eso un filtro
olvidado devuelve lo del tenant (o nada), no lo del vecino; y por eso el filtro en el repositorio
sigue siendo necesario para no pagar el escaneo.

## Qué revisar en un PR que toca datos de empresa

- Tabla nueva con `companyId` sin policy o sin `FORCE` → blocker.
- Modelo de negocio nuevo sin `companyId` → revisar si de verdad es global (catálogo compartido) o
  si se coló sin tenant.
- Operación de negocio resuelta con `systemPrisma` (el cliente sin contexto): es para auth y
  consultas globales; usarlo en un camino de negocio es un hallazgo aunque RLS siga aplicando.
- `prisma.$transaction` nativo en vez de `withinTransaction`: se salta la configuración del tenant.
- Persistencia diferida (promesa no esperada, tarea en background) fuera del contexto: la
  transacción ya cerró y la variable con ella.

## Números de referencia y el hueco conocido

Estado medido: 56 modelos, 41 con `companyId`, 42 tablas con RLS y policy. Las dos excepciones son
correctas: `User` no tiene policy (se lee con `systemPrisma` antes de tener contexto) y `Company`
tiene policy por `id` en vez de por `companyId`.

**No existe un chequeo automático de que una tabla nueva nazca con policy.** Hoy la cobertura se
sostiene por disciplina y por el patrón de las migraciones. Por eso, en una revisión o antes de
aprobar una migración, correr `scripts/check-rls-coverage.py <dir-prisma>` (compara modelos con
`companyId` contra las policies de las migraciones y sale en rojo si falta alguna).

## Portarlo a otro repo

- **Traer tal cual:** el rol restringido, `ENABLE` + `FORCE`, la policy, el `AsyncLocalStorage` +
  la extensión de Prisma con `set_config(..., true)`, y un test de fuga con dos empresas sembradas
  (la consulta de A no ve nada de B, y un `INSERT` con el `companyId` de B falla por policy). Sin
  ese test, RLS es teatro.
- **Adaptar en Next App Router:** no hay un middleware único que envuelva el handler con un
  `next()`. El contexto se abre **en cada borde** (server action, route handler, loader). El fallo
  cerrado es lo que salva el olvido: si un borde privado no envuelve, la operación lanza en vez de
  devolver datos ajenos.
- **Dejar fuera al principio:** `withinTransaction` con savepoints, locking por fila, timeouts por
  transacción y hooks post-commit. Existen porque la fuente tiene agregados con concurrencia de
  stock; sin ese problema son la mayor parte del código y nada del valor.
- **Lo que sí hay que nacer haciendo:** la tabla privada nace con policy y el check de cobertura,
  aunque la fuente no lo tenga. Es el único punto donde la fuente se queda corta.
