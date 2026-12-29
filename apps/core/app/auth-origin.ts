/**
 * Where a person started before signing in: the invitation email's link or the account deletion page. The origin travels
 * as a fixed flag in our own addresses, never as a redirect address, so it survives registering, verifying the email in
 * another browser, recovering the password and signing in.
 */
const destinations = { invitation: "/invitations", "account-deletion": "/delete-account" } as const;

export type AuthOrigin = keyof typeof destinations;

const isOrigin = (value: string | null): value is AuthOrigin => value !== null && Object.hasOwn(destinations, value);

export function originOf(search: string): AuthOrigin | null {
  const from = new URLSearchParams(search).get("from");
  return isOrigin(from) ? from : null;
}

/** `target` marked as part of the path that started there. */
export const withOrigin = (target: string, origin: AuthOrigin) => `${target}?from=${origin}`;

/** `target` carrying the origin when this page has one. */
export const keepingOrigin = (target: string, search: string) => {
  const origin = originOf(search);
  return origin ? withOrigin(target, origin) : target;
};

/** Where signing in leads. */
export const afterSignIn = (search: string) => {
  const origin = originOf(search);
  return origin ? destinations[origin] : "/dashboard";
};

/** Who came from the invitation email's link reads that there are no invitations; everybody else sees only the company form. */
export const cameFromInvitation = (search: string) => originOf(search) === "invitation";

/** `target` marked as part of the path that started in the email. */
export const fromInvitation = (target: string) => withOrigin(target, "invitation");

/** `/invitations` reached from inside Yoyos, not from the email: with nothing to offer it is the plain company form. */
export const invitationsFromApp = "/invitations?from=app";
export const cameFromApp = (search: string) => new URLSearchParams(search).get("from") === "app";
