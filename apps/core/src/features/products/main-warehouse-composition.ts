import { createMainWarehouse } from "@core/src/features/products/application/create-main-warehouse";
import { insertMainWarehouse, newWarehouseId } from "@core/src/features/products/infrastructure/warehouse-repository";

/** Apart from the products composition, which publishes events: branches creates the main places while handling one. */
export const createProductsMainWarehouse = () => createMainWarehouse({ insertMainWarehouse, newWarehouseId });
