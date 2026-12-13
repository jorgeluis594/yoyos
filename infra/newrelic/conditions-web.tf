# Web service APM (the Node agent already runs in production).

resource "newrelic_nrql_alert_condition" "web_errors" {
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Web: transaction errors"
  description = "Errors the agent records on the web service. At low traffic a count is steadier than a percentage."
  enabled     = true

  nrql {
    # An assistant client that calls /mcp without a token (401) or with GET (405) is answered on purpose: not an error to alert on.
    query = "SELECT count(*) FROM TransactionError WHERE appName = '${var.web_app_name}' AND NOT (transactionName LIKE 'WebTransaction/Expressjs/%//mcp' AND http.statusCode IN ('401', '405'))"
  }

  aggregation_window           = 300
  aggregation_method           = "event_flow"
  aggregation_delay            = 120
  violation_time_limit_seconds = 86400

  critical {
    operator              = "above"
    threshold             = 4 # 5 or more errors in 5 minutes
    threshold_duration    = 300
    threshold_occurrences = "at_least_once"
  }

  warning {
    operator              = "above"
    threshold             = 0
    threshold_duration    = 300
    threshold_occurrences = "at_least_once"
  }
}

resource "newrelic_nrql_alert_condition" "web_latency_p95" {
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Web: p95 latency"
  description = "p95 of web transactions. Prisma transactions time out at 5 s, so a sustained 3 s is already a bad sign."
  enabled     = true

  nrql {
    query = "SELECT percentile(duration, 95) FROM Transaction WHERE appName = '${var.web_app_name}' AND transactionType = 'Web'"
  }

  aggregation_window           = 300
  aggregation_method           = "event_flow"
  aggregation_delay            = 120
  violation_time_limit_seconds = 86400

  critical {
    operator              = "above"
    threshold             = 3
    threshold_duration    = 600
    threshold_occurrences = "all"
  }

  warning {
    operator              = "above"
    threshold             = 1.5
    threshold_duration    = 900
    threshold_occurrences = "all"
  }
}

resource "newrelic_nrql_alert_condition" "web_no_traffic" {
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Web: agent stopped reporting"
  description = "No web transactions for 30 minutes (container down or agent off). The synthetic monitor covers fast outages."
  enabled     = true

  nrql {
    query = "SELECT count(*) FROM Transaction WHERE appName = '${var.web_app_name}'"
  }

  aggregation_window             = 300
  aggregation_method             = "event_timer"
  aggregation_timer              = 60
  expiration_duration            = 1800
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

resource "newrelic_nrql_alert_condition" "checkout_technical_failure" {
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Checkout: technical failure on confirmation"
  description = "Any checkout confirmation that ends in technical_failure (http_request_completed log). This is where the buyer pays."
  enabled     = true

  nrql {
    query = "SELECT count(*) FROM Log WHERE service = 'yoyos-core' AND event = 'http_request_completed' AND operation = 'confirm_checkout' AND outcome = 'technical_failure'"
  }

  aggregation_window           = 60
  aggregation_method           = "event_flow"
  aggregation_delay            = 120
  violation_time_limit_seconds = 86400

  critical {
    operator              = "above"
    threshold             = 0
    threshold_duration    = 60
    threshold_occurrences = "at_least_once"
  }
}
