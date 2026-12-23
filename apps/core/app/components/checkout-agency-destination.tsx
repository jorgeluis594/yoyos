import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { chosenAgency, type AgencyChoice, type AgencyChoices } from "@core/app/checkout-agency-choices";
import { splitAgencyAddress } from "@core/app/agency-address";
import { titleCase } from "@core/app/components/zone-entries";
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
  const group = useVisibleRows(choices.level === "none" ? 0 : choices.choices.length, value);
  if (choices.level === "none") return <div role="status" className={`${status} flex flex-col items-start gap-3`}>
    <p>{t("checkoutDelivery.noAgencies", buyerDistrict)}</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={disabled} onClick={onChangeDistrict}>{t("checkoutDelivery.changeDistrict")}</Button>
      {homeOffered && <Button type="button" variant="outline" disabled={disabled} onClick={onSwitchToHome}>{t("checkoutDelivery.switchToHome")}</Button>}
    </div>
  </div>;
  const notice = choices.level === "province" ? "agenciesInProvince" : choices.level === "department" ? "agenciesInDepartment" : null;
  const selected = chosenAgency(choices, value)?.agency.id ?? "";
  return <>
    {notice && <p role="status" className={status}>{t(`checkoutDelivery.${notice}`, buyerDistrict)}</p>}
    <div role="radiogroup" aria-labelledby="delivery-agency-label" className="flex flex-col gap-2">
      <span id="delivery-agency-label" data-slot="label" className="text-sm font-medium">{t("checkoutDelivery.agency")}</span>
      <div ref={group} data-store-part="option-group" data-scrollable={choices.choices.length > visibleRows ? "" : undefined} className="flex flex-col divide-y overflow-hidden rounded-[var(--radius-control)] border border-input data-[scrollable]:overflow-y-auto data-[scrollable]:overscroll-contain">
        {choices.choices.map(choice => <AgencyOption key={choice.agency.id} choice={choice} checked={selected === choice.agency.id} disabled={disabled} onChange={onChange} />)}
      </div>
    </div>
  </>;
}

const visibleRows = 3;
/** Part of the next row left in view under the visible ones, so the list reads as «there is more» without a confusing half row. */
const peek = 28;

/** Caps the agency list at three whole rows plus a peek of the fourth, scrolling inside the group; rows differ in height, so it measures them.
 * The chosen agency is scrolled into view inside the list (never the page) when it is outside it, e.g. a kept agency after the third. */
function useVisibleRows(count: number, selected: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (count <= visibleRows) { element.style.maxHeight = ""; return; }
    const measure = () => {
      const next = element.children[visibleRows] as HTMLElement | undefined;
      const top = next ? next.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop : 0;
      element.style.maxHeight = top > 0 ? `${top + peek}px` : "";
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element.firstElementChild ?? element);
    return () => observer?.disconnect();
  }, [count]);
  useLayoutEffect(() => {
    const element = ref.current;
    const option = element?.querySelector<HTMLElement>("input[name=delivery-agency]:checked")?.closest("label");
    if (!element || !option || count <= visibleRows) return;
    const offset = option.getBoundingClientRect().top - element.getBoundingClientRect().top;
    if (offset < 0 || offset + option.offsetHeight > element.clientHeight) element.scrollTop += offset;
  }, [count, selected]);
  return ref;
}

/** One destination agency: name, street and district, courier, and its own cost on the right; the theme styles it as a delivery option.
 * A cost paid at destination keeps its amount (never «Gratis») with the mark under it; without a price it reads «Se paga en destino». */
function AgencyOption({ choice, checked, disabled, onChange }: Readonly<{ choice: AgencyChoice; checked: boolean; disabled: boolean; onChange: (agencyId: string) => void }>) {
  const { t, i18n } = useTranslation();
  const { agency, price, deliveryPayment } = choice;
  return <label data-store-part="option" className="flex min-h-12 shrink-0 cursor-pointer items-start gap-3 px-4 py-3 transition-colors has-[:checked]:bg-accent has-[:checked]:text-accent-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring">
    <input type="radio" data-slot="radio-group-item" name="delivery-agency" value={agency.id} checked={checked} disabled={disabled} onChange={() => onChange(agency.id)} className="mt-1 size-4 shrink-0 accent-[var(--accent-strong,var(--primary))]" />
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="font-medium break-words">{agency.name}</span>
      <span className="text-sm font-normal break-words">{splitAgencyAddress(agency.address).street} · {titleCase(agency.location.district)}</span>
      <span className="text-sm font-normal text-muted-foreground">{agency.courier.name}</span>
    </span>
    <span className="flex shrink-0 flex-col items-end text-right">
      <span data-store-part="option-cost" className={price === null ? "font-normal text-muted-foreground" : "tabular-nums"}>{price && isDeliveryGiven(price, choice.deliveryCharge, deliveryPayment) ? <FreeDeliveryPrice cost={price} className="justify-end" /> : deliveryAmountText(price, deliveryPayment, t, i18n.language, "checkoutDelivery.free")}</span>
      {price !== null && deliveryPayment === "at_destination" && <span className="text-muted-foreground font-normal"><PaidAtDestinationMark layout="underLabel" /></span>}
    </span>
  </label>;
}
