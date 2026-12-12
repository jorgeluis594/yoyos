import type { ReactNode } from "react";
import { Form } from "react-router";
import { Search } from "lucide-react";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldLabel } from "@core/app/components/ui/field";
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
};

export function FilterBar({ searchName, searchValue, searchLabel, submitLabel, hiddenFields = [], placeholder, filters, action, wrapAction = false }: FilterBarProps) {
  const searchId = `${searchName}-search`;

  return <div className={`mt-6 flex items-end gap-3 ${wrapAction ? "flex-wrap" : ""}`}>
    <Form method="get" role="search" className={`min-w-0 flex-1 ${wrapAction ? "basis-80" : ""}`}>
      {hiddenFields.map(({ name, value }) => <input key={name} type="hidden" name={name} value={value} />)}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <Field className="min-w-0 flex-1">
        {!placeholder && <FieldLabel htmlFor={searchId}>{searchLabel}</FieldLabel>}
        <div className="relative">
          <Input id={searchId} name={searchName} type="search" defaultValue={searchValue} className="peer min-h-11 pl-12"
            {...(placeholder ? { "aria-label": searchLabel, placeholder: " " } : {})} />
          {placeholder && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 left-12 flex items-center truncate text-muted-foreground peer-[:not(:placeholder-shown)]:hidden">
            <span className="truncate max-sm:hidden">{placeholder.full}</span><span className="truncate sm:hidden">{placeholder.short}</span>
          </span>}
          <Button type="submit" variant="ghost" size="icon-lg" aria-label={submitLabel} className="absolute inset-y-0 left-0 h-full w-11 rounded-r-none">
            <Search aria-hidden="true" />
          </Button>
        </div>
      </Field>
      {filters}
      </div>
    </Form>
    {action}
  </div>;
}
