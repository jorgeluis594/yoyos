import * as Crypto from "expo-crypto";
import { createRegisterOperations } from "@mobile/features/cash-register/application/register-operations";
import { createPendingExpenses } from "@mobile/features/cash-register/infrastructure/pending-expenses";
import { createRegisterApi } from "@mobile/features/cash-register/infrastructure/register-api";
import { isOnline } from "@mobile/shared/infrastructure/is-online";
import { request } from "@mobile/composition/auth";

export const cashRegister = createRegisterOperations({
  api: createRegisterApi(request), isOnline, pending: createPendingExpenses(), newId: () => Crypto.randomUUID(),
});
