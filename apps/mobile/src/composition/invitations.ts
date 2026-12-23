import { createInvitationsApi } from "@mobile/features/users/infrastructure/invitations-api";
import { request } from "./auth";

export const invitations = createInvitationsApi(request);
