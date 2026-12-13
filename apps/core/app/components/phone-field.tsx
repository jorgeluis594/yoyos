import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { useClientReady } from "@core/app/use-client-ready";
import { Input } from "@core/app/components/ui/input";
import { controlClass } from "@core/app/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { defaultPhoneCountry, joinPhone, phoneCountries, splitPhone } from "@shared/phone";

export type PhoneFieldProps = Readonly<{
  /** Id of the national number input; the field's label points at it. */
  id: string;
  /** The phone in E.164 (`+51977909427`), or "" while empty. Leave it out for an uncontrolled field seeded by `defaultValue`. */
  value?: string;
  defaultValue?: string;
  onChange?: (phone: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  required?: boolean;
  /** The country in the house select with chevron, like the other selects of the seller's forms; without it a native select, which the store-themed checkout keeps. */
  styled?: boolean;
}>;

type Parts = Readonly<{ country: string; text: string }>;
const parts = (phone: string, fallback = defaultPhoneCountry): Parts => {
  const split = splitPhone(phone);
  // A phone that is not E.164 (typed by the seller, imported from a contact) keeps showing its digits under the fallback country.
  return split ? { country: split.country, text: split.national } : { country: fallback, text: phone.trim() };
};

/** Server and browser disagree on country names, so the names only join the options once the client has hydrated. */
function useCountryOptions(language: string) {
  const ready = useClientReady();
  return useMemo(() => {
    if (!ready) return phoneCountries.map(({ iso, dial }) => ({ iso, label: `${iso} +${dial}`, short: `${iso} +${dial}`, name: iso }));
    const names = new Intl.DisplayNames([language], { type: "region" });
    return phoneCountries.map(({ iso, dial }) => ({ iso, label: `${iso} +${dial} · ${names.of(iso) ?? iso}`, short: `${iso} +${dial}`, name: names.of(iso) ?? iso }))
      .sort((a, b) => a.name.localeCompare(b.name, language));
  }, [language, ready]);
}

/** Country selector plus the number in national format; reports the E.164 phone ("" until digits are typed). */
export function PhoneField({ id, value, defaultValue = "", onChange, onBlur, invalid, describedBy, disabled, required, styled }: PhoneFieldProps) {
  const { t, i18n } = useTranslation();
  const options = useCountryOptions(i18n.language);
  const [state, setState] = useState<Parts>(() => parts(value ?? defaultValue));
  // A controlled value changed from outside (a reset, a saved phone): follow it, unless it is what the user just typed.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== undefined && joinPhone(state.country, state.text) !== value) setState(parts(value, state.country));
  }
  const update = (next: Parts) => { setState(next); onChange?.(joinPhone(next.country, next.text)); };
  const type = (text: string) => {
    // Typing «+» and a code works like pasting the whole phone: the code moves to the selector as soon as it is a known one.
    const international = text.trimStart().startsWith("+");
    const split = international ? splitPhone(text) : null;
    update(split ? { country: split.country, text: split.national }
      : { country: state.country, text: (international ? "+" : "") + text.replace(/[^\d\s().-]/g, "") });
  };
  // Inside a Field the trigger would take the field's label («Celular»): it is named by its own hidden label instead.
  const countryLabel = useId();
  const country = styled
    ? <Select items={options.map(option => ({ value: option.iso, label: option.short }))} value={state.country} disabled={disabled}
      onValueChange={iso => { if (typeof iso === "string") update({ country: iso, text: state.text }); }}>
      <span id={countryLabel} hidden>{t("phoneField.country")}</span>
      <SelectTrigger aria-labelledby={countryLabel} className="w-[8.5rem] shrink-0" onBlur={onBlur}><SelectValue /></SelectTrigger>
      <SelectContent className="w-72 max-w-[calc(100vw-2rem)]">{options.map(option => <SelectItem key={option.iso} value={option.iso} label={option.name}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
    : <select data-slot="select" aria-label={t("phoneField.country")} className={cn(controlClass, "w-[8.5rem] shrink-0")} value={state.country} disabled={disabled} onBlur={onBlur}
      onChange={event => update({ country: event.target.value, text: state.text })}>
      {options.map(option => <option key={option.iso} value={option.iso}>{option.iso === state.country ? option.short : option.label}</option>)}
    </select>;
  return <div data-store-part="phone" className="flex min-w-0 gap-2">
    {country}
    <Input id={id} className="min-w-0 flex-1" type="tel" inputMode="tel" autoComplete="tel-national" required={required} disabled={disabled} placeholder={t("phoneField.placeholder")}
      aria-invalid={invalid} aria-describedby={describedBy} value={state.text} onBlur={onBlur} onChange={event => type(event.target.value)} />
  </div>;
}
