# Require the worker to preload the agent (see docs/drafts/newrelic-worker-instrumentation.md). Enable with enable_worker_conditions = true.

resource "newrelic_nrql_alert_condition" "worker_silent" {
  count       = var.enable_worker_conditions ? 1 : 0
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Worker: no signal"
  description = "No worker transactions in 10 minutes. recover-due-stock-deductions runs every minute, so silence means the worker is down or stuck."
  enabled     = true

  nrql {
    query = "SELECT count(*) FROM Transaction WHERE appName = '${var.worker_app_name}'"
  }

  aggregation_window             = 300
  aggregation_method             = "event_timer"
  aggregation_timer              = 60
  expiration_duration            = 600
  open_violation_on_expiration   = true
  close_violations_on_expiration = true
  violation_time_limit_seconds   = 86400

  critical {
    operator              = "below"
    threshold             = 0
    threshold_duration    = 300
    threshold_occurrences = "all"
  }
}

resource "newrelic_nrql_alert_condition" "worker_jobs_failed" {
  count       = var.enable_worker_conditions ? 1 : 0
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Worker: failed jobs"
  description = "3 or more failed or dead-lettered attempts of one handler in 15 minutes (event_job_settled log from the proposal)."
  enabled     = true

  nrql {
    query = "SELECT count(*) FROM Log WHERE service = 'yoyos-core' AND event = 'event_job_settled' AND result IN ('failed', 'deadletter') FACET handler"
  }

  aggregation_window           = 900
  aggregation_method           = "event_flow"
  aggregation_delay            = 120
  violation_time_limit_seconds = 86400

  critical {
    operator              = "above"
    threshold             = 2
    threshold_duration    = 900
    threshold_occurrences = "at_least_once"
  }
}
