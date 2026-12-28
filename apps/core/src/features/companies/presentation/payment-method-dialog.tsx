import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { imageResponseSchema } from "@shared/contracts/images";
import { paymentMethodNameMaxLength, paymentQrCheckResponseSchema, webPaymentMethodApiErrorSchema, webPaymentMethodResponseSchema,
  type CreatePaymentMethodRequest, type UpdatePaymentMethodRequest, type WebPaymentMethodResponse } from "@shared/contracts/payment-methods";
import { apiErrorResponseSchema } from "@shared/contracts/registration";
import { isBuyerFacingKind } from "@shared/payment-methods";
import { isAcceptableQrFile, WalletQrField, walletQrImageId, walletQrRetry, walletQrWasNotAQr, type WalletQrState } from "./wallet-qr-field";
import { changeKind, emptyForm, firstErrorField, formOfMethod, isFormDirty, qrIsBusy, toCreateRequest, toUpdateRequest, typeInField, validateForm,
  type FormErrorField, type FormErrors, type PaymentMethodForm, type PaymentMethodKind, type TextField } from "./payment-method-form";
import { inDoubt, jsonBody, requestJson, RequestError } from "@core/app/lib/request";
import { Alert } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { FileUpload, FileUploadActions, FileUploadPreview, FileUploadTrigger } from "@core/app/components/ui/file-upload";
import { Input } from "@core/app/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";
import { Switch } from "@core/app/components/ui/switch";

export const paymentMethodsUrl = "/api/company/payment-methods";

/** Why a request did not do what was asked, and the method it found already stored. */
export function paymentMethodRefusal(error: unknown) {
  if (inDoubt(error)) return { code: "IN_DOUBT" as const };
  const { status, body } = error as RequestError;
  if (status === 0) return { code: "NOT_SENT" as const };
  const access = apiErrorResponseSchema.safeParse(body);
  if (access.success && access.data.code === "FEATURE_OFF") return { code: "FEATURE_OFF" as const };
  const refused = webPaymentMethodApiErrorSchema.safeParse(body);
  return refused.success ? { code: refused.data.code, method: refused.data.method } : { code: "UNKNOWN" as const };
}

export type DialogMode = Readonly<{ kind: "add" }> | Readonly<{ kind: "edit"; method: WebPaymentMethodResponse }>;
type SubmitProblem = "notSent" | "inDoubt" | "changed" | "saveFailed" | "limit" | "featureOff";
const without = (errors: FormErrors, field: FormErrorField): FormErrors => Object.fromEntries(Object.entries(errors).filter(([key]) => key !== field));
const kinds: readonly PaymentMethodKind[] = ["digital_wallet", "bank_transfer", "cash", "card"];

type Props = Readonly<{
  mode: DialogMode;
  limit: number;
  /** «Tarjeta» is offered to add only to a business that sells in store. */
  cardsEnabled: boolean;
  /** Closes the dialog; the screen puts the focus back where the seller opened it. */
  onClose: () => void;
  onSaved: (method: WebPaymentMethodResponse, outcome: "saved" | "already_saved") => void;
  /** The list may differ from what the dialog was opened with: the screen reloads it behind the dialog. */
  onReload: () => void;
  onCloseAutoFocus: (event: Event) => void;
}>;

function initialQr(mode: DialogMode): WalletQrState {
  if (mode.kind === "edit" && mode.method.kind === "digital_wallet") return { status: "valid", imageId: mode.method.image.id, origin: "saved" };
  return { status: "empty" };
}

