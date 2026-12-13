output "alert_policy_id" {
  value = newrelic_alert_policy.yoyos.id
}

output "health_monitor_id" {
  value = newrelic_synthetics_monitor.health.id
}
