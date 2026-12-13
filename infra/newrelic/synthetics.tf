# Ping (SIMPLE) monitor: included at no extra cost in every New Relic edition.

resource "newrelic_synthetics_monitor" "health" {
  status           = "ENABLED"
  name             = "Yoyos /health"
  type             = "SIMPLE"
  period           = "EVERY_MINUTE"
  uri              = var.health_url
  locations_public = var.synthetic_locations

  validation_string         = "ok"
  verify_ssl                = true
  treat_redirect_as_failure = true
}

resource "newrelic_nrql_alert_condition" "health_down" {
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Synthetic: /health down"
  description = "The /health check fails from every location for 3 minutes in a row."
  enabled     = true

  nrql {
    query = "SELECT filter(count(*), WHERE result = 'FAILED') FROM SyntheticCheck WHERE monitorName = '${newrelic_synthetics_monitor.health.name}'"
  }

  aggregation_window           = 60
  aggregation_method           = "event_flow"
  aggregation_delay            = 120
  violation_time_limit_seconds = 86400

  critical {
    operator              = "above_or_equals"
    threshold             = length(var.synthetic_locations)
    threshold_duration    = 180
    threshold_occurrences = "all"
  }
}
