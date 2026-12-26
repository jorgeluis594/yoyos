import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isRouteErrorResponse, useFetcher, useLoaderData, useLocation, type ClientLoaderFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { countryCurrencies, type Country } from "@shared/country";
import type { CompanyId, UserId } from "@shared/identity";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { readSaleBranch } from "@core/src/features/branches/presentation/read-sale-branch";
import { useSaleBranch } from "@core/src/features/branches/presentation/sale-branch";
import { sectionRefusalOf } from "@core/app/components/section-refused";
import { refusalOf } from "@core/app/lib/access-refusal";
import { companyPath } from "@core/app/locale";
import { requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { lostResponse } from "@core/app/routes/lost-response";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import { OpenRegisterForm } from "@core/src/features/cash-register/presentation/open-register-form";
import { registerQuery } from "@core/src/features/cash-register/presentation/register-query";
import { usePaymentMethods } from "@core/src/features/orders/presentation/use-payment-methods";
import { InStoreSaleScreen, type OpeningHandlers, type RegisterState } from "@core/src/features/in-store-sales/presentation/in-store-sale-screen";

const noStore = { "Cache-Control": "no-store" };
export const headers = () => noStore;
export const handle = { fullScreen: true };

export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "orders.sell");
  requirePageFeature(context, inStoreSalesFeature);
  const { company, user, permissions, features } = context.get(privateUserContext);
  const access = { companyId: company.id as CompanyId, userId: user.id as UserId, country: company.country };
  const workplace = { companyId: access.companyId, userId: access.userId, permissions, features };
  const saleBranch = await readSaleBranch(workplace, request);
  // The sale reading its options again names the branch on screen, which another tab's choice does not change. It counts only while it is theirs.
  const asked = new URL(request.url).searchParams.get("branch");
  const branchId = saleBranch.kind !== "branches" ? null
    : (asked === null ? saleBranch.chosenId : saleBranch.options.find((option) => option.id === asked)?.id ?? null) as BranchId | null;
  // Without a branch there is no register to read; the screen shows why, or asks which one.
  const placed = saleBranch.kind === "off" || branchId !== null;
  // A branch named that is no longer theirs lists nobody, so the screen keeps the people it had.
  const [found, people, voucherOptions] = await Promise.all([placed ? cashRegister.findOpenShift(branchId, workplace) : null,
    asked !== null && branchId === null ? null : inStoreSales.people(branchId), inStoreSales.voucherOptions(access)]);
  // A failed read is its own state: it is never shown as a closed register.
  const register: RegisterState = !found ? { kind: "closed" } : !found.success ? { kind: "unavailable" } : found.data ? { kind: "open", shiftId: found.data.id } : { kind: "closed" };
  const path = new URL(request.url).pathname;
  const link = (to: string) => companyPath(path, company.country, to);
  return { register, saleBranch, person: { id: user.id, name: user.name }, people: people?.success ? people.data : [],
    voucherOptions: voucherOptions.success ? voucherOptions.data : null, currency: countryCurrencies[company.country as Country],
    canConfigure: permissions.includes("settings.manage"), links: { paymentSettings: link("/settings/payments"), invoicingSettings: link("/settings/invoicing"), orders: link("/orders"),
      home: link("/dashboard"), cashRegister: link("/cash-register") } };
}

/** A redirect of the access guards is the login or the deactivated page; a role or a feature refusal is an error answer. */
function accessRefusedRead(cause: unknown): boolean {
  if (cause instanceof Response) return cause.status >= 300 && cause.status < 400;
  return isRouteErrorResponse(cause) && sectionRefusalOf(cause) !== null;
}

/**
 * The sale reads the people and the voucher options again with `?options=1` through a fetcher: a revalidation would also run the layout's
 * loader, and either failing would replace the screen with an error boundary and lose the sale. A read that got no answer keeps what was
 * there instead, and so does one refused by the session, the role or the feature: following its redirect would take the sale off the screen.
 */
export async function clientLoader({ request, serverLoader }: ClientLoaderFunctionArgs) {
  try { return await serverLoader<typeof loader>(); }
  catch (cause) {
    if (new URL(request.url).searchParams.get("options") !== "1" || !(accessRefusedRead(cause) || lostResponse(cause))) throw cause;
    return { people: [], voucherOptions: null, saleBranch: null };
  }
}

type LoaderData = Awaited<ReturnType<typeof loader>>;

/**
 * The register follows the loader until the sale's own first read of it ends, and then only its own reads. It is read from «Caja»'s route only
 * where the sale asks: that route builds the whole summary of the shift. A failed read is «unavailable» with its reason until another one
 * answers. `reload` answers `true` when the register could be read. Each branch has its own register, read when the sale moves to it.
 */
