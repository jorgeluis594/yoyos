import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { AgencyList } from "@core/app/components/agency-list";
import { chosenAgency, type AgencyChoice, type AgencyChoices } from "@core/src/features/delivery-settings/domain/agency-choices";
import { deliveryAmountText, isDeliveryGiven } from "@core/app/delivery-amount";
import { FreeDeliveryPrice } from "@core/app/components/free-delivery-price";
import { PaidAtDestinationMark } from "@core/app/components/paid-at-destination";

const status = "rounded-[var(--radius-control)] bg-muted p-4 text-sm text-muted-foreground";

export function CheckoutAgencyDestination({ choices, buyerDistrict, value, onChange, homeOffered, onChangeDistrict, onSwitchToHome, disabled = false }: Readonly<{
  choices: AgencyChoices; buyerDistrict: Readonly<{ district: string; province: string; department: string }>;
  value: string; onChange: (agencyId: string) => void; homeOffered: boolean;
  onChangeDistrict: () => void; onSwitchToHome: () => void; disabled?: boolean;
}>) {
  const { t } = useTranslation();
  if (choices.level === "none") return <div role="status" className={`${status} flex flex-col items-start gap-3`}>
    <p>{t("checkoutDelivery.noAgencies", buyerDistrict)}</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={disabled} onClick={onChangeDistrict}>{t("checkoutDelivery.changeDistrict")}</Button>
      {homeOffered && <Button type="button" variant="outline" disabled={disabled} onClick={onSwitchToHome}>{t("checkoutDelivery.switchToHome")}</Button>}
    </div>
  </div>;
  const byAgency = new Map(choices.choices.map(choice => [choice.agency.id as string, choice]));
  // Enter in the search of the list must not confirm the checkout around it.
  return <div onKeyDown={event => { if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "search") event.preventDefault(); }}>
    <AgencyList id="delivery-agency" agencies={choices.choices.map(choice => choice.agency)} value={chosenAgency(choices, value)?.agency.id ?? ""} onChange={onChange}
      level={choices.level} buyerDistrict={buyerDistrict} disabled={disabled}
      detail={agency => <AgencyDetail choice={byAgency.get(agency.id)!} />} aside={agency => <AgencyCost choice={byAgency.get(agency.id)!} />} />
  </div>;
}

/** The courier and, when its option dispatches on fixed days, how long it takes. */
function AgencyDetail({ choice }: Readonly<{ choice: AgencyChoice }>) {
  const { t } = useTranslation();
  return <>{choice.agency.courier.name}{choice.dispatch && <span className="block">{t("checkoutDelivery.transit", { count: choice.dispatch.transitDays })}</span>}</>;
}

/** The agency's own cost on the right: a cost paid at destination keeps its amount (never «Gratis») with the mark under it; without a price it reads «Se paga en destino». */
function AgencyCost({ choice }: Readonly<{ choice: AgencyChoice }>) {
  const { t, i18n } = useTranslation();
  const { price, deliveryPayment } = choice;
  return <>
    <span data-store-part="option-cost" className={price === null ? "font-normal text-muted-foreground" : "tabular-nums"}>{price && isDeliveryGiven(price, choice.deliveryCharge, deliveryPayment) ? <FreeDeliveryPrice cost={price} className="justify-end" /> : deliveryAmountText(price, deliveryPayment, t, i18n.language, "checkoutDelivery.free")}</span>
    {price !== null && deliveryPayment === "at_destination" && <span className="text-muted-foreground font-normal"><PaidAtDestinationMark layout="underLabel" /></span>}
  </>;
}
