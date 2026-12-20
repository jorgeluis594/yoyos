# PR que GitHub no puede mostrar

Cuando un PR pasa de ~20.000 líneas, GitHub deja de servirlo: `gh pr diff <n>` y la API contestan
`HTTP 406: the diff exceeded the maximum number of lines (20000)` con `PullRequest.diff too_large`.
Marcar los archivos con `linguist-generated` en `.gitattributes` ayuda a la UI pero **no levanta ese
tope**. Sin diff no hay revisión de unidad: se reconstruye el PR con tres preguntas y se ejecuta lo
que el gate no ejecutó.

## 1. ¿Dónde están las líneas?

```bash
gh api "repos/<owner>/<repo>/pulls/<n>/files?per_page=100" \
  | jq -r '.[] | "\(.additions)\t\(.filename)"' | sort -rn | head -15
gh api "repos/<owner>/<repo>/pulls/<n>/files?per_page=100" \
  | jq -r '.[].filename' | sed 's/.*\.//' | sort | uniq -c | sort -rn
```

La segunda página se pide con `&page=2`. Si las primeras filas son `.json`/`.csv`/`.lock` y no
código, el veredicto no es sobre la implementación.

## 2. ¿Qué son esos archivos?

Sin traerse el PR, se leen en el sha de la cabeza:

```bash
gh pr view <n> --json headRefOid -q .headRefOid        # sha real
gh api "repos/<owner>/<repo>/contents/<ruta>?ref=<sha>" -q .content | base64 -d | head -c 700
# o, para varias rutas:
git fetch origin <rama> && git show <ref>:<ruta> | head -40
```

Un vistazo a las primeras llaves revela si es el texto fuente de un documento oficial, un snapshot
de tests, o datos derivados de otro artefacto que también está en el PR.

## 3. ¿Los tests que agrega corren en el gate?

```bash
grep -n "pytest\|test\|ruff" .github/workflows/ci.yml
```

Hay repos donde la suite de un servicio vive fuera de CI a propósito (solo corre un linter o un
`check`). Entonces el PR «pasa el gate» sin que nada se haya ejecutado. Se corre uno mismo, en un
worktree desechable del sha:

```bash
git worktree add --detach <scratch>/pr<n> <sha>
cd <scratch>/pr<n>/<servicio>
uv run --project . --frozen pytest <rutas afectadas> -q     # Python
pnpm test <filtro>                                          # JS/TS
```

Se cita el resultado real con cifra («203 tests pasan en 72 s»), no «el CI está verde».

## Hallazgos típicos de esta clase de PR

- **Artefacto derivado commiteado junto a su fuente.** El parseo de un DOCX/PDF guardado al lado
del original es dos verdades: divergen y nadie sabe cuál manda. Regla: *fuente versionada, derivado
generado en build*; si se cachea, que sea artefacto de CI, no git.
- **Datos sin fuente verificable.** Un manifiesto que declara «no se commitearon los bytes» deja
esos documentos sin hash recomputable: se dice explícito, porque el dato parece verificado y no lo
está.
- **Volumen fuera de alcance.** Se separa lo que se necesita para **reconocer** (barato; conviene
  cubrir todos los casos) de lo que se necesita para **producir** (caro; solo el caso del MVP).
- **Mitigación sin efecto.** Un `.gitattributes` —y el test que lo vigila— no resuelve el problema
  de fondo: se reconoce el intento y se pide el arreglo real.
- **Procedencia de tercera mano.** Comparar `sha256` declarado contra el archivo versionado, y
  comprobar si el archivo fuente existe en el repo: sin fuente no hay verificación, solo promesa.

## Cómo se escribe el veredicto

Se pide cambio por **el artefacto**, no por la calidad del código —que puede ser mejor que la media:
los criterios de aceptación suelen estar cubiertos y con tests buenos—. Apertura del tipo «el código
está bien, lo commiteado no», y cierre con la propuesta concreta (fuente + manifiesto delgado +
generación en build) y su efecto en líneas (de cientos de miles a unos miles).
