import type { ChangeEvent, ReactNode } from "react";
import { Form } from "react-router";
import { Search } from "lucide-react";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";

type FilterBarProps = {
  searchName: string;
  searchValue: string;
  searchLabel: string;
  submitLabel: string;
  hiddenFields?: { name: string; value: string }[];
  /** Shows the search text inside the field instead of a visible label; `short` replaces it on narrow screens. The field keeps `searchLabel` as its accessible name. */
  placeholder?: { full: string; short: string };
  /** Extra controls inside the search form, next to the search field. */
  filters?: ReactNode;
  action?: ReactNode;
  /** Moves `action` under the search field when both do not fit on one line. */
  wrapAction?: boolean;
  /** Makes the field controlled by the caller (`searchValue` is then its current text). The bar neither debounces nor navigates. */
  onSearchChange?: (value: string) => void;
  /** Called on Enter or the search button instead of the GET submit, with the field's text. */
  onSearchSubmit?: (value: string) => void;
  searchMaxLength?: number;
  /** A hint under the field, tied to it with `aria-describedby`. */
  searchHint?: string;
};

export function FilterBar({ searchName, searchValue, searchLabel, submitLabel, hiddenFields = [], placeholder, filters, action, wrapAction = false, onSearchChange, onSearchSubmit, searchMaxLength, searchHint }: FilterBarProps) {
  const searchId = `${searchName}-search`;
  const hintId = `${searchId}-hint`;

  return <div className={`mt-6 flex items-end gap-3 ${wrapAction ? "flex-wrap" : ""}`}>
    <Form method="get" role="search" className={`min-w-0 flex-1 ${wrapAction ? "basis-80" : ""}`}
      onSubmit={onSearchSubmit ? (event) => { event.preventDefault(); onSearchSubmit(searchValue); } : undefined}>
      {hiddenFields.map(({ name, value }) => <input key={name} type="hidden" name={name} value={value} />)}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <Field className="min-w-0 flex-1">
        {!placeholder && <FieldLabel htmlFor={searchId}>{searchLabel}</FieldLabel>}
        <div className="relative">
          <Input id={searchId} name={searchName} type="search" className="peer min-h-11 pl-12" maxLength={searchMaxLength}
            {...(onSearchChange ? { value: searchValue, onChange: (event: ChangeEvent<HTMLInputElement>) => onSearchChange(event.target.value), autoComplete: "off" } : { defaultValue: searchValue })}
            {...(searchHint ? { "aria-describedby": hintId } : {})}
            {...(placeholder ? { "aria-label": searchLabel, placeholder: " " } : {})} />
          {placeholder && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 left-12 flex items-center truncate text-muted-foreground peer-[:not(:placeholder-shown)]:hidden">
            <span className="truncate max-sm:hidden">{placeholder.full}</span><span className="truncate sm:hidden">{placeholder.short}</span>
          </span>}
          <Button type="submit" variant="ghost" size="icon-lg" aria-label={submitLabel} className="absolute inset-y-0 left-0 h-full w-11 rounded-r-none">
            <Search aria-hidden="true" />
          </Button>
        </div>
        {searchHint && <FieldDescription id={hintId}>{searchHint}</FieldDescription>}
      </Field>
      {filters}
      </div>
    </Form>
    {action}
  </div>;
}
