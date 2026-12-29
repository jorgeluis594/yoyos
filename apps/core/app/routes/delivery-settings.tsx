import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Store, Truck, Package } from "lucide-react";
import { useClientReady } from "@core/app/use-client-ready";
import { useTranslation } from "react-i18next";
import { isRouteErrorResponse, useBlocker, useLoaderData, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs, useRouteError } from "react-router";
import { saveDeliverySettingsSchema, type DeliveryOptionsResponse, type DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { dispatchSenderResponseSchema, type DispatchSenderResponse } from "@shared/contracts/dispatch-sender";
import { privateUserContext } from "@core/app/private-user-context";
import { dispatchSender } from "@core/src/features/dispatch-sender/composition";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { deliveryOptions } from "@core/src/features/delivery-settings/delivery-options-composition";
import { toDeliverySettingsResponse } from "@core/src/features/delivery-settings/presentation/settings-response";
import { toDeliveryOptionsResponse } from "@core/src/features/delivery-settings/presentation/options-response";
import { log } from "@core/src/shared/infrastructure/logger";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@core/app/components/ui/field";
import { Card, CardContent } from "@core/app/components/ui/card";
import { Switch } from "@core/app/components/ui/switch";
import { TextLink } from "@core/app/components/ui/text-link";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { SuccessToast } from "@core/app/components/ui/toast";
import { DispatchSenderCard } from "@core/app/components/dispatch-sender-card";
import { DeliveryZonesSection, coverageWarnings, useZonesCoverage, type ZonesEditing } from "@core/app/components/delivery-zones-section";
import { DeliveryZoneEditor } from "@core/app/components/delivery-zone-editor";
import { DeliveryOptionEditor } from "@core/app/components/delivery-option-editor";
import { pickupOf, pickupStore, useInstantDeliverySettings, useZoneOptionSaves, type PickupDraft, type PickupField,
  type RowSaveState, type ZoneOptionSave, type ZoneOptionWrite } from "@core/app/components/use-instant-delivery-settings";
import { ErrorState } from "@core/app/components/ui/error-state";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { locationsFor } from "@shared/countries/locations";
import { CountryPlaces, usePlaces } from "@core/app/components/places";

export async function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "settings.manage");
  const access = context.get(privateUserContext);
  const actor = { companyId: access.company.id, userId: access.user.id };
  const result = await deliverySettings.get(actor);
  if (!result.success) throw new Response("Unable to load delivery settings", { status: result.error.code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500 });
  const sender = await dispatchSender.get(access.company.id);
  if (!sender.success) throw new Response("Unable to load dispatch sender", { status: sender.error.code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500 });
  const settings = { ...toDeliverySettingsResponse(result.data), sender: dispatchSenderResponseSchema.parse(sender.data), companyName: access.company.name,
    country: access.company.country };
  if (!locationsFor(access.company.country)) return { ...settings, options: null };
  const options = await deliveryOptions.read(actor);
  if (!options.success) throw new Response("Unable to load delivery zones", { status: 503 });
  return { ...settings, options: toDeliveryOptionsResponse(options.data) };
}

export async function action({ context, request }: ActionFunctionArgs) {
  requireActionPermission(context, request, "settings.manage");
  let raw: unknown;
  try { raw = await request.json(); }
  catch { return { error: "invalid" as const }; }
  const parsed = saveDeliverySettingsSchema.safeParse(raw);
  if (!parsed.success) return { error: "invalid" as const };
  const access = context.get(privateUserContext);
  try {
    const result = await deliverySettings.save(parsed.data, { companyId: access.company.id, userId: access.user.id });
    if (result.success) return { saved: toDeliverySettingsResponse(result.data) };
    return { error: result.error.code === "DELIVERY_SETTINGS_CONFLICT" ? "conflict" as const
      : result.error.code === "INVALID_DELIVERY_SETTINGS" ? "invalid" as const : "saveError" as const };
  } catch (cause) {
    log.error({ event: "delivery_settings_request_failed", operation: "save_delivery_settings", entryPoint: "web_action", userId: access.user.id,
      errorCode: "INTERNAL_ERROR", err: cause }, "Unable to handle delivery settings request");
    return { error: "saveError" as const };
  }
}

// A lost response is in doubt, not failed: the save may have been applied. Redirects and client errors keep their usual handling.
export async function clientAction({ serverAction }: ClientActionFunctionArgs) {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if ((cause instanceof Response && cause.status < 500) || isRouteErrorResponse(cause)) throw cause;
    return { error: "in_doubt" as const };
  }
}

// A failed save leaves the screen as it is: the conflict notice decides when to reload.
export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult: unknown; defaultShouldRevalidate: boolean }) {
  return actionResult && typeof actionResult === "object" && "error" in actionResult ? false : defaultShouldRevalidate;
}

