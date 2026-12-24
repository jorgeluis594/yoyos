import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { authIssuer } from "@core/src/shared/infrastructure/auth";
import { log } from "@core/src/shared/infrastructure/logger";
import { catalogStorefront } from "@core/src/features/catalog";
import { display as defaultDisplay } from "@core/src/features/assistants/presentation/display";
import type { Display } from "@core/src/features/assistants/domain/order-projection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { PhotoLinkPorts, RecordWrite, LockCreate, WriteFailure, WriteTransaction } from "@core/src/features/assistants/application/product-write-ports";
import {
  createProductByAssistant, type CreateAnswerSource, type CreateInvalid, type CreateProductDependencies, type CreateProductInput, type CreateRequest, type CreatedProduct,
} from "@core/src/features/assistants/application/create-product-by-assistant";
import type { CreateProductToolDependencies } from "@core/src/features/assistants/presentation/tools/create-product-tool";
import { createInputFingerprint, deleteExpiredCreateKeys, findCreateKey, saveCreateKey } from "@core/src/features/assistants/infrastructure/create-key-repository";
import { toWriteIssues, type WriteIssueContext } from "@core/src/composition/assistant-write-issues";
import { assistantWriteTransaction, lockCreate, recordWrite } from "@core/src/composition/assistant-write-transaction";
import { photoLinkConfig, photoLinkPorts } from "@core/src/composition/assistant-photo-links";
import { productToolsDependencies } from "@core/src/composition/assistant-product-capabilities";
import { productAssistantCreate } from "@core/src/features/products/product-assistant-create";
import { readStorePlaces, storeStockScope, type ReadStorePlaces } from "@core/src/composition/assistant-places";
import { placesReadFailure } from "@core/src/composition/assistant-branch-filter";
import { initialWarehouse } from "@core/src/features/assistants/domain/places";
import { warehouseRefusalMessage } from "@core/src/features/assistants/presentation/tools/place-texts";
import { notCreated } from "@core/src/features/assistants/presentation/tools/create-product-texts";
import { writeFailureMessage } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import { createProductToolName } from "@core/src/features/assistants/application/create-product-by-assistant";
import type { AssistantStock } from "@core/src/features/products/product-assistant-edit";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { AssistantCreateError, AssistantCreateInput, AssistantCreateRequest, AssistantCreated } from "@core/src/features/products/application/create-for-assistant";
import type { AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import type { ImageId } from "@core/src/features/products/domain/product";
import type { TwinRequest } from "@core/src/features/products/infrastructure/recent-products";

type ReadError = Readonly<{ code: string; message: string }>;

/** What the capability needs of products, catalog and the write framework; the real bindings are below, tests bind fakes. */
export type CreateProductCapabilityPorts = Readonly<{
  create: (input: AssistantCreateInput, userId: AssistantAccess["userId"], stock: AssistantStock) => Promise<Result<AssistantCreated, AssistantCreateError>>;
  /** The store's branches and warehouses, read once per call and before anything is written. */
  readPlaces: ReadStorePlaces;
  precheck: (request: AssistantCreateRequest) => Promise<Result<readonly AssistantWriteIssue[], ProductReadError>>;
  findRecentTwin: (request: TwinRequest, since: Date) => Promise<Result<Readonly<{ productId: string; productName: string }> | null, ProductReadError>>;
  describe: (companyId: AssistantAccess["companyId"]) => Promise<Result<Readonly<{ currency: string }>, ReadError>>;
  readProduct: (productId: string, access: AssistantAccess) => Promise<Result<CreateAnswerSource | null, ReadError>>;
  photos: PhotoLinkPorts;
  transaction: WriteTransaction;
  recordWrite: RecordWrite;
  lockCreate: LockCreate;
  keys: Pick<CreateProductDependencies, "findCreateKey" | "saveCreateKey" | "deleteExpiredKeys">;
  display: Display;
  appLink: (productId: string) => string;
  clock: () => Date;
  newId: () => string;
  importDeadlineMs: number;
}>;

const unavailable: WriteFailure = { code: "PERSISTENCE_UNAVAILABLE", message: "The change could not be saved" };

/** The words the issue lines need from what the agent sent: variant labels, raw prices and SKUs by position. */
function issueContext(request: CreateRequest, currency: string, display: Display): WriteIssueContext {
  const variantAt = (index: number | undefined) => (index === undefined ? undefined : request.variants[index]);
  return {
    currency, display, variantCount: request.variants.length,
    variantLabelOf: (index) => { const values = variantAt(index)?.values ?? []; return values.length === 0 ? null : values.join(" / "); },
    rawAmountOf: (issue) => {
      const variant = variantAt(issue.variantIndex);
      const value = issue.field === "purchasePrice" ? variant?.purchasePrice : issue.field === "salePrice" ? variant?.price : undefined;
      return value === undefined || value === null ? undefined : String(value);
    },
    skuOf: (issue) => variantAt(issue.variantIndex)?.sku,
  };
}

export function createCreateProductCapabilities(ports: CreateProductCapabilityPorts): CreateProductToolDependencies {
  const productsRequest = (request: CreateRequest, currency: string): AssistantCreateRequest => ({ ...request, currency: currency as Currency });

  const dependenciesFor = (stock: AssistantStock): CreateProductDependencies => ({
    photos: ports.photos, transaction: ports.transaction, recordWrite: ports.recordWrite, lockCreate: ports.lockCreate, ...ports.keys,
    async storeCurrency(companyId) {
      const described = await ports.describe(companyId);
      return described.success ? ok(described.data.currency) : err(unavailable);
    },
    async findRecentTwin(_companyId, request, since) {
      const twin = await ports.findRecentTwin(request, since);
      if (!twin.success) return err(unavailable);
      return ok(twin.data ? { productId: twin.data.productId, productName: twin.data.productName } : null);
    },
    async precheckCreate(_companyId, request, currency) {
      const issues = await ports.precheck(productsRequest(request, currency));
      return issues.success ? ok(toWriteIssues(issues.data, issueContext(request, currency, ports.display))) : err(unavailable);
    },
    async createProduct(request, photos, currency, userId): Promise<Result<CreatedProduct, CreateInvalid | WriteFailure>> {
      const created = await ports.create({ ...productsRequest(request, currency), photoIds: photos.map((photo) => photo.imageId as ImageId) }, userId, stock);
      if (created.success) {
        const { product, categories } = created.data;
        return ok({ productId: product.id, audit: { name: product.name, variantCount: product.variants.length, categories, hidden: product.hidden, photoIds: [...product.photoIds] } });
      }
      if (created.error.code === "ASSISTANT_INVALID") {
        return err({ code: "INVALID_INPUT", message: "The input breaks product rules", photos: [], issues: toWriteIssues(created.error.issues, issueContext(request, currency, ports.display)) });
      }
      log.error({ event: "assistant_product_create_failed", errorCode: created.error.code }, "assistant_product_create_failed");
      return err(unavailable);
    },
    async readCreated(access, productId) {
      const read = await ports.readProduct(productId, access);
      return read.success ? ok(read.data) : err(unavailable);
    },
    fingerprint: createInputFingerprint, clock: ports.clock, newId: ports.newId, importDeadlineMs: ports.importDeadlineMs,
  });

  async function create(input: CreateProductInput, access: AssistantAccess) {
    const places = await ports.readPlaces(access.companyId);
    if (!places.success) return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: placesReadFailure(createProductToolName, access, places.error.code, writeFailureMessage).message ?? writeFailureMessage });
    const found = initialWarehouse(input.warehouse, places.data);
    if (!found.ok) {
      log.info({ event: "assistant_product_write_rejected", companyId: access.companyId, connectionId: access.connectionId, tool: createProductToolName, errorCode: "INVALID_INPUT",
        reasons: [`warehouse_${found.refusal.kind}`], issueCount: 1, refusedLinks: 0, orphanedImages: 0 }, "assistant_product_write_rejected");
      return err({ code: "INVALID_WAREHOUSE" as const, message: warehouseRefusalMessage(found.refusal, notCreated) });
    }
    const stock: AssistantStock = { warehouseId: found.place.id as WarehouseId, scope: storeStockScope(places.data) };
    const created = await createProductByAssistant(input, access, dependenciesFor(stock));
    // Said only for what this call wrote: a replay created nothing, and a product without stock is in no warehouse.
    if (!created.success || created.data.replayed || !places.data.enabled || !input.variants.some((variant) => variant.stock > 0)) return created;
    return ok({ ...created.data, warehouse: { name: found.place.name, mainBranch: input.warehouse === undefined } });
  }

  return {
    // Every port runs in the store of the call: the photo ports and the products operations read the company from the context.
    create: (input: CreateProductInput, access: AssistantAccess) => withTenantIsolation(access.companyId, () => create(input, access)),
    appLink: ports.appLink,
  };
}

