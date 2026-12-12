# New Relic alerts and drop rules

Terraform for Yoyos production alerting in New Relic, sized for the free plan (100 GB/month ingest).
Nothing here has been applied yet; thresholds are a first proposal for current low traffic.

## What it creates

| Condition | Threshold | Why |
| --- | --- | --- |
| Web: transaction errors | Critical: 5+ in 5 min. Warning: 1+ | At low traffic a count is steadier than a percentage |
| Web: p95 latency | Warning: >1.5 s for 15 min. Critical: >3 s for 10 min | Prisma transactions time out at 5 s |
| Web: agent stopped reporting | No transactions for 30 min | Container down or agent off |
| Checkout: technical failure on confirmation | 1 | `http_request_completed` with `operation=confirm_checkout` and `outcome=technical_failure` |
| Logs: repeated errors by event | 3+ of the same `event` in 5 min | One incident per event |
| Logs: fatal | 1 | The process is about to exit |
| Logs: critical event | 1 | Payments, checkout, event publication, WhatsApp messages, order numbering, stock, chat queue |
| Synthetic: /health down | Fails from every location for 3 min | Ping each minute from São Paulo and N. Virginia; ping monitors carry no extra cost |
| Worker: no signal | No transactions for 10 min | Needs the agent in the worker ([proposal](../../docs/drafts/newrelic-worker-instrumentation.md)) |
| Worker: failed jobs | 3+ failed or dead-lettered per handler in 15 min | Needs change 3 of the proposal |
| Host: accepted SSH login (optional, off) | 1 | Security signal; also fires for your own logins |

All conditions belong to the "Yoyos production" policy; a workflow emails on activation and close.

**Drop rules** (Pipeline cloud rules; dropped data does not count as ingest):

- `drop-ssh-rejected`: rejected SSH attempts (`[preauth]`, `Invalid user`, `Connection reset by`), keeping `Accepted` logins.
- `extra_drop_rules`: `terraform.tfvars.example` has a commented candidate for the `GET /login` from `::1` every ~5 s.
  Enable it only after the query next to it shows it matches nothing else.

`newrelic_nrql_drop_rule` reached end of life in August 2026, hence `newrelic_pipeline_cloud_rule`.

## Before applying

Attribute names come from the code (`docs/logging.md`); confirm them in the account (Query your data):

```sql
SELECT count(*) FROM Log WHERE service = 'yoyos-core' FACET level SINCE 1 day ago
SELECT count(*) FROM Log WHERE logtype = 'linux_auth' FACET hostname SINCE 1 day ago
```

If `level` shows numbers (50, 60) instead of `error`/`fatal`, replace `level IN ('error', 'fatal')` with `level >= 50`
in `conditions-logs.tf`.

## Apply

Terraform 1.5+ and a New Relic **User key** (NRAK-...).

```bash
cd infra/newrelic
cp terraform.tfvars.example terraform.tfvars   # set account_id and alert_email
export NEW_RELIC_API_KEY="NRAK-..."              # never in a file
terraform init
terraform plan
terraform apply
```

State and `terraform.tfvars` are git-ignored. Keep state outside the repository (for example a remote backend).

## Without Terraform

1. **Alerts > Alert policies > New alert policy**: "Yoyos production", one incident per condition and signal.
2. **Alerts > Destinations > Email**, then **Alerts > Workflows**: filter on the policy, email channel, notify on activated and closed.
3. For each condition: **Add alert condition > Write your own query** with the `nrql` query, window and thresholds from `conditions-*.tf`.
   For the no-signal conditions, enable *Loss of signal* with the `expiration_duration`.
4. **Synthetic monitoring > Create monitor > Ping**: `https://app.yoyos.lat/health`, every minute, validation text `ok`,
   São Paulo and N. Virginia; then the `SyntheticCheck` condition from `synthetics.tf`.
5. **Pipeline control > Cloud rules**: one rule per `DELETE FROM Log ...` in `drop-rules.tf`. First run the same query with
   `SELECT count(*)` instead of `DELETE` to see what it would drop.
