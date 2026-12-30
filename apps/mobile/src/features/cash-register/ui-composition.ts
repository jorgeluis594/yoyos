// What other features may use of the register: the form that opens it and the read of its state.
import { cashRegister } from "@mobile/features/cash-register/composition";

export { OpenRegisterForm } from "@mobile/features/cash-register/presentation/open-register-form";
export const readRegister = (branchId: string | null) => cashRegister.readRegister(branchId);
