import { applyConfiguredMessageStatus, recordTeamNotice } from "@core/src/features/automatic-replies/composition";
import { providerStatusRecorder } from "@core/src/features/messaging-connection/sending-composition";

/**
 * Joins the two features over what the provider tells later about a message: `messaging-connection` reads it and counts, and
 * `automatic-replies`, which it does not import, applies it to the stored message.
 */
export const recordProviderStatus = providerStatusRecorder(recordTeamNotice, applyConfiguredMessageStatus);