export function PaymentMethodDialog({ mode, limit, cardsEnabled, onClose, onSaved, onReload, onCloseAutoFocus }: Props) {
  const { t } = useTranslation();
  const adding = mode.kind === "add";
  const defaultName = (kind: PaymentMethodKind) => t(kind === "card" ? "paymentMethods.dialog.cardName" : "paymentMethods.dialog.cashName");
  const [initial] = useState(() => mode.kind === "edit" ? formOfMethod(mode.method) : emptyForm("digital_wallet", ""));
  const [initialQrState] = useState(() => initialQr(mode));
  const [form, setForm] = useState<PaymentMethodForm>(initial);
  const [qr, setQr] = useState<WalletQrState>(initialQrState);
  const [walletImageUrl, setWalletImageUrl] = useState(mode.kind === "edit" && mode.method.kind === "digital_wallet" ? mode.method.image.url ?? "" : "");
  const [bankImageUrl, setBankImageUrl] = useState(mode.kind === "edit" && mode.method.kind === "bank_transfer" ? mode.method.image?.url ?? "" : "");
  const [uploadingBank, setUploadingBank] = useState(false);
  const [bankUploadError, setBankUploadError] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [problem, setProblem] = useState<SubmitProblem | null>(null);
  const save = useMutation({ mutationFn: (request: CreatePaymentMethodRequest | UpdatePaymentMethodRequest) => mode.kind === "edit"
    ? requestJson(`${paymentMethodsUrl}/${mode.method.id}`, webPaymentMethodResponseSchema, jsonBody("PUT", request))
    : requestJson(paymentMethodsUrl, webPaymentMethodResponseSchema, jsonBody("POST", request)) });
  const qrCheck = useMutation({ mutationFn: (imageId: string) => requestJson(`${paymentMethodsUrl}/qr-checks`, paymentQrCheckResponseSchema, jsonBody("POST", { imageId })) });
  const upload = useMutation({ mutationFn: (file: File) => {
    const body = new FormData(); body.append("file", file);
    return requestJson("/api/images", imageResponseSchema, { method: "POST", body });
  } });
  const submitting = save.isPending;
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  // One id per opening: sending the same create twice is recognized by the server.
  const newId = useRef(crypto.randomUUID());
  const lastFile = useRef<File | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = isFormDirty(form, initial, qr, walletQrImageId(initialQrState));

  function requestClose() {
    if (submitting) return;
    if (dirty || uploadingBank || qrIsBusy(qr)) setConfirmingDiscard(true);
    else onClose();
  }

  function focusField(field: FormErrorField) {
    const target = field === "qr"
      ? formRef.current?.querySelector<HTMLElement>('[data-testid="wallet-qr-field"] [data-slot="file-upload-dropzone"], [data-testid="wallet-qr-field"] [data-slot="file-upload-trigger"]')
      : formRef.current?.querySelector<HTMLElement>(`#pm-${field}`);
    target?.focus();
  }

  function type(field: TextField, value: string) {
    const next = typeInField(form, field, value, adding);
    setForm(next);
    // The name can be filled from the provider: its error goes once the name is no longer empty.
    setErrors((current) => without(field === "provider" && next.name.trim() !== "" ? without(current, "name") : current, field as FormErrorField));
    setProblem((current) => current === "notSent" || current === "saveFailed" ? null : current);
  }

  function chooseKind(kind: PaymentMethodKind) {
    setForm((current) => changeKind(current, kind, defaultName(kind)));
    setErrors({}); setQr({ status: "empty" }); setWalletImageUrl(""); setBankImageUrl("");
  }

  async function checkQr(imageId: string, chosen?: File) {
    setQr({ status: "checking", imageId });
    const file = chosen ? { fileName: chosen.name, size: chosen.size } : {};
    try {
      const { status } = await qrCheck.mutateAsync(imageId);
      setQr(status === "verified" ? { status: "valid", imageId, origin: "chosen", ...file } : { status: "not_a_qr", imageId, ...file });
    } catch { setQr({ status: "check_unavailable", imageId }); }
  }

  async function chooseWalletImage(file: File) {
    const previous = walletQrImageId(qr) || null;
    const previousNotAQr = walletQrWasNotAQr(qr);
    lastFile.current = file;
    setErrors((current) => without(current, "qr"));
    if (!isAcceptableQrFile(file)) { setQr({ status: "wrong_file", imageId: previous, previousNotAQr }); return; }
    setQr({ status: "uploading" });
    const image = await upload.mutateAsync(file).catch(() => null);
    if (!image) { setQr({ status: "upload_failed", imageId: previous, previousNotAQr }); return; }
    setWalletImageUrl(image.url);
    await checkQr(image.id, file);
  }

  async function chooseBankImage(file: File) {
    setUploadingBank(true); setBankUploadError(false);
    const image = await upload.mutateAsync(file).catch(() => null);
    setUploadingBank(false);
    if (!image) { setBankUploadError(true); return; }
    setForm((current) => ({ ...current, bankImageId: image.id })); setBankImageUrl(image.url);
  }

  function retryQr() {
    const retry = walletQrRetry(qr, lastFile.current);
    if (retry === "upload" && lastFile.current) void chooseWalletImage(lastFile.current);
    else if (retry === "check") void checkQr(walletQrImageId(qr));
  }

  function refused(error: unknown) {
    const { code, method } = paymentMethodRefusal(error);
    switch (code) {
      case "NOT_SENT": setProblem("notSent"); return;
      case "IN_DOUBT": setProblem("inDoubt"); onReload(); return;
      case "PAYMENT_METHOD_NAME_TAKEN": setErrors({ name: "nameTaken" }); focusField("name"); return;
      case "PAYMENT_METHODS_LIMIT_REACHED": setProblem("limit"); onReload(); return;
      case "FEATURE_OFF": setProblem("featureOff"); return;
      case "INVALID_PAYMENT_QR": setQr({ status: "not_a_qr", imageId: walletQrImageId(qr) }); setErrors({ qr: "qrInvalid" }); focusField("qr"); return;
      case "QR_CHECK_UNAVAILABLE": setQr({ status: "check_unavailable", imageId: walletQrImageId(qr) }); return;
      case "PAYMENT_METHOD_ALREADY_EXISTS": if (method) onSaved(method, "already_saved"); else { onReload(); onClose(); } return;
      case "PAYMENT_METHOD_CHANGED": case "PAYMENT_METHOD_NOT_FOUND": setProblem("changed"); onReload(); return;
      default: setProblem("saveFailed");
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting || qrIsBusy(qr) || uploadingBank) return;
    const found = validateForm(form, qr);
    setErrors(found); setProblem(null);
    const first = firstErrorField(found);
    if (first) { focusField(first); return; }
    const built = mode.kind === "edit" ? toUpdateRequest(form, qr, mode.method.version) : toCreateRequest(form, qr, newId.current);
    if (!built.ok) { setProblem("saveFailed"); return; }
    save.mutate(built.request, { onSuccess: ({ method }) => onSaved(method, "saved"), onError: refused });
  }

  const problemText = problem === null ? "" : problem === "limit" ? t("paymentMethods.limitReached", { limit })
    : problem === "featureOff" ? t("sectionRefused.featureOff") : t(`paymentMethods.errors.${problem}`);
  const errorText = (field: FormErrorField) => errors[field] ? t(`paymentMethods.errors.${errors[field]}`) : null;
  const textField = (field: TextField, label: string, options: { maxLength?: number; hint?: string; inputMode?: "numeric" | "tel"; error?: FormErrorField } = {}) => {
    const errorField = options.error ?? (field === "cci" || field === "phone" ? undefined : field as FormErrorField);
    const message = errorField ? errorText(errorField) : null;
    return <Field>
      <FieldLabel htmlFor={`pm-${field}`}>{label}</FieldLabel>
      <Input id={`pm-${field}`} value={form[field]} maxLength={options.maxLength ?? 80} inputMode={options.inputMode} autoComplete="off"
        aria-invalid={message ? true : undefined} aria-describedby={[message ? `pm-${field}-error` : null, options.hint ? `pm-${field}-hint` : null].filter(Boolean).join(" ") || undefined}
        onChange={(event) => type(field, event.target.value)} />
      {options.hint && <FieldDescription id={`pm-${field}-hint`}>{options.hint}</FieldDescription>}
      {message && <FieldError id={`pm-${field}-error`}>{message}</FieldError>}
    </Field>;
  };
  const buyerVisible = isBuyerFacingKind(form.kind);

  return <>
    <Dialog open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <DialogContent closeLabel={t("paymentMethods.dialog.close")} onCloseAutoFocus={onCloseAutoFocus} className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{t(adding ? "paymentMethods.dialog.addTitle" : "paymentMethods.dialog.editTitle")}</DialogTitle>
          <DialogDescription className="sr-only">{t("paymentMethods.description")}</DialogDescription></DialogHeader>
        <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4" id="payment-method-form">
          {adding
            ? <Field><FieldLabel id="pm-kind-label">{t("paymentMethods.dialog.type")}</FieldLabel>
                <RadioGroup aria-labelledby="pm-kind-label" value={form.kind} onValueChange={(value) => chooseKind(value as PaymentMethodKind)}>
                  {kinds.filter((kind) => kind !== "card" || cardsEnabled).map((kind) => <Field key={kind} orientation="horizontal"><RadioGroupItem id={`pm-kind-${kind}`} value={kind} />
                    <FieldLabel htmlFor={`pm-kind-${kind}`}>{t(`paymentMethods.kind.${kind}`)}</FieldLabel></Field>)}
                </RadioGroup></Field>
            : <p className="text-sm text-muted-foreground">{t(`paymentMethods.kind.${form.kind}`)}</p>}
          {textField("name", t("paymentMethods.dialog.name"), { maxLength: paymentMethodNameMaxLength, hint: buyerVisible ? t("paymentMethods.dialog.nameHint") : undefined })}
          {form.kind === "digital_wallet" && <>
            {textField("provider", t("paymentMethods.dialog.provider"), { hint: t("paymentMethods.dialog.providerHint") })}
            {textField("holder", t("paymentMethods.dialog.holder"))}
            {textField("phone", t("paymentMethods.dialog.phone"), { maxLength: 40, inputMode: "tel", hint: t("paymentMethods.dialog.phoneHint") })}
            <div><WalletQrField state={qr} url={walletImageUrl} onFile={(file) => void chooseWalletImage(file)} onRetry={retryQr}
              onRemove={() => { setQr({ status: "empty" }); setWalletImageUrl(""); }} />
              {errors.qr && <FieldError id="pm-qr-error" className="mt-2">{errorText("qr")}</FieldError>}</div></>}
          {form.kind === "bank_transfer" && <>
            {textField("bank", t("paymentMethods.dialog.bank"))}
            {textField("holder", t("paymentMethods.dialog.holder"))}
            {textField("accountNumber", t("paymentMethods.dialog.accountNumber"), { maxLength: 40, inputMode: "numeric" })}
            {textField("cci", t("paymentMethods.dialog.cci"), { maxLength: 40, inputMode: "numeric" })}
            <FileUpload accept="image/jpeg,image/png,image/webp" disabled={uploadingBank} onFileSelect={(file) => void chooseBankImage(file)}>
              <FileUploadActions><FileUploadTrigger>{t("paymentMethods.dialog.bankImage")}</FileUploadTrigger></FileUploadActions>
              <FieldDescription>{t("paymentMethods.dialog.bankImageHelp")}</FieldDescription>
              {uploadingBank && <Alert>{t("paymentMethods.dialog.uploading")}</Alert>}
              {bankUploadError && <FieldError>{t("paymentMethods.dialog.uploadError")}</FieldError>}
              {bankImageUrl && <><FileUploadPreview src={bankImageUrl} alt={t("paymentMethods.dialog.bankImagePreview")} />
                <FileUploadActions><Button type="button" size="sm" variant="outline"
                  onClick={() => { setForm((current) => ({ ...current, bankImageId: "" })); setBankImageUrl(""); }}>{t("paymentMethods.dialog.removeImage")}</Button></FileUploadActions></>}
            </FileUpload></>}
          {buyerVisible && <Field orientation="horizontal"><Switch id="pm-visible" checked={form.visibleToBuyers}
            onCheckedChange={(checked) => setForm((current) => ({ ...current, visibleToBuyers: checked }))} />
            <FieldLabel htmlFor="pm-visible">{t("paymentMethods.showToBuyers")}</FieldLabel></Field>}
          {problemText && <Alert variant="destructive" id="pm-problem">{problemText}
            {problem === "changed" && <Button type="button" variant="outline" size="sm" className="mt-2 w-fit" onClick={onClose}>{t("paymentMethods.errors.reload")}</Button>}</Alert>}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={requestClose}>{t("paymentMethods.dialog.cancel")}</Button>
          <Button type="submit" form="payment-method-form" disabled={submitting || qrIsBusy(qr) || uploadingBank}>
            {t(submitting ? "paymentMethods.dialog.saving" : "paymentMethods.dialog.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={confirmingDiscard} onOpenChange={setConfirmingDiscard}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("paymentMethods.discard.title")}</DialogTitle>
          <DialogDescription>{t("paymentMethods.discard.description")}</DialogDescription></DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("paymentMethods.discard.confirm")}</Button>
          <Button type="button" onClick={() => setConfirmingDiscard(false)}>{t("paymentMethods.discard.keep")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
