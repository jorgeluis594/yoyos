import { useCallback, useRef, useState } from "react";
import { useFetcher, useRevalidator } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { deliveryOptionsApiErrorSchema, deliveryOptionsSchema, deliverySettingsSchema, type CreateDeliveryOptionRequest, type DeliveryOptionsApiError,
  type DeliveryOptionsResponse, type DeliverySettingsResponse, type SaveDeliveryOptionRequest, type SaveDeliverySettingsRequest,
  type SaveDeliveryZoneRequest } from "@shared/contracts/delivery-settings";
import { jsonBody, requestJson, RequestError } from "@core/app/lib/request";

type Store = SaveDeliverySettingsRequest["store"];
export type Confirmed = Pick<DeliverySettingsResponse, "version" | "home" | "agency" | "store">;
export type SaveTarget = "store" | "home" | "agency";
export type PickupField = "name" | "address" | "instructions";
export type PickupDraft = Readonly<Record<PickupField, string>>;
export type SettingsChange = Readonly<{ method: "home" | "agency"; enabled: boolean }> | Readonly<{ method: "store"; store: Store }>;
export type SettingsActionResult = Readonly<{ saved: DeliverySettingsResponse }> | Readonly<{ error: "invalid" | "conflict" | "saveError" | "in_doubt" }>;
export type RowSaveState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "saving"; attempt: number }>
  | Readonly<{ kind: "saved" }>
  | Readonly<{ kind: "failed"; reason: "not_sent" | "in_doubt"; retry: SaveDeliverySettingsRequest; done?: () => void }>
  | Readonly<{ kind: "conflict" }>;

/** The confirmed settings with exactly one change applied: the server replaces the whole settings, guarded by the version. */
export function settingsRequest(confirmed: Confirmed, change: SettingsChange): SaveDeliverySettingsRequest {
  const request = { expectedVersion: confirmed.version, home: confirmed.home, agency: confirmed.agency, store: confirmed.store };
  return change.method === "store" ? { ...request, store: change.store } : { ...request, [change.method]: { enabled: change.enabled } };
}

export const pickupOf = (point: Confirmed["store"]["pickupPoint"]): PickupDraft =>
  ({ name: point?.name ?? "", address: point?.address ?? "", instructions: point?.instructions ?? "" });

/** The store setting the pickup fields save, or the required fields still empty. */
export function pickupStore(draft: PickupDraft, enabled: boolean): Readonly<{ store: Store } | { missing: readonly ("name" | "address")[] }> {
  const point = { name: draft.name.trim(), address: draft.address.trim(), instructions: draft.instructions.trim() || null };
  if (!point.name || !point.address) return { missing: (["name", "address"] as const).filter(field => !point[field]) };
  return { store: { enabled, pickupPoint: point } };
}

/** The highest version wins, the first one on a tie: an older revalidation never overwrites a newer save. */
export const newest = <State extends Readonly<{ version: number }>>(first: State, ...others: readonly (State | undefined)[]): State =>
  others.reduce<State>((latest, other) => other && other.version > latest.version ? other : latest, first);

/** A save of zones or options moves the shared version and method switches too. */
export function latestSettings(loaded: DeliverySettingsResponse, saved: DeliverySettingsResponse | undefined,
  options: Pick<DeliveryOptionsResponse, "version" | "home" | "agency"> | null | undefined): DeliverySettingsResponse {
  const full = newest(loaded, saved);
  return options && options.version > full.version ? { ...full, version: options.version, home: options.home, agency: options.agency } : full;
}

/** Where a save of one zone or option stands, shown inside its editor. */
export type SaveStatus =
  | Readonly<{ kind: "idle" | "saving" | "doubt" | "conflict" }>
  | Readonly<{ kind: "refused"; error: DeliveryOptionsApiError | undefined }>;
