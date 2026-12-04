import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { checkPaymentQr, savePaymentSettings } from "@core/src/features/companies/application/payment-settings";
import type { CompanyId, CompanyPaymentSettings, ImageId } from "@core/src/features/companies/domain/payment-settings";

const company = "00000000-0000-4000-8000-0000000000c1" as CompanyId;
const walletImage = "00000000-0000-4000-8000-000000000001" as ImageId;
const otherImage = "00000000-0000-4000-8000-000000000002" as ImageId;
const bankImage = "00000000-0000-4000-8000-000000000003" as ImageId;
const walletInput = { method: "digital_wallet", provider: "Yape", holder: "Ana", imageId: walletImage };
const bankInput = { method: "bank_transfer", bank: "BCP", holder: "Ana", accountNumber: "00123", cci: null, imageId: null };
const verified: CompanyPaymentSettings = { method: "digital_wallet", provider: "Yape", holder: "Ana", qr: { status: "verified", imageId: walletImage } };
const bankStored = bankInput as CompanyPaymentSettings;

function dependencies(overrides: Record<string, unknown> = {}) {
  return {
    load: vi.fn(async () => ok<readonly CompanyPaymentSettings[]>([])),
    save: vi.fn(async () => ok(null)),
    imageAvailable: vi.fn(async () => ok(true)),
    detectQrCode: vi.fn(async () => ok<"qr_found" | "no_qr">("qr_found")),
    ...overrides,
  } as never as Parameters<typeof savePaymentSettings>[2] & { load: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn>; imageAvailable: ReturnType<typeof vi.fn>; detectQrCode: ReturnType<typeof vi.fn> };
}

describe("saving payment settings", () => {
  test("refuses an invalid payload with the exact error and reads nothing", async () => {
    const deps = dependencies();
    expect(await savePaymentSettings(company, [{ ...walletInput, holder: " " }], deps)).toEqual({ success: false, error: { code: "INVALID_PAYMENT_SETTINGS", message: "Invalid payment settings" } });
    expect(deps.load).not.toHaveBeenCalled();
  });

  test("checks the image of every setting that has one, wallet and bank alike, and refuses a missing image", async () => {
    const deps = dependencies();
    await savePaymentSettings(company, [walletInput, { ...bankInput, imageId: bankImage }], deps);
    expect(deps.imageAvailable.mock.calls.map(([, image]) => image)).toEqual([walletImage, bankImage]);
    const onlyBank = dependencies();
    await savePaymentSettings(company, [bankInput], onlyBank);
    expect(onlyBank.imageAvailable).not.toHaveBeenCalled();
    const missing = dependencies({ imageAvailable: vi.fn(async () => ok(false)) });
    expect(await savePaymentSettings(company, [walletInput], missing)).toEqual({ success: false, error: { code: "INVALID_IMAGE", message: "Payment image is unavailable" } });
    expect(missing.save).not.toHaveBeenCalled();
  });

  test("propagates storage failures from the image check, the current settings and the final save", async () => {
    const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "down" };
    expect(await savePaymentSettings(company, [walletInput], dependencies({ imageAvailable: vi.fn(async () => err(unavailable)) }))).toEqual({ success: false, error: unavailable });
    const noLoad = dependencies({ load: vi.fn(async () => err(unavailable)) });
    expect(await savePaymentSettings(company, [bankInput], noLoad)).toEqual({ success: false, error: unavailable });
    expect(noLoad.save).not.toHaveBeenCalled();
    expect(await savePaymentSettings(company, [bankInput], dependencies({ save: vi.fn(async () => err(unavailable)) }))).toEqual({ success: false, error: unavailable });
  });

  test("reads the QR once for a new wallet image, refuses an image without QR and passes check failures on", async () => {
    const deps = dependencies();
    expect(await savePaymentSettings(company, [walletInput, bankInput], deps)).toEqual({ success: true, data: [verified, bankInput] });
    expect(deps.detectQrCode).toHaveBeenCalledWith(walletImage, { companyId: company, stage: "save" });
    expect(deps.save).toHaveBeenCalledWith(company, [verified, bankInput]);
    const noQr = dependencies({ detectQrCode: vi.fn(async () => ok("no_qr")) });
    expect(await savePaymentSettings(company, [walletInput], noQr)).toEqual({ success: false, error: { code: "INVALID_PAYMENT_QR", message: "Image does not hold a QR code" } });
    expect(noQr.save).not.toHaveBeenCalled();
    const busy = dependencies({ detectQrCode: vi.fn(async () => err({ code: "QR_CHECK_UNAVAILABLE", message: "QR check is unavailable" })) });
    expect(await savePaymentSettings(company, [walletInput], busy)).toEqual({ success: false, error: { code: "QR_CHECK_UNAVAILABLE", message: "QR check is unavailable" } });
  });

  test("does not read the QR again for the wallet image already verified, but does for a new image or an unchecked wallet", async () => {
    const same = dependencies({ load: vi.fn(async () => ok([bankStored, verified])) });
    expect(await savePaymentSettings(company, [walletInput], same)).toMatchObject({ success: true });
    expect(same.detectQrCode).not.toHaveBeenCalled();
    const changed = dependencies({ load: vi.fn(async () => ok([verified])) });
    await savePaymentSettings(company, [{ ...walletInput, imageId: otherImage }], changed);
    expect(changed.detectQrCode).toHaveBeenCalledWith(otherImage, { companyId: company, stage: "save" });
    const unchecked = dependencies({ load: vi.fn(async () => ok([{ ...verified, qr: { status: "unchecked", imageId: walletImage } } as CompanyPaymentSettings])) });
    await savePaymentSettings(company, [walletInput], unchecked);
    expect(unchecked.detectQrCode).toHaveBeenCalledOnce();
    const afterBank = dependencies({ load: vi.fn(async () => ok([bankStored])) });
    await savePaymentSettings(company, [walletInput], afterBank);
    expect(afterBank.detectQrCode).toHaveBeenCalledOnce();
  });
});

describe("checking a chosen QR image", () => {
  test("answers verified or not a QR, and reports an unavailable image or reader", async () => {
    expect(await checkPaymentQr(company, { imageId: walletImage }, dependencies())).toEqual({ success: true, data: "verified" });
    expect(await checkPaymentQr(company, { imageId: walletImage }, dependencies({ detectQrCode: vi.fn(async () => ok("no_qr")) }))).toEqual({ success: true, data: "not_a_qr" });
    expect(await checkPaymentQr(company, { imageId: walletImage }, dependencies({ imageAvailable: vi.fn(async () => ok(false)) })))
      .toEqual({ success: false, error: { code: "INVALID_IMAGE", message: "Payment image is unavailable" } });
    const deps = dependencies({ detectQrCode: vi.fn(async () => err({ code: "QR_CHECK_UNAVAILABLE", message: "QR check is unavailable" })) });
    expect(await checkPaymentQr(company, { imageId: walletImage }, deps)).toEqual({ success: false, error: { code: "QR_CHECK_UNAVAILABLE", message: "QR check is unavailable" } });
    expect(deps.detectQrCode).toHaveBeenCalledWith(walletImage, { companyId: company, stage: "choose" });
  });
});
