resource "newrelic_alert_policy" "yoyos" {
  name                = "Yoyos production"
  incident_preference = "PER_CONDITION_AND_TARGET"
}

resource "newrelic_notification_destination" "email" {
  name = "Yoyos alerts (email)"
  type = "EMAIL"

  property {
    key   = "email"
    value = var.alert_email
  }
}

resource "newrelic_notification_channel" "email" {
  name           = "Yoyos alerts (email)"
  type           = "EMAIL"
  destination_id = newrelic_notification_destination.email.id
  product        = "IINT"

  property {
    key   = "subject"
    value = "[Yoyos] {{ issueTitle }}"
  }
}

resource "newrelic_workflow" "yoyos" {
  name                  = "Yoyos production to email"
  muting_rules_handling = "NOTIFY_ALL_ISSUES"

  issues_filter {
    name = "Yoyos production policy"
    type = "FILTER"

    predicate {
      attribute = "labels.policyIds"
      operator  = "EXACTLY_MATCHES"
      values    = [newrelic_alert_policy.yoyos.id]
    }
  }

  destination {
    channel_id            = newrelic_notification_channel.email.id
    notification_triggers = ["ACTIVATED", "CLOSED"]
  }
}
