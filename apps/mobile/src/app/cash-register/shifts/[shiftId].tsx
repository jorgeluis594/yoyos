import ShiftScreen from "@/features/cash-register/presentation/shift-screen";
import { RequirePermission } from "@/features/users/presentation/use-can";

export default function Screen() {
  return <RequirePermission permission="payments.void" fallback="/cash-register"><ShiftScreen /></RequirePermission>;
}
