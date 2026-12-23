import { useCallback, useEffect, useRef, useState } from "react";
import { isRouteErrorResponse, useFetcher, useLoaderData, useLocation, type ClientLoaderFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { countryCurrencies, type Country } from "@shared/country";
import type { CompanyId, UserId } from "@shared/identity";
import { sectionRefusalOf } from "@core/app/components/section-refused";
import type { AccessRefusal } from "@core/app/lib/private-fetch";
import { companyPath } from "@core/app/locale";
import { requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { lostResponse } from "@core/app/routes/lost-response";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import { OpenRegisterForm } from "@core/src/features/cash-register/presentation/open-register-form";
import { readPaymentMethods } from "@core/src/features/orders/presentation/use-payment-methods";
import { InStoreSaleScreen, type OpeningHandlers, type RegisterState } from "@core/src/features/in-store-sales/presentation/in-store-sale-screen";

const noStore = { "Cache-Control": "no-store" };
export const headers = () => noStore;

export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "orders.sell");
  requirePageFeature(context, inStoreSalesFeature);
  const { company, user, permissions } = context.get(privateUserContext);
  const access = { companyId: company.id as CompanyId, userId: user.id as UserId, country: company.country };
  const [found, people, voucherOptions] = await Promise.all([cashRegister.findOpenShift(), inStoreSales.people(), inStoreSales.voucherOptions(access)]);
  // A failed read is its own state: it is never shown as a closed register.
  const register: RegisterState = !found.success ? { kind: "unavailable" } : found.data ? { kind: "open", shiftId: found.data.id } : { kind: "closed" };
  const path = new URL(request.url).pathname;
  const link = (to: string) => companyPath(path, company.country, to);
  return { register, person: { id: user.id, name: user.name }, people: people.success ? people.data : [],
    voucherOptions: voucherOptions.success ? voucherOptions.data : null, currency: countryCurrencies[company.country as Country],
    canConfigure: permissions.includes("settings.manage"), links: { paymentSettings: link("/settings/payments"), invoicingSettings: link("/settings/invoicing"), orders: link("/orders") } };
}

/** A redirect of the access guards is the login or the deactivated page; a role or a feature refusal is an error answer. */
function accessRefusedRead(cause: unknown): AccessRefusal | null {
  if (cause instanceof Response) {
    if (cause.status < 300 || cause.status >= 400) return null;
    return cause.headers.get("Location")?.endsWith("/login") ? "signed_out" : "forbidden";
  }
  const refusal = isRouteErrorResponse(cause) ? sectionRefusalOf(cause) : null;
  return refusal === "section_forbidden" ? "forbidden" : refusal;
}

/**
 * The sale reads the register again with `?register=1` through a fetcher: a revalidation would also run the layout's loader, and either
 * failing would replace the screen with an error boundary and lose the sale. A read that got no answer is an unread register instead,
 * and so is one refused by the session, the role or the feature: following its redirect would take the sale off the screen.
 */
export async function clientLoader({ request, serverLoader }: ClientLoaderFunctionArgs) {
  try { return await serverLoader<typeof loader>(); }
  catch (cause) {
    const query = new URL(request.url).searchParams;
    if (query.get("register") !== "1" && query.get("options") !== "1") throw cause;
    const reason = accessRefusedRead(cause);
    if (!reason && !lostResponse(cause)) throw cause;
    return { register: { kind: "unavailable", ...(reason ? { reason } : {}) } as RegisterState, people: [], voucherOptions: null };
  }
}

type LoaderData = Awaited<ReturnType<typeof loader>>;

/** `reload` answers `true` when the register could be read. */
function useRegister(loaded: RegisterState) {
  const fetcher = useFetcher<typeof clientLoader>();
  const { pathname } = useLocation();
  // Settled when the answer arrives: right after `load` resolves, `data` can still be the previous one.
  const waiting = useRef<((read: boolean) => void)[]>([]);
  useEffect(() => {
    if (!fetcher.data) return;
    const read = fetcher.data.register.kind !== "unavailable";
    waiting.current.splice(0).forEach((resolve) => resolve(read));
  }, [fetcher.data]);
  const reload = () => new Promise<boolean>((resolve) => {
    waiting.current.push(resolve);
    void fetcher.load(`${pathname}?register=1`);
  });
  return [fetcher.data?.register ?? loaded, reload] as const;
}

/** The people and the voucher options, read again through a fetcher of their own; a read that failed keeps what was there. */
function useOptions(loaded: Pick<LoaderData, "people" | "voucherOptions">) {
  const fetcher = useFetcher<typeof clientLoader>();
  const { pathname } = useLocation();
  const load = useRef(fetcher.load);
  useEffect(() => { load.current = fetcher.load; });
  const reload = useCallback(() => void load.current(`${pathname}?options=1`), [pathname]);
  // A failed read replaces the fetcher's data, so the last good one is kept here, field by field.
  const read = fetcher.data;
  const [kept, setKept] = useState<Readonly<{ seen: typeof read; people?: LoaderData["people"]; voucherOptions?: LoaderData["voucherOptions"] }>>({ seen: undefined });
  if (read !== kept.seen) setKept({ seen: read, people: read?.people.length ? read.people : kept.people, voucherOptions: read?.voucherOptions ?? kept.voucherOptions });
  return [{ people: kept.people ?? loaded.people, voucherOptions: kept.voucherOptions ?? loaded.voucherOptions }, reload] as const;
}

const openRegisterForm = (handlers: OpeningHandlers) => <OpenRegisterForm {...handlers} />;
const readMethods = () => readPaymentMethods();

export default function InStoreSale() {
  const loaded = useLoaderData<typeof loader>();
  const [register, reloadRegister] = useRegister(loaded.register);
  const [options, reloadOptions] = useOptions(loaded);
  return <InStoreSaleScreen {...loaded} {...options} reloadOptions={reloadOptions} register={register} reloadRegister={reloadRegister} openRegisterForm={openRegisterForm} readPaymentMethods={readMethods} />;
}
