import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  catalogSettingsErrorSchema, catalogSettingsSchema, subdomainAvailabilitySchema, subdomainErrorReason,
  type CatalogSettingsResponse, type SubdomainAvailabilityResponse,
} from "@shared/contracts/catalog";
import { isReservedCatalogSubdomain, parseCatalogSubdomain, type SubdomainFormatReason } from "@shared/catalog-subdomain";
import { refusalOf } from "@core/app/lib/access-refusal";
import { jsonBody, RequestError, requestJson } from "@core/app/lib/request";

/** The pause after the last keystroke before a value is judged (initial value, adjustable). */
export const checkPauseMs = 400;

type VerdictKind =
  | Readonly<{ kind: "available" }>
  | Readonly<{ kind: "in_use"; raced: boolean }>
  | Readonly<{ kind: "reserved" }>
  | Readonly<{ kind: "invalid"; reason: SubdomainFormatReason }>
  | Readonly<{ kind: "current" }>
  | Readonly<{ kind: "check_failed" }>;
type Verdict = VerdictKind & Readonly<{ value: string }>;

/** What the status line says about the typed value; `help` covers empty, too short and "still waiting for the pause". */
export type LinkStatus =
  | Readonly<{ kind: "help" }>
  | Readonly<{ kind: "checking" }>
  | Readonly<{ kind: "saved" }>
  | VerdictKind;

/** What the last save did when it did not end in a verdict about the value. */
export type LinkPhase = "idle" | "saving" | "save_failed" | "rejected" | "in_doubt" | "reread_failed";

export type StatusInput = Readonly<{ value: string; paused: string; savedSubdomain: string | null; justSaved: boolean; verdict: Verdict | null }>;

/** Instant rules decide invalid, reserved and current with no request; only a free-looking, different name needs the route. */
export function deriveStatus({ value, paused, savedSubdomain, justSaved, verdict }: StatusInput): LinkStatus {
  // Every edit drops the previous verdict until the pause ends.
  if (value !== paused) return { kind: "help" };
  const parsed = parseCatalogSubdomain(value);
  if (!parsed.success) return parsed.error.reason === "too_short" ? { kind: "help" } : { kind: "invalid", reason: parsed.error.reason };
  if (value === savedSubdomain) return justSaved ? { kind: "saved" } : { kind: "current" };
  if (isReservedCatalogSubdomain(parsed.data)) return { kind: "reserved" };
  return verdict?.value === value ? verdict : { kind: "checking" };
}

export type CatalogLink = Readonly<{
  settings: CatalogSettingsResponse;
  value: string;
  status: LinkStatus;
  phase: LinkPhase;
  /** «Tu link no se guardó.» stays until the next edit. */
  notSaved: boolean;
  /** Saving or in doubt: the field, Guardar link and the switch are disabled. */
  busy: boolean;
  canSave: boolean;
  /** The seller edited the field away from the saved link, or else from the suggestion, or else from empty. */
  unsaved: boolean;
  asking: boolean;
  focusTarget: "field" | "button" | null;
  edit: (raw: string) => void;
  save: () => void;
  confirmChange: () => void;
  cancelChange: () => void;
  retryCheck: () => void;
  retrySave: () => void;
  clearFocus: () => void;
}>;

