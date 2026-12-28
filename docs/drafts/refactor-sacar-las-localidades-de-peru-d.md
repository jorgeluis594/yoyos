# Country-independent locations: task definition

**Status:** definition ready to implement. Transcribed from Todoist task `6j73X9v6qF3RPg9V` (founder, 2026-12-26). Technical refactor: nothing changes for the seller or the buyer, so there is no product draft.

## Goal

Peru's locations stop being spread over the code and live in one place, to stop the technical debt. It gathers three earlier tasks on the same subject (web and mobile district selector, and delivery geography).

Starting points: "Country Modules" in `docs/architecture.md` and section 3 of `/home/jorge/yoyos-einv-run/country-agnostic-plan.md`. That inventory dates from early December: redo it on the current code before designing.

## Target

1. Peru's data and rules (departments, provinces, districts, default phone country, time zone and wallets) live in the Peru module, behind a general locations interface.
2. Deliveries, orders, checkout and contracts neither name Peru nor ask for the country. The country is selected in a single point.
3. One district selector pattern, single and multiple, on web and mobile. In the app the search happens in the same control and the district code is not shown.
4. An automatic CI check stops Peru code from entering the general parts again.

## Constraints

- Founder decision (2026-12-04): code only. No table or column is renamed. One time zone per country.
- What travels between the server and the app keeps its shape: installed apps keep working without an update.
- Same stored codes, rates, coverage, texts and accessibility as today.
- The interface has only what the current code needs. No other country is added or simulated.
- The district catalog is not loaded twice on the web or in the app.

## Out of scope

Another country, new region or province data in the order, and invoicing, which already follows this rule.

## Acceptance criteria

- A1. Outside the Peru module there are no Peru names or conditions in domain, application, contracts or components, and CI checks it.
- A2. The checkout, orders and delivery zones tests pass on web and mobile without changing what they expect.
- A3. The pull request says how it was verified that a previously installed app keeps working.
- A4. Every point of "Target" and "Constraints" holds.

## Prior decisions to respect or settle

- Happy Memory `80d25a88`: placement in `shared/countries/<country>/` behind general interfaces, selected in `shared/countries/index.ts`; it says browser code imports nothing from a country module, while `docs/architecture.md` allows a separate composition file without server code. The design settles which holds for the selector.
- Happy Memory `b6172fbe`: the selector consumes country geography configuration; it keeps official codes, search, accessibility and rate invalidation when the destination changes.
- Happy Memory `d64132bb`: `courier-upload-files` uses department/province/district under a temporary exception deferred to this refactor. The design closes it or keeps it explicitly, with the reason.
- Happy Memory `7d12ade9`: the mobile selector was waiting for a founder decision; target 3 is that decision.
- Happy Memory `bfbfed72`: wallets are already behind `shared/wallet-providers.ts`; their location and selection remain.
