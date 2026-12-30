import ShiftsScreen from "@/features/cash-register/presentation/shifts-screen";
import { RequirePermission } from "@/features/users/presentation/use-can";

export default function Screen() {
  return <RequirePermission permission="payments.void" fallback="/cash-register"><ShiftsScreen /></RequirePermission>;
}
