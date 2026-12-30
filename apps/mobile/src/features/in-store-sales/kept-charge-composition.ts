// Apart from `composition.ts`, so Inicio only loads what says there is a charge to review, not the API client.
import * as SecureStore from "expo-secure-store";
import { createKeptChargeStore } from "@mobile/features/in-store-sales/infrastructure/kept-charge-store";

export const keptCharges = createKeptChargeStore(SecureStore);
