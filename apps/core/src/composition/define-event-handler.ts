import type {
  EventHandler, EventName, EventPayload, EventSubscription, HandlerPolicy, RetryPolicy,
} from "@core/src/shared/events/application/contracts";

const defaultPolicy: RetryPolicy = {
  retries: 4, retryDelaySeconds: 5, exponentialBackoff: true, concurrency: 1,
};

export function defineEventHandler<Events extends object, Name extends EventName<Events>>(
  name: Name,
  handler: EventHandler<Events, Name>,
  options: {
    id: string;
    parsePayload: (input: unknown) => ReturnType<EventSubscription<Events, Name>["parsePayload"]>;
    policy?: Partial<HandlerPolicy<EventPayload<Events, Name>>>;
  },
): EventSubscription<Events, Name> {
  return { id: options.id, name, handler, parsePayload: options.parsePayload,
    policy: { ...defaultPolicy, ...options.policy } };
}