/** The request that saves one zone or one option. */
export type ZoneOptionWrite = Readonly<{ url: string; method: "POST" | "PUT"; body: SaveDeliveryZoneRequest | SaveDeliveryOptionRequest | CreateDeliveryOptionRequest }>;
export type ZoneOptionSave = ZoneOptionWrite & Readonly<{
  /** Runs once the change is known to be stored. */
  done: () => void;
  /** Whether the refreshed data shows that an unanswered save of something new was stored; its retry only answers a conflict. */
  stored?: (fresh: DeliveryOptionsResponse) => boolean;
}>;

/** The answer never arrived or cannot be trusted: the change may or may not be saved. */
const saveInDoubt = (error: unknown) => !(error instanceof RequestError) || error.status === 0 || error.status === 429 || error.status >= 500;

/**
 * The single save lane of zones and options: one save at a time, and nothing else is saved while one is unanswered. Every save answers
 * the new state, so nothing is read again; only a conflict reads, to show what changed elsewhere under the kept draft.
 */
export function useZoneOptionSaves(loaded: DeliveryOptionsResponse | null) {
  const [answered, setAnswered] = useState<Readonly<{ options?: DeliveryOptionsResponse; settings?: DeliverySettingsResponse }>>({});
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  const lane = useRef<"free" | "saving" | "doubt">("free");
  const pending = useRef<ZoneOptionSave | null>(null);

  // Mutations of this app never wait for a connection, so offline the editor offers its retry at once.
  const { mutateAsync: write } = useMutation({
    mutationFn: ({ url, method, body }: ZoneOptionWrite) => requestJson(url, deliveryOptionsSchema, jsonBody(method, body)),
  });
  // Only the catalog's country has zones and options: elsewhere there are none to read.
  const hasOptions = loaded !== null;
  const { mutateAsync: fetchStored } = useMutation({
    mutationFn: () => Promise.all([requestJson("/api/delivery-settings", deliverySettingsSchema),
      hasOptions ? requestJson("/api/delivery-settings/options", deliveryOptionsSchema) : null]),
  });

  const read = useCallback(async () => {
    try {
      const [settings, options] = await fetchStored();
      // A save may have answered while this was on its way: what is newer stays.
      setAnswered(current => ({ settings: newest(settings, current.settings), options: options ? newest(options, current.options) : current.options }));
      return options;
    } catch {
      // The screen keeps what it had; the next save answers a conflict again.
      return null;
    }
  }, [fetchStored]);

  const run = async (save: ZoneOptionSave, retrying: boolean) => {
    lane.current = "saving";
    pending.current = save;
    setStatus({ kind: "saving" });
    try {
      const options = await write(save);
      lane.current = "free";
      setAnswered(current => ({ ...current, options }));
      setStatus({ kind: "idle" });
      save.done();
    } catch (cause) {
      if (saveInDoubt(cause)) { lane.current = "doubt"; setStatus({ kind: "doubt" }); return; }
      const body = deliveryOptionsApiErrorSchema.safeParse((cause as RequestError).body);
      const error = body.success ? body.data : undefined;
      const gone = error?.code === "DELIVERY_SETTINGS_CONFLICT" || error?.code === "ZONE_NOT_FOUND" || error?.code === "OPTION_NOT_FOUND";
      if (!gone) { lane.current = "free"; setStatus({ kind: "refused", error }); return; }
      // The lane stays taken while reading, so the editor cannot be saved again over the old version.
      const fresh = await read();
      lane.current = "free";
      if (retrying && fresh && save.stored?.(fresh)) { setStatus({ kind: "idle" }); save.done(); }
      else setStatus({ kind: "conflict" });
    }
  };

  const save = (operation: ZoneOptionSave) => { if (lane.current === "free") void run(operation, false); };
  const retry = () => { if (lane.current === "doubt" && pending.current) void run(pending.current, true); };
  /** Forgets the last outcome. An unanswered save is given up and the screen reads what was really stored. */
  const dismiss = () => {
    if (lane.current === "saving") return;
    const unknown = lane.current === "doubt";
    lane.current = "free";
    setStatus({ kind: "idle" });
    if (unknown) void read();
  };

  return { options: loaded && newest(loaded, answered.options), settings: answered.settings, status,
    busy: status.kind === "saving" || status.kind === "doubt", save, retry, dismiss, read };
}

