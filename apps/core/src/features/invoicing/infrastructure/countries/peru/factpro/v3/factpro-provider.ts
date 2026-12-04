import type { ReceiptProvider } from "@core/src/features/invoicing/application/receipt-provider";
import { createFactproGateway, type FactproGatewayConfig } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-gateway";
import { createFactproLookup } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-lookup";

/** The Factpro API v3 adapter of the `ReceiptProvider` port: the gateway (`/documentos`, `/empresas`, files) and `/consulta`. */
export function createFactproV3Provider(config: FactproGatewayConfig): ReceiptProvider {
  const gateway = createFactproGateway(config);
  const lookup = createFactproLookup({ baseUrl: config.baseUrl, openToken: config.openToken, log: config.log });
  return { send: gateway.send, lookup, openFile: gateway.openFile, fetchXml: gateway.fetchXml };
}
