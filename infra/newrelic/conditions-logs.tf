# Pino logs forwarded by the agent. Pino sets service = 'yoyos-core' on every log (web and worker).

locals {
  # Error events worth an alert on a single occurrence.
  # Those marked (worker) only arrive once the worker preloads the agent.
  critical_log_events = [
    "unable_to_save_payment",
    "unable_to_save_checkout_confirmation",
    "event_publication_failed",
    "unable_to_store_mobile_message",
    "unable_to_allocate_order_number",
    "stock_deduction_failed",
    "wallet_payment_match_failed", # (worker)
    "orders_chat_message_failed",  # (worker)
    "orders_chat_queue_blocked",   # (worker) every 5 min while a chat is blocked
  ]
  critical_log_events_nrql = join(", ", [for e in local.critical_log_events : "'${e}'"])
}

resource "newrelic_nrql_alert_condition" "log_errors_by_event" {
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Logs: repeated errors by event"
  description = "3 or more error/fatal logs of the same event in 5 minutes. One incident per event."
  enabled     = true

  nrql {
    query = "SELECT count(*) FROM Log WHERE service = 'yoyos-core' AND level IN ('error', 'fatal') FACET event"
  }

  aggregation_window           = 300
  aggregation_method           = "event_flow"
  aggregation_delay            = 120
  violation_time_limit_seconds = 86400

  critical {
    operator              = "above"
    threshold             = 2
    threshold_duration    = 300
    threshold_occurrences = "at_least_once"
  }
}

resource "newrelic_nrql_alert_condition" "log_fatal" {
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Logs: fatal"
  description = "Any fatal log: the process is about to exit."
  enabled     = true

  nrql {
    query = "SELECT count(*) FROM Log WHERE service = 'yoyos-core' AND level = 'fatal' FACET event"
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

resource "newrelic_nrql_alert_condition" "log_critical_events" {
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Logs: critical event"
  description = "Payments, checkout, event publication, WhatsApp messages, order numbering, stock and the chat queue."
  enabled     = true

  nrql {
    query = "SELECT count(*) FROM Log WHERE service = 'yoyos-core' AND event IN (${local.critical_log_events_nrql}) FACET event"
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

resource "newrelic_nrql_alert_condition" "ssh_login_accepted" {
  count       = var.enable_ssh_login_alert ? 1 : 0
  policy_id   = newrelic_alert_policy.yoyos.id
  name        = "Host: accepted SSH login"
  description = "Someone logged in to the host over SSH. If it was not you, check at once."
  enabled     = true

  nrql {
    query = "SELECT count(*) FROM Log WHERE logtype = 'linux_auth' AND message LIKE '%Accepted publickey%' FACET hostname"
  }

  aggregation_window           = 60
  aggregation_method           = "event_flow"
  aggregation_delay            = 120
  violation_time_limit_seconds = 3600

  critical {
    operator              = "above"
    threshold             = 0
    threshold_duration    = 60
    threshold_occurrences = "at_least_once"
  }
}