function useRegister(loaded: RegisterState, loadedBranchId: string | null, branchId: string | null) {
  const register = useQuery({ queryKey: ["in-store-sale", "register", branchId], initialData: branchId === loadedBranchId ? loaded : undefined, enabled: false,
    queryFn: async (context): Promise<RegisterState> => {
      const read = await registerQuery(branchId).queryFn(context);
      return read.status === "open" ? { kind: "open", shiftId: read.shift.id } : { kind: "closed" };
    } });
  const { refetch } = register;
  const shown = useRef({ branchId, loadedBranchId });
  useEffect(() => {
    const before = shown.current;
    if (before.branchId === branchId && before.loadedBranchId === loadedBranchId) return;
    shown.current = { branchId, loadedBranchId };
    // A loader that now answers for another branch's register leaves the one on screen to be read.
    if (branchId !== null && (before.branchId !== branchId || loadedBranchId !== branchId)) void refetch();
  }, [branchId, loadedBranchId, refetch]);
  const reason = register.isError ? refusalOf(register.error) : null;
  const state: RegisterState = register.isError ? { kind: "unavailable", ...(reason ? { reason } : {}) }
    : register.isFetched && register.data ? register.data : branchId === loadedBranchId ? loaded : { kind: "loading" };
  return [state, () => register.refetch().then((read) => !read.isError)] as const;
}

/** The people and the voucher options, read again through a fetcher of their own; a read that failed keeps what was there. */
function useOptions(loaded: Pick<LoaderData, "people" | "voucherOptions" | "saleBranch">) {
  const fetcher = useFetcher<typeof clientLoader>();
  const { pathname } = useLocation();
  const load = useRef(fetcher.load);
  useEffect(() => { load.current = fetcher.load; });
  /** The branch on screen, which every read names. */
  const named = useRef<string | null>(null);
  const reload = useCallback(() => void load.current(`${pathname}?${new URLSearchParams({ options: "1", ...named.current ? { branch: named.current } : {} })}`), [pathname]);
  const name = useCallback((branchId: string | null) => { named.current = branchId; }, []);
  // A failed read replaces the fetcher's data, so the last good one is kept here, field by field.
  const read = fetcher.data;
  const [kept, setKept] = useState<Readonly<{ seen: typeof read; people?: LoaderData["people"]; voucherOptions?: LoaderData["voucherOptions"];
    saleBranch?: LoaderData["saleBranch"] }>>({ seen: undefined });
  // Branches that could not be read this time keep the ones already known.
  if (read !== kept.seen) setKept({ seen: read, people: read?.people.length ? read.people : kept.people, voucherOptions: read?.voucherOptions ?? kept.voucherOptions,
    saleBranch: read?.saleBranch && read.saleBranch.kind !== "unavailable" ? read.saleBranch : kept.saleBranch });
  return [{ people: kept.people ?? loaded.people, voucherOptions: kept.voucherOptions ?? loaded.voucherOptions, saleBranch: kept.saleBranch ?? loaded.saleBranch }, reload, name] as const;
}

export default function InStoreSale() {
  const loaded = useLoaderData<typeof loader>();
  const [{ saleBranch: choice, ...options }, reloadOptions, nameBranch] = useOptions(loaded);
  const { branch, choose } = useSaleBranch(choice);
  const branchId = branch?.id ?? null;
  const loadedBranchId = loaded.saleBranch.kind === "branches" ? loaded.saleBranch.chosenId : null;
  const [register, reloadRegister] = useRegister(loaded.register, loadedBranchId, branchId);
  // The people who can be named «Vendedor» are those of the branch.
  useEffect(() => { nameBranch(branchId); }, [branchId, nameBranch]);
  const move = useCallback((next: string) => { choose(next); nameBranch(next); reloadOptions(); }, [choose, nameBranch, reloadOptions]);
  const openRegisterForm = useCallback((handlers: OpeningHandlers) => <OpenRegisterForm key={branchId ?? "main"} branch={branch} {...handlers} />, [branch, branchId]);
  const methods = usePaymentMethods();
  const queryClient = useQueryClient();
  const reloadMethods = useCallback(() => void queryClient.refetchQueries({ queryKey: ["payment-methods"] }), [queryClient]);
  return <InStoreSaleScreen {...loaded} {...options} saleBranch={{ choice, branch, choose: move }} reloadOptions={reloadOptions} register={register} reloadRegister={reloadRegister}
    openRegisterForm={openRegisterForm} methods={methods} reloadMethods={reloadMethods} />;
}
