#!/usr/bin/env bash
# The domain and application of a feature stay country-agnostic (docs/architecture.md, «Country Modules»):
# no country name in a path and no country-specific term or literal in a file under features/*/domain or features/*/application.
# Country code lives in features/<feature>/infrastructure/countries/<country>/ and composition selects it.
# Only features already made country-agnostic are listed; add a feature here when its country code moves out.
# Tests and the explicit allowlist below are not checked: a test names a company's country code to select a country.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)/apps/core/src/features"

features=(invoicing)
allowlist=(
  # The in-memory stand-in for the country rules: a company in "PE" selects it, the way composition does.
  invoicing/application/receipt-test-support.ts
)
terms='\b(Peru|Perú|peru|PEN|SUNAT|Sunat|Factpro|factpro|IGV|RUC|DNI|boleta|Boleta|factura|Factura)\b|"PE"'
paths='(^|/)([Pp]eru|[Pp]erú)(/|-|\.|$)'

bad=0
for feature in "${features[@]}"; do
  for layer in domain application; do
    [ -d "$feature/$layer" ] || continue
    while IFS= read -r file; do
      skip=0
      for allowed in "${allowlist[@]}"; do [ "$file" = "$allowed" ] && skip=1; done
      [ "$skip" = 1 ] && continue
      if grep -qE "$paths" <<<"$file"; then echo "country name in the path: $file"; bad=1; fi
      hits="$(grep -nE "$terms" "$file" || true)"
      if [ -n "$hits" ]; then sed "s#^#country term in $file:#" <<<"$hits"; bad=1; fi
    done < <(find "$feature/$layer" -type f \( -name '*.ts' -o -name '*.tsx' \) ! -name '*.test.ts' ! -name '*.test.tsx' | sort)
  done
done
if [ "$bad" = 1 ]; then echo "Country-specific code belongs in features/<feature>/infrastructure/countries/<country>/." >&2; exit 1; fi
echo "domain and application are country-agnostic"
