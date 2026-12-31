import type { PhoneNumber } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { CompanyId } from "@shared/identity";

/** When a business stopped holding a provider number (`ended`), or since when it is connecting one. */
export type NumberMark = Readonly<{ companyId: CompanyId; kind: "connecting" | "ended"; at: Date }>;

/** The number that receives through the official connection, as the app sees it. */
export type NumberConnection =
  | Readonly<{ status: "none" }>
  | Readonly<{ status: "connected" | "cut"; phoneNumber: PhoneNumber }>;

export type LinkedNumberResult = "free" | "connected_here" | "connected_elsewhere";
