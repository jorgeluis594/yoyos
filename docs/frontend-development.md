# Frontend Development

This document records conventions for the core web frontend in `apps/core`.

## Forms

Use React Hook Form to manage form state. Zod defines validation rules, and
`zodResolver` connects the two.

- Initialize forms with `useForm`, a Zod resolver, and explicit `defaultValues`.
- Connect controlled inputs through `Controller`. Compose fields with the existing
  `FieldGroup`, `Field`, `FieldLabel`, and `FieldError` components.
- Display errors next to their fields. Set `data-invalid` on `Field` and
  `aria-invalid` on its input, and associate labels with inputs.
- Use `useFieldArray` for dynamic rows, such as delivery couriers.
- Use `formState.isDirty` to track unsaved changes instead of a separate flag.
  Reset the form after a confirmed successful save; preserve edits on failures
  and background data revalidation.
- Guard leaving a dirty form with the shared `useUnsavedChangesGuard` and `ConfirmDialog`
  (`apps/core/src/shared/presentation`).
- Submit through `handleSubmit`. For tabbed forms, reveal the tab containing an
  invalid field before focusing it.

Reuse shared Zod schemas or their field schemas where their requirements match.
Keep incomplete editable drafts separate from valid domain settings, and adapt
form values to the request contract when their shapes differ.

Client-side validation provides immediate feedback. Keep server-side Zod
validation and domain rules authoritative, including version conflict checks.
Follow [Programming Style](programming-style.md) for JSON boundary validation.

Apply this convention to new forms and when refactoring existing forms.

### Example

```tsx
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";

const schema = z.object({ name: z.string().trim().min(1, "Enter a name.") });
type Values = z.infer<typeof schema>;

function NameForm({ onSave }: { onSave: (values: Values) => Promise<void> }) {
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: "" },
  });

  return (
    <form onSubmit={form.handleSubmit(onSave)}>
      <FieldGroup>
        <Controller
          name="name"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="name">Name</FieldLabel>
              <Input {...field} id="name" aria-invalid={fieldState.invalid} />
              {fieldState.error && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Button type="submit" disabled={form.formState.isSubmitting}>Save</Button>
      </FieldGroup>
    </form>
  );
}
```

## List filters

List pages such as Products and Sales use the shared
[`FilterBar`](../apps/core/app/components/ui/filter-bar.tsx): a GET search form
with a visible label, optional hidden fields that keep the active filters, and an
optional extra action (such as the Sales filters drawer) rendered outside the
form so it does not submit the search. The bar knows nothing about the domain;
filter state, queries and URL construction stay in each route. Labels describe
exactly what the search matches. A list may opt in to `placeholder` (its text
inside the field, with a shorter one on narrow screens, and the same text as
accessible name instead of a visible label) and to `wrapAction`, which moves the
action under the field when both do not fit; Products keeps its visible label.
Drawer filters in use show under the bar as removable labels whose X links name
the filter they remove («Quitar Últimos 7 días»).

## Requests from the browser

A screen of the panel (a page inside the private layout) has two owners for its requests, and one rule to choose:

| Request | Owner | Reason |
| --- | --- | --- |
| Data of a page: its loader and its action, also through `<Form>`, `useSubmit`, `useRevalidator` or `useFetcher` | React Router | The router owns their state, and their answer is not JSON a client can read |
| A JSON or file route | TanStack Query | Loading, error, cancellation, late answers and cache are the library's |

A read a page's own loader already answers stays with `useFetcher` rather than adding a JSON route for it. The public store, the buyer checkout and payment page and the account pages outside the private layout use neither the library nor the shared functions, so their bundle does not grow.

`requestJson` and `requestFile` (`apps/core/app/lib/request.ts`) are the only way to ask, inside a `queryFn` or a `mutationFn`; lint refuses `fetch` and either function anywhere else. They validate the body with a Zod schema, stop at a time limit and throw `RequestError` with the status and body. Declare a request in place, or as a plain options object when two screens use it.

```tsx
const register = useQuery({ queryKey: ["cash-register"],
  queryFn: ({ signal }) => requestJson(path, registerStateSchema, { signal }) });
const open = useMutation({ mutationFn: (input: OpenRegister) =>
  requestJson(path, openShiftResponseSchema, jsonBody("POST", input)) });
```

- The library repeats nothing by itself and nothing waits for a connection (`app/lib/query-client.ts`): a late charge or an old cash amount is worse than asking again.
- A refusal of access is classified by `refusalOf` (`app/lib/access-refusal.ts`). Never say «we do not know if it was saved» for one: it comes before anything is stored.
- A failure that is not a `RequestError` left the browser without a usable answer. Each save says which answers mean nothing was saved; the rest are verified.
- Keep the guard against a second press and the id against duplicates in the screen, never in the mutation: its state arrives one render later.
- Verifying is always a read that starts after the save ended. A one-off verification uses `fetchQuery` with a key no other query has, because `fetchQuery` joins a read already in flight.
- What a save does to the screen when it ends (navigating, a notice, closing a dialog) goes in the callbacks passed to `mutate`, which do not run once the component is gone.
- A screen that keeps its list looks at `data` before `isError`: both can be set after a failed re-read. Previous results while searching come from `placeholderData: keepPreviousData`.
- Never call `revalidate()` after a lost answer on a screen with unsaved work: a loader that fails replaces the screen.

### A loader value and later reads

`initialData` only counts when the query is created. When a query starts from the loader and is read again, the newest loader value rules, and a later read rules over it until the loader brings another:

```ts
useEffect(() => {
  void queryClient.cancelQueries({ queryKey, exact: true }).then(() => queryClient.setQueryData(queryKey, loaded));
}, [loaded]);
```

Cancel first, so a read that started before never arrives over the new value, and keep `exact: true`, so longer keys keep reading. A screen that must not follow the loader while it is open starts from it and then only reads by itself. The register of the in-store sale is between the two: it shows the newest loader value until its own first read ends (`isFetched`), and then only its own reads.

