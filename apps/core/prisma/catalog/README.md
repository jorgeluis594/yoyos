# Catálogos del sistema

Couriers y agencias son datos del sistema, iguales para todas las empresas. La app solo los lee (`core_app` no puede escribirlos).

- `couriers.json`: catálogo de couriers. Upsert por `code`, que es inmutable. Un courier se retira con `"enabled": false`, nunca borrándolo.
- `agencies.csv`: catálogo de agencias. Columnas `id,courier,external_id,name,address,district_code,enabled`:
  - `id`: UUID de la agencia en Yoyos. Se genera una sola vez al agregar la fila y nunca cambia ni se reutiliza; la carga hace upsert por este valor.
  - `courier`: `code` de `couriers.json`.
  - `external_id`: identificador del courier (en Shalom, `ter_id`). Solo sirve para actualizar el CSV; no se guarda en la base.
  - `district_code`: ubigeo de 6 dígitos que exista en `shared/countries/peru/geography-2026.ts`.
  - Las filas nunca se borran: una agencia que cierra queda con `enabled` en `false`, porque opciones y pedidos la siguen referenciando.

## Cargar

`pnpm catalog:load` (`scripts/load-catalog.ts`) valida los dos archivos y, en una sola transacción, hace upsert de couriers y agencias. Si un archivo es inválido lista todas las filas con problema y no cambia nada; repetirlo no cambia nada. Las agencias de la base que no están en el CSV no se tocan y se reportan en `catalog_agencies_not_in_file`.

No corre en los despliegues: se ejecuta a mano después de desplegar un CSV nuevo, con el rol de migraciones (`core`):

```sh
# Local
docker compose exec web sh -c 'DATABASE_URL=postgresql://core:core@db:5432/core pnpm catalog:load'

# Producción (contenedores web y db del proyecto en Coolify)
PW=$(docker exec <db> printenv POSTGRES_PASSWORD)
docker exec -e DATABASE_URL="postgresql://core:$PW@db:5432/core" <web> pnpm catalog:load
```

En local y en los tests, `scripts/seed-courier-catalog.ts` sigue cargando solo `couriers.json` al levantar la base; los tests crean sus propias agencias y no dependen de `agencies.csv`.

## Actualizar las agencias de Shalom

Shalom no publica una API. Su web (shalom.com.pe/agencias) lee la lista de `POST https://newwebservices.shalomcontrol.com/api/v1/web/agencias/listar` con cuerpo `{}`; es un endpoint interno que puede cambiar sin aviso.

- Se cargan las agencias con `destino = 1` (reciben envíos para recojo) y `ter_internacional = 0`.
- `external_id` = `ter_id`, `name` = `lugar_over` sin el sufijo ` CO`, `address` = `direccion`, `district_code` = `ubi_id` con ceros a la izquierda. Espacios normalizados.
- Al actualizar: las agencias que ya están conservan su `id` (se buscan por `external_id`), las nuevas reciben un UUID nuevo y las que ya no vienen pasan a `enabled=false`. Revisa el diff antes del commit.

## Actualizar las agencias de Olva

Olva no publica una API. Su web lee la lista de `GET https://www.olvacourier.com/wp-admin/admin-ajax.php?action=get_olva_stores`; es un endpoint interno que puede cambiar sin aviso. Pide la lista una vez y trabaja con la copia, fuera del repositorio.

- Se cargan tiendas y agentes. `external_id` = `office_id`, `address` = `direccion` con los espacios normalizados, `district_code` = `ubigeo`.
- `name` se escribe a mano: el lugar y, si hay varias en el mismo, la avenida o una referencia conocida. Sin prefijos como «TIENDA» o «AGENTE». Dos agencias de Olva no comparten nombre.
- El nombre del distrito que envía Olva suele ser el común (La Merced, Chosica, Tingo María) y no el oficial: eso no es un error. Compara el `ubigeo` con la dirección.
- Quedan fuera del CSV:
  - `365`: oficina dentro de otra empresa.
  - Oficinas de operaciones con una tienda en la misma dirección; se carga la tienda. Fuera → cargada: 6→646, 16→617, 25→371, 29→623, 44→631, 65→615, 81→494, 92→715, 98→440, 99→434, 101→611, 111→117, 123→743, 124→765, 150→605, 160→660, 164→674, 170→716, 173→689, 195→655, 198→668, 207→714, 239→636, 242→585, 258→662, 272→387, 343→612, 353→627, 355→999, 390→132, 437→910, 616→345, 667→683, 698→962, 718→962, 772→181, 1010→691.
- Distritos corregidos porque la dirección contradice el `ubigeo` de Olva; no los sobrescribas al actualizar: `369` es Anco-Huallo (`030602`) y `349` es Víctor Larco Herrera (`130111`).
- Con `enabled=false` hasta aclararlas: `471` (Olva la ubica en Cieneguilla y el mapa en Pachacámac), `994` (San Martín de Porres, Independencia o Los Olivos) y `1043` (parece un almacén sin atención al público).
- Al actualizar valen las reglas de Shalom: las que ya están conservan su `id`, las nuevas reciben un UUID y las que ya no vienen pasan a `enabled=false`.

## Actualizar las agencias de Expreso Lobato

La lista está en el arreglo `AGENCIAS` del código de https://expresolobato.pe/. No trae identificador ni ubigeo por dirección: `external_id` es un nombre fijo que pusimos nosotros (`tarma`, `satipo-terminal`) y el distrito se asigna según la localidad y la dirección.

Todas están con `enabled=false` porque la página no dice cuáles entregan encomiendas. Mientras no haya una activa, ninguna tienda puede elegir el courier. Para activar una confirmada, cambia su `enabled` a `true` en `agencies.csv` y corre la carga.

Confirma también el distrito de `santa-ana`, `huancayo-wanka`, `los-olivos` y `huaycan-filadelfia` antes de activarlas: la página no lo deja claro.
