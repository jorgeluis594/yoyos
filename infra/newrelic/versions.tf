terraform {
  required_version = ">= 1.5"
  required_providers {
    newrelic = {
      source = "newrelic/newrelic"
      # 3.73+ provides newrelic_pipeline_cloud_rule, the replacement for NRQL drop rules (end of life: August 2026).
      version = ">= 3.73, < 4.0"
    }
  }
}

# The User API key (NRAK-...) comes from the NEW_RELIC_API_KEY environment variable; never store it in a file.
provider "newrelic" {
  account_id = var.account_id
  region     = var.region
}
