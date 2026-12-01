import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckIcon } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { contentTypesByChannel, socialChannels, type SocialChannel, type SocialContentType, type SocialMetric } from "@shared/social-publications";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { Label } from "@core/app/components/ui/label";
import { cn } from "@core/app/lib/utils";
import { useUnsavedChangesGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";
import { sayWith } from "@core/src/features/social-publications/presentation/social-publication-text";
import { SocialNetworkIcon } from "@core/src/features/social-publications/presentation/social-network-icon";
import type { SocialPublicationWriteRequest } from "@core/src/features/social-publications/presentation/schemas";
import {
  buildCreateRequest, buildRequest, chooseChannel, chooseContentType, isDraftDirty, normalizeDuration, normalizeTime, visibleFields,
  type DraftErrors, type SocialPublicationDraft,
} from "@core/src/features/social-publications/presentation/social-publication-draft";
import { formatContentType, formatFormat, formatStartDate } from "@core/src/features/social-publications/presentation/social-publication-display";
import type { NoticeLink, SocialPublicationOutcome } from "@core/src/features/social-publications/presentation/social-publication-outcome";
import { ShownProductsPicker } from "@core/src/features/social-publications/presentation/shown-products-picker";
import { useProductSearch } from "@core/src/features/social-publications/presentation/use-product-search";

const root = "socialPublications";
const visibleChips = 8;
const metricOrder: readonly SocialMetric[] = ["viewCount", "saveCount", "shareCount"];

/** Create sends the body with the id its repeat will reuse; edit sends the body alone. */
type Props = Readonly<{
  mode: "create" | "edit";
  /** The id a create uses, or the id of the publication being edited. */
  publicationId: string;
  initial: SocialPublicationDraft;
  /** Core's current day in the store's zone, for the delete confirmation. */
  today: string;
  /** What the route is doing with the form; every action is disabled meanwhile. */
  busy: "saving" | "deleting" | null;
  outcome: SocialPublicationOutcome | null;
  hrefs: Readonly<{ list: string; publication: (id: string) => string }>;
  /** The seller changed the day or the time: an answer of core about the start no longer describes what is on screen. */
  onStartChange?: () => void;
  onSubmit: (request: SocialPublicationWriteRequest | (SocialPublicationWriteRequest & Readonly<{ id: string }>)) => void;
  onDelete?: () => void;
}>;

/** Every message of the draft's own checks; the keys are under `socialPublications.form`. */
const fieldPath = { channel: "channel", contentType: "contentType", start: "day", duration: "hours", viewCount: "viewCount", saveCount: "saveCount", shareCount: "shareCount" } as const;
const draftSchema = z.custom<SocialPublicationDraft>().superRefine((draft, context) => {
  const built = buildRequest(draft);
  if (built.success) return;
  for (const [field, key] of Object.entries(built.error) as [keyof DraftErrors, string][]) context.addIssue({ code: "custom", path: [fieldPath[field]], message: key });
});
const focusOrder = ["channel", "contentType", "day", "time", "hours", "minutes", "viewCount", "saveCount", "shareCount"] as const;

function TextField({ control, name, label, hint, error, inputMode, invalid, onNormalize, className, describedBy, maxLength, deps }: Readonly<{
  control: Control<SocialPublicationDraft>; name: "day" | "time" | "hours" | "minutes" | SocialMetric; label: string; hint?: string; error?: string; invalid?: boolean;
  inputMode?: "numeric"; onNormalize?: () => void; className?: string; describedBy?: string; maxLength?: number;
  /** The field that holds this one's error, revalidated when this one changes. */
  deps?: "day" | "hours";
}>) {
  const baseId = useId();
  const inputId = `${baseId}-input`;
  const hintId = `${baseId}-hint`;
  const errorId = `${baseId}-error`;
  const date = name === "day";
  return <Controller name={name} control={control} rules={deps ? { deps } : undefined} render={({ field }) => <div className={cn("grid content-start gap-1.5", className)}>
    <Label htmlFor={inputId}>{label}</Label>
    <Input {...field} id={inputId} data-field={name} type={date ? "date" : "text"} inputMode={inputMode} autoComplete="off" maxLength={maxLength} placeholder={name === "time" ? "HH:mm" : undefined}
      aria-invalid={invalid || error ? true : undefined} aria-describedby={[describedBy, hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined}
      onBlur={() => { field.onBlur(); onNormalize?.(); }} />
    {hint && <p id={hintId} className="text-sm text-muted-foreground">{hint}</p>}
    {error && <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>}
  </div>} />;
}

function ChoiceGroup<Value extends string>({ legend, options, value, onChange, error, field }: Readonly<{
  legend: string; options: readonly Readonly<{ value: Value; label: string; channel?: SocialChannel }>[]; value: string; onChange: (value: Value) => void; error?: string; field: string;
}>) {
  const errorId = useId();
  return <div className="grid gap-1.5">
    <span className="text-sm font-medium">{legend}</span>
    <RadioGroupPrimitive.Root data-field={field} aria-label={legend} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} value={value} onValueChange={(next) => onChange(next as Value)}
      className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {options.map((option) => <RadioGroupPrimitive.Item key={option.value} value={option.value}
        className="flex min-h-touch items-center gap-2 rounded-[var(--radius-control)] border bg-background px-3 py-2 text-left text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:border-2 data-[state=checked]:border-primary data-[state=checked]:bg-accent">
        {option.channel && <SocialNetworkIcon channel={option.channel} className="size-4 shrink-0" />}
        <span className="flex-1">{option.label}</span>
        {value === option.value && <CheckIcon data-check aria-hidden="true" className="size-4 shrink-0" />}
      </RadioGroupPrimitive.Item>)}
    </RadioGroupPrimitive.Root>
    {error && <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

export function SocialPublicationForm({ mode, publicationId, initial, today, busy, outcome, hrefs, onStartChange, onSubmit, onDelete }: Props) {
  const { t, i18n } = useTranslation();
  const say = sayWith(t);
  const navigate = useNavigate();
  const baseId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const search = useProductSearch();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const form = useForm<SocialPublicationDraft>({ resolver: zodResolver(draftSchema), defaultValues: initial });
  const { control, setValue, getValues } = form;
  const draft = useWatch({ control }) as SocialPublicationDraft;
  const dirty = isDraftDirty(initial, draft);
  const guard = useUnsavedChangesGuard({ dirty: dirty && busy === null });
  const errors = form.formState.errors as Readonly<Partial<Record<keyof SocialPublicationDraft, Readonly<{ message?: string }>>>>;
  const message = (key: string | undefined) => key ? say(`${root}.form.${key}`) : undefined;
  const errorOf = (name: keyof SocialPublicationDraft) => message(errors[name]?.message);

  const set = (next: SocialPublicationDraft) => {
    for (const name of ["channel", "contentType", "day", "time", "hours", "minutes", "viewCount", "saveCount", "shareCount", "products"] as const) {
      if (next[name] !== getValues(name)) setValue(name, next[name] as never, { shouldDirty: true });
    }
  };
  const current = () => getValues();
  const pickChannel = (channel: SocialChannel) => { set(chooseChannel(current(), channel)); form.clearErrors(["channel", "contentType"]); };
  const pickContentType = (contentType: SocialContentType) => { set(chooseContentType(current(), contentType)); form.clearErrors("contentType"); };
  const visible = visibleFields(draft);
  const live = draft.contentType === "live";
  const channelOptions = socialChannels.map((channel) => ({ value: channel, label: t(`${root}.channel.${channel}`), channel }));
  const typeOptions = draft.channel === "" ? [] : contentTypesByChannel[draft.channel].map((type) => ({ value: type, label: formatContentType(draft.channel as SocialChannel, type, t) }));

  const onValid = () => {
    const built = mode === "create" ? buildCreateRequest(current(), publicationId) : buildRequest(current());
    if (built.success) onSubmit(built.data);
  };
  const focusField = (name: (typeof focusOrder)[number]) => {
    const target = formRef.current?.querySelector<HTMLElement>(`[data-field="${name}"]`);
    (target?.matches("[role=radiogroup]") ? target.querySelector<HTMLElement>("[role=radio]") : target)?.focus();
  };
  const onInvalid = (invalid: typeof errors) => {
    const first = focusOrder.find((name) => invalid[name]);
    if (first) focusField(first);
  };
  /** Leaving a field rewrites it («2000» → «20:00»); once a save was tried, the error it held is checked again against the new value. */
  const normalize = (rewrite: (draft: SocialPublicationDraft) => SocialPublicationDraft, errorField: "day" | "hours") => {
    set(rewrite(current()));
    if (form.formState.isSubmitted) void form.trigger(errorField);
  };
  /** Enter sends what the seller typed, so the same rewrites run before the save reads it. */
  const submit = (event: FormEvent<HTMLFormElement>) => {
    set(normalizeTime(current()));
    if (visibleFields(current()).duration) set(normalizeDuration(current()));
    return form.handleSubmit(onValid, onInvalid)(event);
  };
  // A rejection of core about the start puts the seller back on the time, as a rejection found here does.
  const futureStart = outcome?.kind === "notice" && outcome.target === "start" ? outcome : null;
  useEffect(() => { if (futureStart) focusField("time"); }, [futureStart]);
  const startOnScreen = useRef(`${initial.day} ${initial.time}`);
  useEffect(() => {
    const typed = `${draft.day} ${draft.time}`;
    if (typed === startOnScreen.current) return;
    startOnScreen.current = typed;
    onStartChange?.();
  }, [draft.day, draft.time, onStartChange]);

  const chosen = draft.products;
  const sorted = useMemo(() => [...chosen].sort((a, b) => a.name.localeCompare(b.name, i18n.language)), [chosen, i18n.language]);
  const folded = !expanded && sorted.length > visibleChips;
  const shownChips = folded ? sorted.slice(0, visibleChips) : sorted;
  const toggleProduct = (product: { id: string; name: string }, selected: boolean) => {
    const rest = current().products.filter((entry) => entry.id !== product.id);
    setValue("products", selected ? [...rest, product] : rest, { shouldDirty: true });
  };

  const busyNow = busy !== null;
  const saveLabel = busy === "saving" ? t(`${root}.${mode === "create" ? "registering" : "form.saving"}`) : t(`${root}.${mode === "create" ? "register" : "form.saveChanges"}`);
  const notice = outcome?.kind === "notice" ? outcome : null;
  const startNotice = notice?.target === "start" ? say(`${root}.${notice.messageKey}`) : undefined;
  const startError = message(errors.day?.message) ?? startNotice;
  const startErrorId = `${baseId}-start-error`;

  const link = (target: NoticeLink): ReactNode => <Link className="font-medium underline underline-offset-2" to={target.kind === "list" ? hrefs.list : hrefs.publication(target.publicationId)}>{say(`${root}.${target.labelKey}`)}</Link>;

  return <form ref={formRef} noValidate onSubmit={submit} className="grid gap-6">
    <ChoiceGroup legend={t(`${root}.form.channel`)} field="channel" options={channelOptions} value={draft.channel} onChange={pickChannel} error={errorOf("channel")} />
    {draft.channel !== "" && <div className="grid gap-1.5">
      <ChoiceGroup legend={t(`${root}.form.type`)} field="contentType" options={typeOptions} value={draft.contentType} onChange={pickContentType} error={errorOf("contentType")} />
      {draft.channel !== "whatsapp" && <p className="text-sm text-muted-foreground">{t(`${root}.form.typeHint`)}</p>}
    </div>}

    <div className="grid gap-4 sm:grid-cols-2">
      <TextField control={control} name="day" label={t(`${root}.form.date`)} invalid={Boolean(startError)} describedBy={startError ? startErrorId : undefined} />
      <div className="grid content-start gap-1.5">
        <TextField control={control} name="time" label={t(`${root}.form.${live ? "startTime" : "time"}`)} hint={t(`${root}.form.${live ? "startTimeHint" : "timeHint"}`)} inputMode="numeric" maxLength={5}
          invalid={Boolean(startError)} describedBy={startError ? startErrorId : undefined} onNormalize={() => normalize(normalizeTime, "day")} deps="day" />
        {startError && <p id={startErrorId} role="alert" className="text-sm text-destructive">{startError}</p>}
      </div>
    </div>

    {visible.duration && <div className="grid gap-1.5">
      <span className="text-sm font-medium">{t(`${root}.form.duration`)}</span>
      <div className="grid grid-cols-2 gap-4">
        <TextField control={control} name="hours" label={t(`${root}.form.hours`)} inputMode="numeric" invalid={Boolean(errors.hours)} onNormalize={() => normalize(normalizeDuration, "hours")} />
        <TextField control={control} name="minutes" deps="hours" label={t(`${root}.form.minutes`)} inputMode="numeric" invalid={Boolean(errors.hours)} onNormalize={() => normalize(normalizeDuration, "hours")} />
      </div>
      <p className="text-sm text-muted-foreground">{t(`${root}.form.durationHint`)}</p>
      {errors.hours && <p role="alert" className="text-sm text-destructive">{errorOf("hours")}</p>}
    </div>}

    <div className="grid gap-2">
      <span className="text-sm font-medium">{t(`${root}.form.products`)}</span>
      {sorted.length > 0 && <ul className="flex flex-wrap gap-2">
        {shownChips.map((product) => <li key={product.id} className="flex min-h-touch items-center gap-1 rounded-full border bg-muted pl-3 text-sm">
          <span>{product.name}</span>
          <button type="button" disabled={busyNow} aria-label={t(`${root}.form.removeProduct`, { name: product.name })} onClick={() => toggleProduct(product, false)}
            className="flex size-touch items-center justify-center rounded-full outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            <span aria-hidden="true">×</span>
          </button>
        </li>)}
        {folded && <li><Button type="button" variant="outline" disabled={busyNow} onClick={() => setExpanded(true)}>{t(`${root}.form.showAllProducts`, { count: sorted.length })}</Button></li>}
        {expanded && sorted.length > visibleChips && <li><Button type="button" variant="outline" disabled={busyNow} onClick={() => setExpanded(false)}>{t(`${root}.form.showFewerProducts`)}</Button></li>}
      </ul>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={busyNow} onClick={() => setPickerOpen(true)}>{t(`${root}.form.addProducts`)}</Button>
        <span className="text-sm text-muted-foreground">{t(`${root}.form.optional`)}</span>
      </div>
    </div>

    {visible.metrics.length > 0 && <div className="grid gap-2">
      <span className="text-sm font-medium">{t(`${root}.form.metrics`)}</span>
      <div className="grid gap-4 sm:grid-cols-3">
        {metricOrder.filter((metric) => visible.metrics.includes(metric)).map((metric) =>
          <TextField key={metric} control={control} name={metric} label={t(`${root}.form.${metric}`)} inputMode="numeric" error={errorOf(metric)} />)}
      </div>
      <p className="text-sm text-muted-foreground">{t(`${root}.form.metricsHint`)}</p>
    </div>}

    <div className="grid gap-3">
      {notice && notice.target === "form" && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-destructive">
        <p role="alert">{say(`${root}.${notice.messageKey}`)}</p>
        {notice.link && link(notice.link)}
      </div>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busyNow || (mode === "edit" && !dirty)} aria-describedby={mode === "edit" && !dirty ? `${baseId}-nochanges` : undefined}>{saveLabel}</Button>
        <Button type="button" variant="outline" disabled={busyNow} onClick={() => navigate(hrefs.list)}>{t(`${root}.form.cancel`)}</Button>
        {mode === "edit" && !dirty && <p id={`${baseId}-nochanges`} className="text-sm text-muted-foreground">{t(`${root}.form.noChanges`)}</p>}
      </div>
    </div>

    {mode === "edit" && onDelete && <div className="grid gap-2 border-t pt-6">
      <div><Button type="button" variant="destructive" disabled={busyNow} onClick={() => setConfirmingDelete(true)}>{busy === "deleting" ? t(`${root}.form.deleting`) : t(`${root}.form.delete`)}</Button></div>
      <div aria-live="polite">{notice?.target === "delete" && <p className="text-sm text-destructive">{say(`${root}.${notice.messageKey}`)}</p>}</div>
    </div>}

    {pickerOpen && <ShownProductsPicker search={search} chosen={chosen} onToggle={toggleProduct} onClose={() => setPickerOpen(false)} />}
    {confirmingDelete && initial.channel !== "" && initial.contentType !== "" && <ConfirmDialog title={t(`${root}.form.deleteTitle`)}
      description={t(`${root}.form.deleteDescription`, { format: formatFormat(initial.channel, initial.contentType, t), start: formatStartDate(initial.day, initial.time, today, t) })}
      confirm={t(`${root}.form.delete`)} cancel={t(`${root}.form.keep`)} onCancel={() => setConfirmingDelete(false)} onConfirm={() => { setConfirmingDelete(false); onDelete?.(); }} />}
    {guard.blocked && <ConfirmDialog title={t(`${root}.form.discardTitle`)} description={t(`${root}.form.discardDescription`)} confirm={t(`${root}.form.discard`)} cancel={t(`${root}.form.keepEditing`)}
      onConfirm={guard.leave} onCancel={guard.stay} />}
  </form>;
}
