variable "account_id" {
  description = "New Relic account ID (the number in one.newrelic.com URLs)."
  type        = number
}

variable "region" {
  description = "New Relic account region: US or EU."
  type        = string
  default     = "US"
}

variable "alert_email" {
  description = "Email address that receives alerts. No default on purpose."
  type        = string
}

variable "web_app_name" {
  description = "NEW_RELIC_APP_NAME of the web service (package.json default: yoyos-core)."
  type        = string
  default     = "yoyos-core"
}

variable "worker_app_name" {
  description = "NEW_RELIC_APP_NAME of the worker once it preloads the agent (see docs/drafts/newrelic-worker-instrumentation.md)."
  type        = string
  default     = "yoyos-worker"
}

variable "enable_worker_conditions" {
  description = "Create the worker conditions. Keep false until the worker preloads the agent, or the loss-of-signal condition opens at once."
  type        = bool
  default     = false
}

variable "health_url" {
  description = "Public URL checked by the synthetic monitor."
  type        = string
  default     = "https://app.yoyos.lat/health"
}

variable "synthetic_locations" {
  description = "Public synthetic locations (no AWS_ prefix). São Paulo and N. Virginia are the closest to Peru."
  type        = list(string)
  default     = ["SA_EAST_1", "US_EAST_1"]
}

variable "enable_ssh_login_alert" {
  description = "Alert on every accepted SSH login to the host ('Accepted publickey'). It also fires for your own logins."
  type        = bool
  default     = false
}

variable "ssh_drop_rule_enabled" {
  description = "Create the rule that drops rejected SSH attempts before ingestion."
  type        = bool
  default     = true
}

variable "extra_drop_rules" {
  description = "Additional drop rules: name => NRQL (DELETE FROM ...). Check each with a SELECT before applying it."
  type        = map(string)
  default     = {}
}
