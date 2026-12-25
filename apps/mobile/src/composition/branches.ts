import * as SecureStore from "expo-secure-store";
import { createSelectedBranchStore } from "@mobile/features/branches/infrastructure/selected-branch";
import { createWorkplacesApi } from "@mobile/features/branches/infrastructure/workplaces-api";
import { createWorkplacesStore } from "@mobile/features/branches/presentation/workplaces-store";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { request } from "./auth";
import { bindWorkplaces } from "./workplaces-session";

export const workplaces = createWorkplacesStore(createWorkplacesApi(request).read);
bindWorkplaces(workplaces.clear);

/** The branch each account sells in, remembered on this phone. */
export const selectedBranch = createSelectedBranchStore(SecureStore);

/** The account whose places are read; null while nobody is signed in. */
export function useSignedInAccount(): string | null {
  const { state: access } = useAccess();
  return access.status === "ready" ? `${access.user.companyId}:${access.user.id}` : null;
}
