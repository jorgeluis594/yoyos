// The only number the send proof may write to. It is set when the bundle is built and never committed:
// without it the app has no proof screen. Expo inlines it only for a static `process.env.NAME` access.
export const sendProofPhone: string | null = process.env.EXPO_PUBLIC_SEND_PROOF_PHONE?.replace(/\D/g, "") || null;
