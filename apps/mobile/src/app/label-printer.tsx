import { StorePrinterScreen } from "@mobile/features/printing/presentation/store-printer-screen";
import { RequirePermission } from "@mobile/features/users/presentation/use-can";

export default function LabelPrinterRoute() {
  return <RequirePermission permission="orders.dispatch" fallback="/"><StorePrinterScreen /></RequirePermission>;
}