/** The real bindings; the integration tests spread them and replace one port. */
export const createProductCapabilityPorts: CreateProductCapabilityPorts = {
  create: (input, userId, stock) => productAssistantCreate.create(input, userId, stock),
  readPlaces: readStorePlaces,
  precheck: (request) => productAssistantCreate.precheck(request),
  findRecentTwin: (request, since) => productAssistantCreate.findRecentTwin(request, since),
  describe: (companyId) => catalogStorefront.describe(companyId),
  async readProduct(productId, access) {
    const found = await productToolsDependencies.find({ by: "id", id: productId }, access);
    if (!found.success) return err({ code: found.error.code, message: found.error.message });
    return ok(found.data.product === null ? null : { product: found.data.product, storefront: found.data.storefront });
  },
  photos: photoLinkPorts, transaction: assistantWriteTransaction, recordWrite, lockCreate,
  keys: { findCreateKey: (_companyId, connectionId, key, since) => findCreateKey(connectionId, key, since), saveCreateKey, deleteExpiredKeys: deleteExpiredCreateKeys },
  display: defaultDisplay, appLink: (productId) => `${authIssuer}/products/${productId}`,
  clock: () => new Date(), newId: randomUUID, importDeadlineMs: photoLinkConfig.importDeadlineMs,
};

export const createProductToolDependencies: CreateProductToolDependencies = createCreateProductCapabilities(createProductCapabilityPorts);
