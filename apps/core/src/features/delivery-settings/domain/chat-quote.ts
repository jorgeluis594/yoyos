import type { Money } from "@shared/money";
import type { Locations } from "@shared/locations";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { AgencyChoices, TotaledRate } from "@core/src/features/delivery-settings/domain/agency-choices";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { PickupPoint } from "@core/src/features/delivery-settings/domain/delivery-settings";
import type { QuotationId } from "@core/src/features/delivery-settings/domain/quotation";

/** What delivering an order's products to a district would cost, as the checkout offers it. */
export type ChatQuote = Readonly<{
  quotationId: QuotationId;
  locations: Locations;
  /** Home options in the order of the quotation. */
  home: readonly Extract<TotaledRate, { method: "home" }>[];
  /** Agencies in the checkout's order, each once at its lowest price. */
  agencies: AgencyChoices;
  /** The option of each quoted rate, which an agency choice does not carry. */
  optionOfRate: ReadonlyMap<string, DeliveryOptionId>;
  /** Every option that offers each agency: `agencies` shows it under the cheapest only. */
  optionsOfAgency: ReadonlyMap<string, readonly DeliveryOptionId[]>;
  /** The free delivery each quoted rate was given; a rate that charges has none. */
  freeDeliveryOfRate: ReadonlyMap<string, FreeDeliveryTerms>;
  pickup: Readonly<{ pickupPoint: PickupPoint; total: Money }> | null;
}>;
