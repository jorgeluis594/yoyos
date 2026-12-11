// What a connection can be granted. MCP 2/4-4/4 add literals here, one per data category.
export type AssistantScope = "orders:read" | "products:read" | "product_photos:read" | "products:write";

// The required set: a connection missing one of these ends as consent_outdated.
export const assistantScopes: readonly [AssistantScope, ...AssistantScope[]] = ["orders:read", "products:read", "product_photos:read"];

// Permissions the owner chooses on the authorization screen; lacking one never ends a connection.
export const optionalAssistantScopes: readonly AssistantScope[] = ["products:write"];

// Everything a connection row may hold.
export const grantableScopes: readonly [AssistantScope, ...AssistantScope[]] = [...assistantScopes, ...optionalAssistantScopes];

// The OAuth scopes of this authorization server: every grantable scope plus the refresh token that keeps a connection alive after sign-out.
// The token is the ceiling; the connection row decides what a call may use.
export const oauthScopes = [...grantableScopes, "offline_access"] as const;
export type OAuthScope = (typeof oauthScopes)[number];

// Every authorization and registration is normalized to this exact value (see the technical design, section 5.11).
export const grantedOAuthScope: string = oauthScopes.join(" ");