export function useCatalogLink(initial: CatalogSettingsResponse): CatalogLink {
  const queryClient = useQueryClient();
  const [settings, setSettings] = useState(initial);
  // The suggestion only seeds the field once: later reads never put it back.
  const [seed] = useState(initial.subdomain ?? initial.suggestion ?? "");
  const [value, setValue] = useState(seed);
  const [paused, setPaused] = useState(seed);
  // A verdict no check gave: the suggestion that came with the page, or what a save was refused for.
  const [known, setKnown] = useState<Verdict | null>(initial.subdomain === null && initial.suggestion ? { value: initial.suggestion, kind: "available" } : null);
  const [justSaved, setJustSaved] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const [phase, setPhase] = useState<LinkPhase>("idle");
  const [asking, setAsking] = useState(false);
  const [focusTarget, setFocusTarget] = useState<"field" | "button" | null>(null);
  const saveLink = useMutation({ mutationFn: (subdomain: string) => requestJson("/api/catalog/subdomain", catalogSettingsSchema, jsonBody("PUT", { subdomain })) });

  const rules = { value, paused, savedSubdomain: settings.subdomain, justSaved };
  // Latest value only: a new key cancels the check of an older one, which still counts against the per-user limit if it was sent.
  const check = useQuery({
    queryKey: ["catalog-link", "availability", paused],
    enabled: deriveStatus({ ...rules, verdict: known }).kind === "checking",
    staleTime: Infinity,
    queryFn: ({ signal }) => requestJson(`/api/catalog/subdomain-availability?${new URLSearchParams({ value: paused })}`, subdomainAvailabilitySchema, { signal }),
  });
  const status = deriveStatus({ ...rules, verdict: known?.value === value ? known : check.isFetching ? null : answerVerdict(paused, check.data, check.isError) });
  const busy = phase === "saving" || phase === "in_doubt" || phase === "reread_failed";
  const canSave = !busy && (status.kind === "available" || status.kind === "check_failed");

  useEffect(() => {
    if (value === paused) return;
    const timer = setTimeout(() => { setPaused(value); setKnown((current) => current?.value === value ? current : null); }, checkPauseMs);
    return () => clearTimeout(timer);
  }, [value, paused]);

  function edit(raw: string) {
    setValue(raw.toLowerCase());
    setJustSaved(false);
    setNotSaved(false);
    if (phase !== "idle") setPhase("idle");
  }

  function submit(target: string) {
    const raced = status.kind === "available";
    setPhase("saving");
    setAsking(false);
    saveLink.mutate(target, {
      onSuccess: (saved) => {
        setSettings(saved);
        setKnown(null);
        setJustSaved(true);
        setPhase("idle");
        setFocusTarget("field");
      },
      onError: (error) => void failed(target, raced, error),
    });
  }

  async function failed(target: string, raced: boolean, error: Error) {
    if (error instanceof RequestError && error.status === 0) {
      setPhase("save_failed");
      setFocusTarget("button");
      return;
    }
    const typed = error instanceof RequestError && error.status < 500 ? catalogSettingsErrorSchema.safeParse(error.body).data : undefined;
    // A refusal of access comes before anything is stored: it is never in doubt.
    if (typed || refusalOf(error)) {
      const reason = typed && subdomainErrorReason(typed);
      const refused: Verdict | null = typed?.code === "SUBDOMAIN_TAKEN" ? { value: target, kind: "in_use", raced }
        : typed?.code === "SUBDOMAIN_RESERVED" ? { value: target, kind: "reserved" }
        : reason ? { value: target, kind: "invalid", reason } : null;
      setKnown(refused);
      setPhase(refused ? "idle" : "rejected");
      setFocusTarget("button");
      return;
    }
    await reread(target);
  }

  /** The save may have committed: reading is the safe way to find out, because saving the same value again is idempotent. */
  async function reread(target: string) {
    setPhase("in_doubt");
    let read: CatalogSettingsResponse;
    try {
      read = await queryClient.fetchQuery({ queryKey: ["catalog-link", "settings"], queryFn: ({ signal }) => requestJson("/api/catalog/settings", catalogSettingsSchema, { signal }) });
    } catch { setPhase("reread_failed"); return; }
    setSettings(read);
    setPhase("idle");
    if (read.subdomain === target) {
      setKnown(null);
      setJustSaved(true);
      setFocusTarget("field");
      return;
    }
    // Not saved: the typed value stays and is judged again, and the message stays until the next edit.
    setNotSaved(true);
    setKnown(null);
    setPaused(target);
    void queryClient.invalidateQueries({ queryKey: ["catalog-link", "availability", target] });
    setFocusTarget("button");
  }

  function save() {
    if (!canSave) return;
    if (settings.subdomain !== null && value !== settings.subdomain) setAsking(true);
    else submit(value);
  }

  return {
    settings, value, status, phase, notSaved, busy, canSave, asking, focusTarget,
    unsaved: value !== (settings.subdomain ?? seed),
    edit, save,
    confirmChange: () => submit(value),
    cancelChange: () => setAsking(false),
    retryCheck: () => void check.refetch(),
    retrySave: () => submit(value),
    clearFocus: () => setFocusTarget(null),
  };
}

/** A check that was not sent, got no answer or was refused (429 included) is «No pudimos revisar»: the save checks again. */
function answerVerdict(value: string, verdict: SubdomainAvailabilityResponse | undefined, failed: boolean): Verdict | null {
  if (!verdict) return failed ? { value, kind: "check_failed" } : null;
  return verdict.status === "invalid" ? { value, kind: "invalid", reason: verdict.reason }
    : verdict.status === "in_use" ? { value, kind: "in_use", raced: false }
    : { value, kind: verdict.status };
}
