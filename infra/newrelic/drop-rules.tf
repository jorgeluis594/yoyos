# Pipeline cloud rules: dropped data does not count as ingest.
# They replace newrelic_nrql_drop_rule, which reached end of life in August 2026.

resource "newrelic_pipeline_cloud_rule" "ssh_rejected" {
  count       = var.ssh_drop_rule_enabled ? 1 : 0
  name        = "drop-ssh-rejected"
  description = "Drops rejected SSH attempts (bots). Keeps Accepted logins."
  nrql        = "DELETE FROM Log WHERE logtype = 'linux_auth' AND message NOT LIKE '%Accepted%' AND (message LIKE '%[preauth]%' OR message LIKE '%Invalid user%' OR message LIKE '%Connection reset by%')"
}

resource "newrelic_pipeline_cloud_rule" "extra" {
  for_each    = var.extra_drop_rules
  name        = each.key
  description = "Additional rule from extra_drop_rules."
  nrql        = each.value
}
