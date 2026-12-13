# Draft: New Relic for the event worker

Status: proposal, not implemented. The alerts in `infra/newrelic/conditions-worker.tf` stay disabled
(`enable_worker_conditions = false`) until this lands.

## Today

- `pnpm worker` runs `tsx src/worker.ts` without preloading the agent, so the worker sends no APM data and no logs.
  Worker-only errors (`wallet_payment_match_failed`, `orders_chat_message_failed`, `orders_chat_queue_blocked`,
  `electronic_receipt_checks_run_failed`, ...) never reach New Relic.
- Each job result (`settle` in `pg-boss-provider.ts`) is written with `console.info(JSON.stringify(...))` because
  `createEventBusRuntime` passes no `logger`. The agent forwards Pino logs only, so these lines would not be forwarded
  even with the agent loaded, and their `event` field holds the domain event name, against `docs/logging.md`.
- pg-boss has no automatic instrumentation, so jobs do not appear as transactions.

## Proposed changes

### 1. Preload the agent in the worker (`apps/core/package.json`)

A dedicated variable keeps the worker from reporting as `yoyos-core` if Coolify shares `NEW_RELIC_APP_NAME` across services.

```diff
-    "worker": "tsx src/worker.ts",
+    "worker": "NEW_RELIC_ENABLED=${NEW_RELIC_ENABLED:-false} NEW_RELIC_LOG=${NEW_RELIC_LOG:-/dev/null} NEW_RELIC_NO_CONFIG_FILE=false NEW_RELIC_APP_NAME=${NEW_RELIC_WORKER_APP_NAME:-yoyos-worker} node --import tsx --require newrelic src/worker.ts",
```

### 2. Worker environment (`compose.prod.yaml`, `worker` service)

Mirror however `NEW_RELIC_*` reaches the web service today (the web service in the compose file does not list them):

```yaml
      NEW_RELIC_ENABLED: ${NEW_RELIC_ENABLED:-false}
      NEW_RELIC_LICENSE_KEY: ${NEW_RELIC_LICENSE_KEY:-}
      NEW_RELIC_WORKER_APP_NAME: ${NEW_RELIC_WORKER_APP_NAME:-yoyos-worker}
```

### 3. Job results through Pino (`src/composition/event-bus.ts`)

Completed jobs log at `debug` (not ingested at `LOG_LEVEL=info`), failed attempts at `warn`, dead-lettered jobs at `error`.
The domain event name moves to `eventName`.

```ts
logger: ({ event: eventName, ...entry }) => {
  const fields = { event: "event_job_settled", eventName, ...entry };
  if (entry.result === "completed") log.debug(fields, "Event job settled");
  else if (entry.result === "deadletter") log.error(fields, "Event job settled");
  else log.warn(fields, "Event job settled");
},
```

### 4. Background transactions for jobs and cron jobs

An `instrument` option keeps the infrastructure adapter free of a `newrelic` import:

```ts
// pg-boss-provider.ts
type Options<Events extends object> = {
  // ...
  instrument?: <T>(name: string, run: () => Promise<T>) => Promise<T>;
};
const instrument = options.instrument ?? ((_name, run) => run());

// execute / executeDeadLetter
return instrument(subscription.id, () => settle(subscription, subscription.id, job, subscription.handler));

// scheduler.schedule, inside boss.work
const result = await instrument(name, () => handler({ signal: job.signal, attempt: job.retryCount + 1 }));
```

```ts
// composition/event-bus.ts
import newrelic from "newrelic";
const backgroundTransaction = <T>(name: string, run: () => Promise<T>) =>
  newrelic.startBackgroundTransaction(name, "pg-boss", run) as Promise<T>;
```

With the agent disabled the `newrelic` API is a no-op, so development and tests are unchanged.
`recover-due-stock-deductions` runs every minute, which gives the "Worker: no signal" condition a steady heartbeat.

## After deploying

1. Confirm the `yoyos-worker` application appears and logs arrive with `entity.name = 'yoyos-worker'`.
2. Set `enable_worker_conditions = true` and apply again.
3. Mind the duplicate-forwarding note in `docs/logging.md` if container stdout is also forwarded.
