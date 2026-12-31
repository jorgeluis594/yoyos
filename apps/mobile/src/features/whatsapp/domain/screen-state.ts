/** The number that receives through the official connection, if any. */
export type NumberConnection =
  | Readonly<{ status: "none" }>
  | Readonly<{ status: "connected" | "cut"; phoneNumber: string }>;

/** The business's official connection as the app knows it. `off`: the business does not have the feature. */
export type ConnectionView =
  | Readonly<{ status: "off" }>
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "error" }>
  | Readonly<{ status: "ready"; connection: NumberConnection }>;

export type WhatsAppScreenState =
  /** The screen of this phone's own link, as without the official connection. */
  | Readonly<{ kind: "link" }>
  | Readonly<{ kind: "loading" | "load_error" }>
  /** An ended link of a number nobody knows: the link screen, warning which number not to link. */
  | Readonly<{ kind: "link_with_hint"; status: "connected" | "cut"; phoneNumber: string }>
  | Readonly<{ kind: "official"; status: "connected" | "cut"; phoneNumber: string }>;

/** What the WhatsApp screen shows: it depends on this phone's own link first, so another number that stopped is never hidden. */
export function whatsAppScreenState(input: Readonly<{
  link: "none" | "otherCompany" | "linked";
  /** The active link's session expired. */
  expired: boolean;
  /** The number of the expired link; null when unknown. */
  linkNumber: string | null;
  connection: ConnectionView;
}>): WhatsAppScreenState {
  const { link, expired, linkNumber, connection } = input;
  if (link === "otherCompany" || (link === "linked" && !expired) || connection.status === "off") return { kind: "link" };
  if (connection.status === "loading") return { kind: "loading" };
  if (connection.status === "error") return { kind: "load_error" };
  if (connection.connection.status === "none") return { kind: "link" };
  const { status, phoneNumber } = connection.connection;
  if (link === "linked" && linkNumber === null) return { kind: "link_with_hint", status, phoneNumber };
  if (link === "linked" && linkNumber !== phoneNumber) return { kind: "link" };
  return { kind: "official", status, phoneNumber };
}
