import { createWorkplacesApi } from "@mobile/features/branches/infrastructure/workplaces-api";
import { createWorkplacesStore } from "@mobile/features/branches/presentation/workplaces-store";
import { request } from "./auth";

export const workplaces = createWorkplacesStore(createWorkplacesApi(request).read);