const idle: RowSaveState = { kind: "idle" };

/** The method switches and the pickup point, saved through the page's action. */
export function useInstantDeliverySettings({ loaded, answered, options, blocked, ready }: Readonly<{
  loaded: DeliverySettingsResponse; answered: DeliverySettingsResponse | undefined; options: DeliveryOptionsResponse | null;
  /** A save of a zone or option is running or unanswered. */
  blocked: boolean; ready: boolean;
}>) {
  const fetcher = useFetcher<SettingsActionResult>();
  const revalidator = useRevalidator();
  const saved = fetcher.data && "saved" in fetcher.data ? fetcher.data.saved : undefined;
  const settings = latestSettings(newest(loaded, answered), saved, options);
  const [rows, setRows] = useState<Readonly<Record<SaveTarget, RowSaveState>>>({ store: idle, home: idle, agency: idle });
  const [inflight, setInflight] = useState<Readonly<{ attempt: number; target: SaveTarget; request: SaveDeliverySettingsRequest; done?: () => void }> | null>(null);
  const [conflict, setConflict] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [handled, setHandled] = useState<unknown>(null);
  const inDoubt = Object.values(rows).some(row => row.kind === "failed" && row.reason === "in_doubt");
  const busy = inflight !== null || inDoubt;

  const send = (target: SaveTarget, request: SaveDeliverySettingsRequest, done?: () => void) => {
    if (navigator.onLine === false) { setRows(current => ({ ...current, [target]: { kind: "failed", reason: "not_sent", retry: request, done } })); return; }
    const number = attempt + 1;
    setAttempt(number);
    setRows(current => ({ ...current, [target]: { kind: "saving", attempt: number } }));
    setInflight({ attempt: number, target, request, done });
    void fetcher.submit(request, { method: "post", encType: "application/json" });
  };

  // A result only counts for the attempt on screen; anything else is a late response.
  if (fetcher.state === "idle" && fetcher.data && handled !== fetcher.data) {
    setHandled(fetcher.data);
    if (inflight && inflight.attempt === attempt) {
      const { target, request, done } = inflight;
      const result = fetcher.data;
      setInflight(null);
      if ("saved" in result) {
        setRows(current => ({ ...current, [target]: { kind: "saved" } }));
        done?.();
      } else if (result.error === "conflict") {
        setConflict(true);
        setRows(current => ({ ...current, [target]: { kind: "conflict" } }));
      } else setRows(current => ({ ...current, [target]: { kind: "failed", reason: result.error === "in_doubt" ? "in_doubt" : "not_sent", retry: request, done } }));
    }
  }

  /** Saves one change over the confirmed settings; nothing is sent while another save is running or unanswered. */
  const change = (change: SettingsChange, done?: () => void) => {
    if (busy || blocked || conflict || !ready) return;
    send(change.method, settingsRequest(settings, change), done);
  };
  const retry = (target: SaveTarget) => {
    const row = rows[target];
    if (row.kind === "failed" && inflight === null && !blocked) send(target, row.retry, row.done);
  };
  /** Gives up a failed save of the pickup fields, the only one with `done`, and says whether it was unanswered. */
  const abandonPickup = () => {
    const row = rows.store;
    if (row.kind !== "failed" || !row.done) return false;
    setRows(current => ({ ...current, store: idle }));
    return row.reason === "in_doubt";
  };
  const reload = async () => {
    await revalidator.revalidate();
    setConflict(false);
    setRows({ store: idle, home: idle, agency: idle });
  };

  const showing = (target: SaveTarget, enabled: boolean) => inflight?.target === target ? inflight.request[target].enabled : enabled;
  return {
    settings, rows, conflict, busy, change, retry, abandonPickup, reload,
    checked: { store: showing("store", settings.store.enabled), home: showing("home", settings.home.enabled), agency: showing("agency", settings.agency.enabled) },
  };
}
