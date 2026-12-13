import type { ToolModule } from "@core/src/features/assistants/presentation/tool-module";
import type { RegisteredTool } from "@core/src/features/assistants/application/answer-tool-call";
import type { CreateProductToolInput, CreateProductToolOutput } from "@core/src/features/assistants/presentation/tools/create-product-tool";
import type { createEditProductTool } from "@core/src/features/assistants/presentation/tools/edit-product-tool";
import type { EditVariantInput, EditVariantOutput } from "@core/src/features/assistants/presentation/tools/edit-variant-tool";
import { productWritesInstructions, writeAnswerFailureMessage, writeFailureMessage } from "@core/src/features/assistants/presentation/tools/product-writes-texts";

/** The three write tools, already bound to their capabilities by `src/composition/assistant-tools.ts`. */
export type ProductWriteTools = Readonly<{
  createProduct: RegisteredTool<CreateProductToolInput, CreateProductToolOutput>;
  editProduct: ReturnType<typeof createEditProductTool>;
  editVariant: RegisteredTool<EditVariantInput, EditVariantOutput>;
}>;

/** Offered only to a connection that holds the read scopes and `products:write`; a read-only connection keeps the read tools and never sees these. */
export function createProductWritesModule(tools: ProductWriteTools): ToolModule {
  return {
    access: "write", scopes: ["products:read", "product_photos:read", "products:write"], instructions: productWritesInstructions,
    failureMessage: writeFailureMessage, answerFailureMessage: writeAnswerFailureMessage,
    tools: [tools.createProduct, tools.editProduct, tools.editVariant],
  };
}
