import { log } from "@core/src/shared/infrastructure/logger";
import { randomUUID } from "node:crypto";
import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type {
  EventBusError, EventName, EventPayload, EventPublisher,
} from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { eventHandlersWith } from "@core/src/composition/event-handlers";
import { publishTeamNoticesThrough } from "@core/src/features/automatic-replies/composition";
import { createPgBossProvider } from "@core/src/shared/events/infrastructure/pg-boss-provider";

export function createPublishEvent<Events extends object>(
  publisher?: EventPublisher<Events>,
  generateId: () => string = randomUUID,
  now: () => Date = () => new Date(),
): <Name extends EventName<Events>>(
  name: Name,
  payload: EventPayload<Events, Name>,
) => Promise<Result<void, EventBusError>> {
  return (name, payload) => publisher
    ? publisher.publish(name, payload, { eventId: generateId(), occurredAt: now().toISOString() })
    : Promise.resolve(err({ code: "EVENT_BUS_UNAVAILABLE", message: "Event bus is not configured" }));
}

export function createEventBusRuntime(consume = false) {
  // The handlers publish through the provider they are registered in, read when they run.
  const publisher: EventPublisher<AppEvents> = { publish: (...args) => provider.publish(...args) };
  // The provider only subscribes these same objects, so the worker takes them from the runtime instead of building its own.
  const handlers = eventHandlersWith(publisher);
  const provider: ReturnType<typeof createPgBossProvider<AppEvents>> = createPgBossProvider<AppEvents>({
    connectionString: process.env.EVENT_BUS_DATABASE_URL ?? process.env.DATABASE_URL ?? "",
    subscriptions: handlers,
    consume,
  });
  const publishEvent = createPublishEvent<AppEvents>({ publish: async (name, payload, metadata) => {
    try {
      const result = await provider.publish(name, payload, metadata);
      if (!result.success) log.error({ event: "event_publication_failed", name, companyId: payload.companyId,
        ...metadata, errorCode: result.error.code }, "Event publication failed");
      return result;
    } catch (cause) {
      log.error({ event: "event_publication_failed", name, companyId: payload.companyId,
        ...metadata, err: cause }, "Event publication failed");
      return err({ code: "EVENT_BUS_UNAVAILABLE", message: "Event publication failed" });
    }
  } });
  return { provider, publishEvent, handlers };
}

/** What features publish by themselves goes through the process's runtime. */
function processRuntime(runtime: ReturnType<typeof createEventBusRuntime>) {
  publishTeamNoticesThrough(runtime.provider);
  return runtime;
}

// The server entry and React Router build share the same process runtime.
const globalEvents = globalThis as typeof globalThis & { __yoyosEvents?: ReturnType<typeof createEventBusRuntime> };
export function applicationEventBus() {
  return globalEvents.__yoyosEvents ??= processRuntime(createEventBusRuntime());
}

/** Worker only, called once at startup before handlers or scheduled jobs run: the started, consuming runtime becomes the process's application event bus. */
export function workerEventBus() {
  return globalEvents.__yoyosEvents = processRuntime(createEventBusRuntime(true));
}