const pickupMaxLength = { name: 120, address: 500, instructions: 1000 } as const;
type LoadedSettings = DeliverySettingsResponse & { sender: DispatchSenderResponse; companyName: string; country: string; options: DeliveryOptionsResponse | null };

/** The one editor open at a time. `key` tells a late answer whether its editor is still the open one. */
type Editor = Readonly<{ key: number }> & (Readonly<{ kind: "pickup"; activating: boolean }> | ZonesEditing);
type NextEditor = Readonly<{ kind: "pickup"; activating: boolean }> | ZonesEditing;

/** Which editor is open, and the question asked before its unsaved changes are lost, also when leaving the page. */
function useEditor(dismiss: () => void, locked: boolean) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dirtyKey, setDirtyKey] = useState<number | null>(null);
  const [asking, setAsking] = useState<Readonly<{ next: NextEditor | null }> | null>(null);
  const [opened, setOpened] = useState(0);
  const dirty = editor !== null && dirtyKey === editor.key;
  const show = (next: NextEditor | null) => {
    setOpened(opened + 1);
    setEditor(next && { ...next, key: opened + 1 });
    setDirtyKey(null);
    setAsking(null);
    dismiss();
  };
  /** Opens another editor, or closes the open one with `null`. */
  const open = (next: NextEditor | null) => {
    if (locked) return;
    if (dirty) setAsking({ next });
    else show(next);
  };
  /** Makes the pickup fields turn pickup on when saved, keeping what is already typed in them. */
  const activatePickup = () => {
    if (editor?.kind !== "pickup") { open({ kind: "pickup", activating: true }); return; }
    setEditor({ ...editor, activating: true });
    dismiss();
  };
  const key = editor?.key;
  const onDirtyChange = useCallback((value: boolean) => setDirtyKey(value && key !== undefined ? key : null), [key]);
  /** Closes the editor whose save asks for it, unless another one was opened meanwhile. */
  const closer = () => () => setEditor(current => current?.key === key ? null : current);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return {
    editor, open, activatePickup, show, closer, onDirtyChange,
    question: asking !== null || blocker.state === "blocked",
    stay: () => { if (asking) setAsking(null); else if (blocker.state === "blocked") blocker.reset(); },
    discard: () => { if (asking) show(asking.next); else if (blocker.state === "blocked") blocker.proceed(); },
  };
}

