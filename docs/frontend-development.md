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

A read a page's own loader already answers stays with `useFetcher`: it is that page's data, and the library would need a second server route to answer the same. A page does not ask on open for what its loader already gave. The public store, the buyer checkout and payment page and the account pages outside the private layout use neither the library nor the shared functions, so their bundle does not grow.

`requestJson` and `requestFile` (`apps/core/app/lib/request.ts`) are the only way to ask, inside a `queryFn` or a `mutationFn`; lint refuses `fetch` and either function anywhere else. They validate the body with a Zod schema, stop at a time limit and throw `RequestError` with the status and body. Declare a request in place, or as a plain options object when two screens use it.

```tsx
const register = useQuery({ queryKey: ["cash-register"],
  queryFn: ({ signal }) => requestJson(path, registerStateSchema, { signal }) });
const open = useMutation({ mutationFn: (input: OpenRegister) =>
  requestJson(path, openShiftResponseSchema, jsonBody("POST", input)) });
```

- The library repeats nothing by itself and nothing waits for a connection (`app/lib/query-client.ts`): a late charge or an old cash amount is worse than asking again. The only library repeats are reads whose rule is to repeat: the verification of a charge, the interval of a sale document that waits for the tax authority and the one of a document Yoyos is issuing by itself (every 5 s, at most 12 reads).
- Where a repeat with the same id is how a save is verified or completed (confirming and undoing a review, the voucher after a charge, the trace of the order link), the operation repeats it itself, inside its `mutationFn` or its own function, never as a library retry.
- Leaving a screen drops its data, so price, stock, cash and order state are never shown old. A query that keeps its answer longer says why in place, and stock that was kept is dropped with its page.
- A `POST` that only reads is a query. The seller's delivery quotation also stores rates whose id goes into the order, so it is asked once per method, district and settings version (and again after a stale rate is refused), never by itself; a failed one waits for **Reintentar**.
- A refusal of access is classified by `refusalOf` (`app/lib/access-refusal.ts`). Never say «we do not know if it was saved» for one: it comes before anything is stored.
- A failure that is not a `RequestError` has no usable answer. Each save says which answers mean nothing was saved ([below](#what-counts-as-nothing-was-saved)); the rest are verified.
- Keep the guard against a second press and the id against duplicates in the screen, never in the mutation: its state arrives one render later.
- Verifying is always a read that starts after the save ended. A one-off verification uses `fetchQuery` with a key no other query has, because `fetchQuery` joins a read already in flight.
- What a save does to the screen when it ends (navigating, a notice, closing a dialog) goes in the callbacks passed to `mutate`, which do not run once the component is gone.
- A screen that keeps its list looks at `data` before `isError`: both can be set after a failed re-read. Previous results while searching come from `placeholderData: keepPreviousData`.
- After a save, data the loader owns is read again with `revalidate()` and data a query owns with `refetch`, `invalidateQueries` or `setQueryData`. Never call `revalidate()` after a lost answer on a screen with unsaved work: a loader that fails replaces the screen.
- The cache belongs to one account: the private layout creates one client per company and person, and empties it once its screens are gone. Clearing it under a mounted screen makes that screen ask again without a session.

### What counts as «nothing was saved»

Saying «not saved» for a save that may have happened invites a duplicate, so each kind of save is strict about it. Status `0` means the browser knew it was offline and sent nothing. A refusal of access also means nothing was saved.

| Save | Nothing was saved | Unknown, so it is verified or repeated with the same id |
| --- | --- | --- |
| Charge of the in-store sale | Status `0`, a typed refusal below `500` | Any other, every `5xx` included: the failure may have come after the commit |
| Cash register | Status `0`, a typed error, persistence errors included (core rolled back) | Any other |
| Sale document and sales note | A typed error of core | No answer or an unreadable one, offline included. The voucher after a charge also doubts `PERSISTENCE_UNAVAILABLE` |
| **Es este pago** | Status `0`, a network `TypeError`, a typed refusal below `500` | Time limit, `5xx`, unreadable answer |
| Stock adjustment | Status `0`, a network failure while offline, a typed stock error | An answer without a stock error, network, time limit. Once in doubt, only a verdict about that adjustment ends it |
| Payment methods, team | Status `0`, a typed error, any other status | `502`, `504`, network, time limit, unreadable success |
| Store link | Status `0`, a typed error below `500` | `5xx`, network, time limit, unreadable answer |
| Confirm and undo of a review | Offline before sending, or any status answer (a typed refusal says why) | Network, time limit, unreadable success |

### A loader value and later reads

A screen follows the loader while the data is the page's, and follows its own query once it has to read it again without the page: after a save that does not run the loader, on an interval, or on request. `initialData` only counts when the query is created. When a query starts from the loader and is read again, the newest loader value rules, and a later read rules over it until the loader brings another:

```ts
useEffect(() => {
  void queryClient.cancelQueries({ queryKey, exact: true }).then(() => queryClient.setQueryData(queryKey, loaded));
}, [loaded]);
```

Cancel first, so a read that started before never arrives over the new value, and keep `exact: true`, so longer keys keep reading. A screen that must not follow the loader while it is open starts from it and then only reads by itself. The register of the in-store sale is between the two: it shows the newest loader value until its own first read ends (`isFetched`), and then only its own reads.

