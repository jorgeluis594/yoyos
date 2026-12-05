/**
 * The sealed connect request travels in this cookie. `Path=/` is required: the action that sets it answers on `/<locale>/social-publications`
 * and the callback is `/tiktok/callback`, so the default path would not cover the callback. The callback always clears it, with the same path.
 */
export const connectRequestCookieName = "social_connect_request";

const secure = () => (process.env.NODE_ENV === "development" ? "" : "; Secure");

export function connectRequestCookie(value: string, maxAgeSeconds: number): string {
  return `${connectRequestCookieName}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure()}`;
}

export function clearedConnectRequestCookie(): string {
  return `${connectRequestCookieName}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure()}`;
}

/** The request cookie's value, or `null` when the header has none. */
export function readConnectRequestCookie(header: string | null): string | null {
  for (const part of (header ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === connectRequestCookieName) return value.join("=") || null;
  }
  return null;
}
