import * as SecureStore from "expo-secure-store";
import { readCurrentBranch as readCurrentBranchFrom, type CurrentBranchAccess } from "@mobile/features/branches/application/read-current-branch";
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

/** Where the person is, read fresh: what an action outside «Nueva venta» asks before it starts. */
export const readCurrentBranch = (access: CurrentBranchAccess) => readCurrentBranchFrom(access, {
  readPlaces: workplaces.readNow, readRemembered: selectedBranch.read, forgetRemembered: selectedBranch.forget,
});

/** The account whose places are read; null while nobody is signed in. */
export function useSignedInAccount(): string | null {
  const { state: access } = useAccess();
  return access.status === "ready" ? `${access.user.companyId}:${access.user.id}` : null;
}
