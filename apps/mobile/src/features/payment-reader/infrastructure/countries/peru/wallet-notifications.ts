import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { WalletProvider } from "@shared/wallet-providers";
import type {
  CapturedNotification,
  ReadPayment,
  ReadPaymentParseError,
  WalletNotificationRules,
} from "@mobile/features/payment-reader/domain/read-payment";

/** Published package names of Yape and of the BCP, Interbank and BBVA apps (Plin); verify on a device before release. */
const yapePackage = "com.bcp.innovacxion.yapeapp";
const interbankPackage = "pe.com.interbank.mobilebanking";
const plinPackages = ["com.bcp.bank.bcp", interbankPackage, "pe.com.bbva.net"] as const;

/** `title`, when present, must equal the notification title (compared after NFC and trimming). */
type Pattern = Readonly<{ provider: WalletProvider; packages: readonly string[]; title?: string; regex: RegExp }>;

// One pattern per known text. Yape and Interbank's Plin are the real notifications; the other Plin text is provisional until re-recorded.
const patterns: readonly Pattern[] = [
  {
    provider: "yape",
    packages: [yapePackage],
    title: "Confirmación de Pago",
    // The real text has no code and no trailing period; a greedy amount group would swallow one.
    regex: /^Yape! (?<sender>.+?) te envió un pago por S\/\s?(?<amount>[\d.,]+)$/u,
  },
  {
    provider: "plin",
    packages: [interbankPackage],
    title: "Interbank",
    // Interbank cuts long sender names without marking the cut.
    regex: /^(?<sender>.+?) te plineó S\/\s?(?<amount>[\d.,]+)$/u,
  },
  {
    provider: "plin",
    packages: plinPackages,
    regex: /^Plin: Recibiste S\/\s?(?<amount>[\d.,]+) de (?<sender>.+?)\.?\s*$/u,
  },
];

const maxSenderLength = 120;
const maxCodeLength = 12;

const fail = (code: ReadPaymentParseError["code"], message: string): Result<never, ReadPaymentParseError> =>
  err({ code, message });

function parseAmount(raw: string): number | null {
  // A comma is only a thousands separator; a comma as decimal mark must not read as x100.
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(raw)) return null;
  const value = Number(raw.replace(/,/g, ""));
  return value > 0 ? value : null;
}

function parse(notification: CapturedNotification): Result<ReadPayment | null, ReadPaymentParseError> {
  const text = notification.text.normalize("NFC").replace(/\s+/g, " ").trim();
  const title = notification.title.normalize("NFC").trim();
  for (const pattern of patterns) {
    if (!pattern.packages.includes(notification.packageName)) continue;
    if (pattern.title !== undefined && pattern.title !== title) continue;
    const groups = pattern.regex.exec(text)?.groups;
    if (!groups) continue;
    const amount = parseAmount(groups.amount ?? "");
    if (amount === null) return fail("INVALID_AMOUNT", "The notification amount is not a positive amount with at most two decimals");
    const senderName = (groups.sender ?? "").trim();
    if (senderName.length === 0 || senderName.length > maxSenderLength) return fail("INVALID_SENDER", "The sender name is empty or too long");
    const code = groups.code ?? null;
    if (code !== null && code.length > maxCodeLength) return fail("INVALID_CODE", "The code is longer than core accepts");
    return ok({
      id: notification.id,
      provider: pattern.provider,
      amount: { amount, currency: "PEN" },
      senderName,
      code,
      occurredAt: new Date(notification.postedAt),
    });
  }
  return ok(null);
}

export const peruWalletNotifications: WalletNotificationRules = {
  packages: [yapePackage, ...plinPackages],
  parse,
};
