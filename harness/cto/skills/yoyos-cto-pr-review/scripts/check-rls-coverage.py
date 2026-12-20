#!/usr/bin/env python3
"""Comprueba que todo modelo con `companyId` tenga policy RLS en las migraciones.

Uso: check-rls-coverage.py [dir-prisma]   (por defecto apps/core/prisma)
Sale 1 si hay modelos con companyId sin policy, o tablas con RLS sin policy.
Modelos exentos, por diseño: User (se lee sin contexto) y Company (policy por id).
"""
import re
import sys
from pathlib import Path

EXEMPT = {"User", "Company"}

root = Path(sys.argv[1] if len(sys.argv) > 1 else "apps/core/prisma")
schema = (root / "schema.prisma").read_text()

models, current = {}, None
for line in schema.splitlines():
    match = re.match(r"^model (\w+) \{", line)
    if match:
        current = match.group(1)
        models[current] = {"companyId": False, "table": current}
        continue
    if current is None:
        continue
    if re.match(r"^\s+companyId\s+", line):
        models[current]["companyId"] = True
    if re.match(r"^\s+\}\s*$", line):
        current = None

explicit = {}
for line in schema.splitlines():
    match = re.search(r"@@map\(\"(\w+)\"\)", line)
    if match and current:
        explicit[current] = match.group(1)

rls, policies = set(), set()
for migration in sorted((root / "migrations").glob("*/migration.sql")):
    text = migration.read_text()
    rls.update(re.findall(r'ALTER TABLE "?(\w+)"? ENABLE ROW LEVEL SECURITY', text))
    rls.update(re.findall(r'ALTER TABLE "?(\w+)"? FORCE ROW LEVEL SECURITY', text))
    policies.update(re.findall(r'CREATE POLICY \w+ ON "?(\w+)"?', text))

with_company = [m for m, v in models.items() if v["companyId"]]
missing = [m for m in with_company if m not in policies and m not in EXEMPT]
forced = [t for t in policies if t not in rls]

print(f"modelos: {len(models)} · con companyId: {len(with_company)}")
print(f"tablas con RLS: {len(rls)} · con policy: {len(policies)}")
if missing:
    print("SIN POLICY (blocker): " + ", ".join(missing))
if forced:
    print("POLICY SIN ENABLE/FORCE: " + ", ".join(sorted(forced)))
if not missing and not forced:
    print("Cobertura RLS OK")
sys.exit(1 if missing or forced else 0)
