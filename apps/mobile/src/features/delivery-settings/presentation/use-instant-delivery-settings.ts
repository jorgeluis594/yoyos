import { useCallback, useEffect, useRef, useState } from "react";
import type { DeliveryOptionsResponse, DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { deliverySettings } from "@mobile/features/delivery-settings/composition";
import { saveIsInDoubt, settingsRequest, type DeliverySettingsError, type SettingsChange } from "@mobile/features/delivery-settings/application/delivery-settings";
import type { Locations } from "@shared/locations";

/** Where the state of a save shows: under a method switch, or inside the open editor. */
export type SaveTarget = "store" | "home" | "agency" | "editor";
type Saved = DeliverySettingsResponse | DeliveryOptionsResponse;
type Operation = Readonly<{ target: SaveTarget; send: () => Promise<Result<Saved, DeliverySettingsError>>; done?: () => void; pending?: boolean;
  /** Whether the refreshed data shows that an unanswered save of something new was stored; its retry only answers a conflict. */
  stored?: (fresh: DeliveryOptionsResponse) => boolean }>;
export type SaveStatus =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "saving"; operation: Operation }>
  | Readonly<{ kind: "saved" | "conflict"; target: SaveTarget }>
  | Readonly<{ kind: "doubt"; target: SaveTarget; operation: Operation }>
  | Readonly<{ kind: "refused"; target: SaveTarget; error: DeliverySettingsError }>;

/**
 * The settings screen's data and its single save lane: one save at a time, and nothing else is saved while one is unanswered. Every save answers the
 * new state, so nothing is read again; only a conflict reloads, to show what changed elsewhere under the kept draft.
 */
export function useDeliverySettings(companyId: string, locations: Locations | null) {
  const [settings, setSettings] = useState<DeliverySettingsResponse | null>(null);
  const [options, setOptions] = useState<DeliveryOptionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  const reading = useRef(false);
  const lane = useRef<"free" | "saving" | "doubt">("free");

  const load = useCallback(async () => {
    if (!companyId || reading.current) return;
    reading.current = true;
    setLoading(true);
    const [next, zones] = await Promise.all([deliverySettings.get(), locations ? deliverySettings.getOptions(locations) : Promise.resolve(ok(null))]);
    const read = next.success && zones.success;
    if (read) { setSettings(next.data); setOptions(zones.data); setLoadFailed(false); }
    else setLoadFailed(true);
    reading.current = false;
    setLoading(false);
    return read ? zones.data : null;
  }, [companyId, locations]);
  const initialized = useRef(false);
  useEffect(() => {
    if (companyId && !initialized.current) { initialized.current = true; void load(); }
  }, [companyId, load]);

  /** Takes what the answer brings: a save of the methods carries the pickup point, and one of zones or options carries them. */
  const apply = (saved: Saved) => {
    const shared = { version: saved.version, home: saved.home, agency: saved.agency };
    if ("zones" in saved) { setOptions(saved); setSettings(current => current && { ...current, ...shared }); }
    else { setSettings(saved); setOptions(current => current && { ...current, ...shared }); }
    setLoadFailed(false);
  };

  const run = async (operation: Operation, retrying = false) => {
    lane.current = "saving";
    setStatus({ kind: "saving", operation });
    const result = await operation.send();
    const { target } = operation;
    if (result.success) {
      lane.current = "free";
      apply(result.data);
      setStatus({ kind: "saved", target });
      operation.done?.();
    } else if (saveIsInDoubt(result.error)) {
      lane.current = "doubt";
      setStatus({ kind: "doubt", target, operation });
    } else {
      lane.current = "free";
      const gone = ["DELIVERY_SETTINGS_CONFLICT", "ZONE_NOT_FOUND", "OPTION_NOT_FOUND"].includes(result.error.code);
      const recoverable = retrying && result.error.code === "DELIVERY_SETTINGS_CONFLICT" && !!operation.stored;
      // While that is checked the save stays in progress, so the editor cannot be saved again.
      if (!recoverable) setStatus(gone ? { kind: "conflict", target } : { kind: "refused", target, error: result.error });
      const fresh = gone ? await load() : null;
      if (!recoverable) return;
      if (!fresh || !operation.stored?.(fresh)) { setStatus({ kind: "conflict", target }); return; }
      setStatus({ kind: "saved", target });
      operation.done?.();
    }
  };

  const save = (operation: Operation) => { if (lane.current === "free" && !reading.current) void run(operation); };
  const retry = () => { if (status.kind === "doubt" && lane.current === "doubt") void run(status.operation, true); };
  /** Forgets the last outcome. An unanswered save is given up and the screen reads what was really stored. */
  const dismiss = () => {
    if (lane.current === "saving") return;
    const unknown = lane.current === "doubt";
    lane.current = "free";
    setStatus({ kind: "idle" });
    if (unknown) void load();
  };
  const reload = () => { if (lane.current === "doubt") dismiss(); else void load(); };
  const change = (change: SettingsChange) => {
    if (!settings) return;
    const request = settingsRequest(settings, change);
    save({ target: change.method, send: () => deliverySettings.save(request), pending: change.method === "store" ? change.store.enabled : change.enabled });
  };

  const busy = loading || status.kind === "saving" || status.kind === "doubt";
  return { settings, options, loading, loadFailed, status, busy, save, retry, dismiss, reload, change };
}

export type DeliverySettingsState = ReturnType<typeof useDeliverySettings>;