function PickupEditor({ point, locked, conflict, saving, onSave, onCancel, onDirtyChange, onEdit }: Readonly<{
  point: DeliverySettingsResponse["store"]["pickupPoint"]; locked: boolean; conflict: boolean; saving: boolean;
  onSave: (draft: PickupDraft) => void; onCancel: () => void; onDirtyChange: (dirty: boolean) => void; onEdit: () => void;
}>) {
  const { t } = useTranslation();
  const [initial] = useState(() => pickupOf(point));
  const [draft, setDraft] = useState(initial);
  const [missing, setMissing] = useState<readonly PickupField[]>([]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  return <form noValidate className="flex min-w-0 flex-col gap-4" onSubmit={event => {
    event.preventDefault();
    const result = pickupStore(draft, true);
    if ("missing" in result) { setMissing(result.missing); return; }
    setMissing([]);
    onSave(draft);
  }}>
    <FieldGroup>
      {(["name", "address", "instructions"] as const).map(name => {
        const invalid = missing.includes(name);
        return <Field key={name} invalid={invalid} disabled={locked}>
          <FieldLabel htmlFor={`pickup-${name}`}>{t(`deliverySettings.${name}`)}</FieldLabel>
          <Input id={`pickup-${name}`} disabled={locked} autoFocus={name === "name"} value={draft[name]} maxLength={pickupMaxLength[name]} aria-invalid={invalid}
            aria-describedby={invalid ? `pickup-${name}-error` : undefined} onChange={event => { onEdit(); setDraft({ ...draft, [name]: event.target.value }); }} />
          {invalid && <FieldError id={`pickup-${name}-error`}>{t("deliverySettings.invalid")}</FieldError>}
        </Field>;
      })}
    </FieldGroup>
    <div className="flex flex-wrap gap-3">
      <Button type="submit" className="max-md:min-h-touch" disabled={locked || conflict}>{t("deliverySettings.pickupSave")}</Button>
      <Button type="button" variant="ghost" className="max-md:min-h-touch" disabled={saving} onClick={onCancel}>{t("deliverySettings.pickupCancel")}</Button>
    </div>
  </form>;
}

function SettingsForm({ loaded }: { loaded: LoadedSettings }) {
  const { t } = useTranslation();
  const ready = useClientReady();
  const saves = useZoneOptionSaves(loaded.options);
  const instant = useInstantDeliverySettings({ loaded, answered: saves.settings, options: saves.options, blocked: saves.busy, ready });
  const { settings, rows, checked, conflict } = instant;
  // The method switches share the version with zones and options, so the latest one is the one an editor saves over.
  const options = saves.options && { ...saves.options, version: settings.version, home: settings.home, agency: settings.agency };
  const locked = !ready || instant.busy || saves.busy;
  // Leaving an editor gives up its failed save; if it went unanswered, what was stored is read.
  const dismiss = () => {
    saves.dismiss();
    if (instant.abandonPickup()) void saves.read();
  };
  const editing = useEditor(dismiss, saves.status.kind === "saving" || rows.store.kind === "saving");
  const { editor } = editing;
  const [toast, setToast] = useState<Readonly<{ id: number; text: string }> | null>(null);
  const coverage = useZonesCoverage(saves.options?.zones ?? null, saves.options?.couriers ?? null, usePlaces());
  const warnings = coverageWarnings(coverage, { home: settings.home.enabled, agency: settings.agency.enabled });
  const point = settings.store.pickupPoint;

  const toggleStore = (enabled: boolean) => {
    // Store pickup needs a saved point: its fields open and it turns on when they are saved.
    if (enabled && !point) editing.activatePickup();
    else if (point) instant.change({ method: "store", store: { enabled, pickupPoint: point } });
  };
  const savePickup = (draft: PickupDraft, activating: boolean) => {
    const result = pickupStore(draft, activating || settings.store.enabled);
    if (!("missing" in result)) instant.change({ method: "store", store: result.store }, editing.closer());
  };
  const save = (operation: ZoneOptionWrite & Pick<ZoneOptionSave, "stored">, message: string) => {
    const close = editing.closer();
    saves.save({ ...operation, done: () => { close(); setToast(current => ({ id: (current?.id ?? 0) + 1, text: message })); } });
  };

  const switchProps = (target: "store" | "home" | "agency", label: string) => ({ id: `${target}-enabled`, checked: checked[target], "aria-label": label,
    "aria-describedby": `${target}-description`, disabled: locked || conflict });
  const coverageNote = (method: "home" | "agency") => warnings[method] && <FieldDescription>{t(`deliveryZones.missing.${method}`)} <TextLink href="#delivery-zones">{t("deliverySettings.goToZones")}</TextLink></FieldDescription>;
  const status = (target: "store" | "home" | "agency") => <RowStatus state={rows[target]} onRetry={() => instant.retry(target)} />;

  return <div className="flex flex-col gap-6">
    <section className="flex flex-col gap-4" aria-labelledby="methods-title">
      <h2 id="methods-title" className="font-semibold">{t("deliverySettings.methodsTitle")}</h2>
      <Card><CardContent className="p-0"><FieldSet className="gap-0 divide-y divide-border">
        <FieldLegend className="sr-only">{t("deliverySettings.methodsTitle")}</FieldLegend>
        <MethodRow id="store" icon={Store} title={t("deliverySettings.store")} description={t("deliverySettings.storeScope")}
          control={<Switch {...switchProps("store", t("deliverySettings.enabled"))} onCheckedChange={toggleStore} />} status={status("store")}>
          {editor?.kind === "pickup" ? <>
            {editor.activating && <FieldDescription>{t("deliverySettings.activateStore")}</FieldDescription>}
            <PickupEditor key={editor.key} point={point} locked={locked} conflict={conflict} saving={rows.store.kind === "saving"} onDirtyChange={editing.onDirtyChange} onEdit={instant.abandonPickup}
              onSave={draft => savePickup(draft, editor.activating)} onCancel={() => editing.show(null)} />
          </> : <>
            {point && <FieldDescription>{point.name} · {point.address}</FieldDescription>}
            <Button type="button" variant="outline" className="self-start max-md:min-h-touch" disabled={locked} aria-label={t("deliverySettings.pickupEditNamed")}
              onClick={() => editing.open({ kind: "pickup", activating: false })}>{t("deliverySettings.pickupEdit")}</Button>
          </>}
        </MethodRow>
        <MethodRow id="home" icon={Truck} title={t("deliverySettings.home")} description={t("deliverySettings.homeScope")}
          control={<Switch {...switchProps("home", t("deliverySettings.homeEnabled"))} onCheckedChange={enabled => instant.change({ method: "home", enabled })} />} status={status("home")}>
          {coverageNote("home")}
        </MethodRow>
        <MethodRow id="agency" icon={Package} title={t("deliverySettings.agency")} description={t("deliverySettings.agencyScope")}
          control={<Switch {...switchProps("agency", t("deliverySettings.agencyEnabled"))} onCheckedChange={enabled => instant.change({ method: "agency", enabled })} />} status={status("agency")}>
          {coverageNote("agency")}
        </MethodRow>
      </FieldSet></CardContent></Card>
    </section>
    {conflict && <Alert variant="destructive"><AlertDescription>{t("deliverySettings.conflict")}</AlertDescription>
      <Button type="button" variant="outline" className="mt-3 max-sm:w-full max-md:min-h-touch" onClick={() => void instant.reload()}>{t("deliverySettings.reload")}</Button></Alert>}
    {options && <DeliveryZonesSection options={options} editing={editor && editor.kind !== "pickup" ? editor : null} disabled={locked}
      onEdit={editing.open}
      zoneEditor={zone => editor && <DeliveryZoneEditor key={editor.key} zone={zone} zones={options.zones} status={saves.status} locked={locked}
        onDirtyChange={editing.onDirtyChange} onRetry={saves.retry} onCancel={() => editing.show(null)} onSave={input => {
          const request = { ...input, expectedVersion: options.version };
          const before = new Set(options.zones.map(value => value.id));
          save(zone ? { url: `/api/delivery-settings/zones/${zone.id}`, method: "PUT", body: request }
            : { url: "/api/delivery-settings/zones", method: "POST", body: request,
              stored: fresh => fresh.zones.some(value => !before.has(value.id) && value.name === request.name) }, t("deliveryZones.saved"));
        }} />}
      optionEditor={(zone, option) => editor && <DeliveryOptionEditor key={editor.key} zone={zone} option={option} couriers={options.couriers} currency={options.currency}
        status={saves.status} locked={locked} onDirtyChange={editing.onDirtyChange} onRetry={saves.retry} onCancel={() => editing.show(null)} onEdit={saves.dismiss}
        onSave={(input, method) => {
          const request = { ...input, expectedVersion: options.version };
          save(option ? { url: `/api/delivery-settings/options/${option.id}`, method: "PUT", body: request }
            : { url: `/api/delivery-settings/zones/${zone.id}/options`, method: "POST", body: { ...request, method } }, t("deliveryZones.optionSaved"));
        }} />} />}
    <DispatchSenderCard sender={loaded.sender} companyName={loaded.companyName} />
    <Dialog open={editing.question} onOpenChange={open => { if (!open) editing.stay(); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("deliverySettings.leave")}</DialogTitle></DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={editing.discard}>{t("deliverySettings.leaveConfirm")}</Button>
          <Button onClick={editing.stay}>{t("deliverySettings.leaveStay")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {toast && <SuccessToast key={toast.id} open onOpenChange={open => { if (!open) setToast(null); }}>{toast.text}</SuccessToast>}
  </div>;
}

/** The save state of one method, under its description. */
function RowStatus({ state, onRetry }: Readonly<{ state: RowSaveState; onRetry: () => void }>) {
  const { t } = useTranslation();
  if (state.kind === "saving") return <FieldDescription role="status">{t("deliverySettings.saving")}</FieldDescription>;
  if (state.kind === "saved") return <FieldDescription role="status">{t("deliverySettings.rowSaved")}</FieldDescription>;
  if (state.kind !== "failed") return null;
  return <Alert variant="destructive"><AlertDescription>{t(state.reason === "in_doubt" ? "deliverySettings.inDoubt" : "deliverySettings.notSent")}</AlertDescription>
    <Button type="button" variant="outline" className="mt-3 max-md:min-h-touch" onClick={onRetry}>{t("deliverySettings.retrySave")}</Button></Alert>;
}

/** One delivery method: its switch in the header, its settings revealed below while it is offered. */
function MethodRow({ id, icon: Icon, title, description, control, status, children }: Readonly<{
  id: string; icon: typeof Store; title: string; description: string; control: ReactNode; status?: ReactNode; children?: ReactNode;
}>) {
  return <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-4 p-4">
    <div className="flex items-start gap-3">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 id={`${id}-title`} className="font-semibold leading-snug"><label htmlFor={`${id}-enabled`} className="cursor-pointer">{title}</label></h2>
        <p id={`${id}-description`} className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="flex min-h-6 items-center">{control}</div>
    </div>
    <div className="flex min-w-0 flex-col gap-4 empty:hidden sm:pl-7">{status}{children}</div>
  </section>;
}

export default function DeliverySettings() {
  const { t } = useTranslation();
  const settings = useLoaderData<typeof loader>();
  return <PageContainer width="form" className="flex flex-col gap-6"><PageHeader><PageHeader.Heading>
    <PageHeader.Title>{t("deliverySettings.title")}</PageHeader.Title><PageHeader.Description>{t("deliverySettings.description")}</PageHeader.Description>
  </PageHeader.Heading></PageHeader><CountryPlaces country={settings.country}><SettingsForm loaded={settings} /></CountryPlaces></PageContainer>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("deliverySettings.loadError")} description={t("common.retry")} action={<Button asChild variant="outline"><a href="">{t("deliverySettings.reload")}</a></Button>} />;
}
