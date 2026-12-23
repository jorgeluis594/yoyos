/**
 * Who came from the invitation email's link reads that there are no invitations; everybody else sees only the company
 * form. The origin travels as a fixed flag in our own addresses, never as a redirect address, so it survives
 * registering, verifying the email in another browser and signing in.
 */
const fromEmail = "from=invitation";

export const cameFromInvitation = (search: string) => new URLSearchParams(search).get("from") === "invitation";

/** `target` marked as part of the path that started in the email. */
export const fromInvitation = (target: string) => `${target}?${fromEmail}`;

/** `target` carrying the origin when this page has it. */
export const keepingOrigin = (target: string, search: string) => cameFromInvitation(search) ? fromInvitation(target) : target;

/** `/invitations` reached from inside Yoyos, not from the email: with nothing to offer it is the plain company form. */
export const invitationsFromApp = "/invitations?from=app";
export const cameFromApp = (search: string) => new URLSearchParams(search).get("from") === "app";
