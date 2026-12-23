import { useCan } from "@mobile/features/users/presentation/use-can";
import ProductManagementScreen from "./product-management-screen";
import ProductReadOnlyScreen from "./product-read-only-screen";

/** A saved product: the form for who may change it, its data to read for everyone else. */
export default function ProductScreen() {
  return useCan("products.manage") ? <ProductManagementScreen /> : <ProductReadOnlyScreen />;
}
