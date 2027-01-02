import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, ChevronRight, House, LogOut, Menu, Moon, Megaphone, ShoppingBag, Sun, Users, ReceiptText, Truck, CreditCard, Palette, Store, Bot, UsersRound, BadgePercent, ScanBarcode, Banknote, Warehouse, MessageCircle, MessageSquareReply, PackageCheck } from "lucide-react";
import { Link, Outlet, useLoaderData, useLocation, useMatches, useNavigate, useSearchParams, type LoaderFunctionArgs } from "react-router";
import { cn } from "@core/app/lib/utils";
import { BrandLogo } from "@core/app/components/brand-logo";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { PageContainer } from "@core/app/components/ui/page-container";
import { Sheet, SheetContent, SheetTrigger } from "@core/app/components/ui/sheet";
import { TextLink } from "@core/app/components/ui/text-link";
import { SuccessToast } from "@core/app/components/ui/toast";
import { deniedParam } from "@core/app/lib/access-refusal";
import { createQueryClient } from "@core/app/lib/query-client";
import { QueryClientProvider } from "@tanstack/react-query";
import type { Permission } from "@core/src/features/users";
import { privateUserContext } from "@core/app/private-user-context";
import { authClient } from "@core/src/shared/infrastructure/auth-client";
import { companyPath, localizedPath } from "@core/app/locale";
import { invoicingCountryOf } from "@core/src/features/invoicing/composition";
import { automaticRepliesFeature, branchesFeature, inStoreSalesFeature, messagingConnectionFeature } from "@core/src/features/business-features/domain/feature";
import { LinkQrDialog } from "@core/src/features/whatsapp-link/link-qr-dialog";
import { PageTitle } from "@core/app/components/page-title";
import { listReturnPath } from "@core/src/shared/presentation/list-return";

export { middleware } from "@core/app/private-access";

export function loader({ context, request }: LoaderFunctionArgs) {
  const { company, user, permissions, features } = context.get(privateUserContext);
  return { account: `${company.id}:${user.id}`, permissions, sellsInStore: features.includes(inStoreSalesFeature) && permissions.includes("orders.sell"), managesBranches: features.includes(branchesFeature) && permissions.includes("branches.manage"), answersByItself: features.includes(automaticRepliesFeature) && permissions.includes("settings.manage"), connectsMessaging: features.includes(messagingConnectionFeature) && permissions.includes("settings.manage"), company: company.name, home: companyPath(new URL(request.url).pathname, company.country, "/dashboard"), name: user.name, invoicing: invoicingCountryOf(company.country) !== null };
}

function Navigation({ permissions, answersByItself, repliesPath, connectsMessaging, messagingPath, managesBranches, branchesPath, sellsInStore, inStorePath, registerPath, name, home, productPath, orderPath, discountsPath, customersPath, publicationsPath, settingsPath, paymentPath, invoicingPath, appearancePath, catalogPath, closingPath, teamPath, assistantsPath, invoicing, active, dark, pending, error, onTheme, onSignOut, onNavigate }: {
  permissions: readonly Permission[];
  answersByItself: boolean;
  repliesPath: string;
  connectsMessaging: boolean;
  messagingPath: string;
  managesBranches: boolean;
  branchesPath: string;
  sellsInStore: boolean;
  inStorePath: string;
  registerPath: string;
  name: string;
  home: string;
  productPath: string;
  orderPath: string;
  discountsPath: string;
  customersPath: string;
  publicationsPath: string;
  settingsPath: string;
  paymentPath: string;
  invoicingPath: string;
  invoicing: boolean;
  appearancePath: string;
  catalogPath: string;
  closingPath: string;
  teamPath: string;
  assistantsPath: string;
  active: "sale" | "register" | "team" | "branches" | "home" | "products" | "new" | "detail" | "orders" | "discounts" | "customers" | "publications" | "messaging" | "settings" | "payments" | "invoicing" | "appearance" | "catalog" | "closing" | "assistants" | "replies";
  dark: boolean;
  pending: boolean;
  error: string;
  onTheme: () => void;
  onSignOut: () => void;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  // The menu offers only the sections the person can open.
  const configures = permissions.includes("settings.manage");
  return (
    <div className="flex min-h-full flex-col gap-section bg-background px-4 pb-4 pt-3">
      <Link to={home} onClick={onNavigate} className="flex min-h-app-header items-center px-3 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
        <BrandLogo />
      </Link>
      <nav aria-label={t("nav.main")}>
        <Link to={home} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "home" ? "page" : undefined} className={`flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background max-md:min-h-touch ${active === "home" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent"}`}>
          <House className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.home")}
          {active === "home" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}
        </Link>
        <Link to={productPath} onClick={onNavigate} data-slot="navigation-link" data-active={["products", "new", "detail"].includes(active) ? "true" : undefined} aria-current={active === "products" ? "page" : undefined} className={`mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background max-md:min-h-touch ${["products", "new", "detail"].includes(active) ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent"}`}>
          <ShoppingBag className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.products")}
          {["products", "new", "detail"].includes(active) && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}
        </Link>
        {permissions.includes("orders.view") && <Link to={orderPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "orders" ? "page" : undefined} className={`mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background max-md:min-h-touch ${active === "orders" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent"}`}><ReceiptText className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.orders")}{active === "orders" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {sellsInStore && <Link to={inStorePath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "sale" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "sale" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><ScanBarcode className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.inStoreSale")}{active === "sale" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {sellsInStore && <Link to={registerPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "register" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "register" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><Banknote className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.cashRegister")}{active === "register" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {permissions.includes("discounts.manage") && <Link to={discountsPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "discounts" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "discounts" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><BadgePercent className="size-icon-navigation shrink-0" aria-hidden="true" />{t("discounts.nav")}{active === "discounts" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {permissions.includes("customers.manage") && <Link to={customersPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "customers" ? "page" : undefined} className={`mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background max-md:min-h-touch ${active === "customers" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent"}`}><Users className="size-icon-navigation shrink-0" aria-hidden="true" />{t("customersSection.list.title")}{active === "customers" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {permissions.includes("publications.manage") && <Link to={publicationsPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "publications" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "publications" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><Megaphone className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.socialPublications")}{active === "publications" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {connectsMessaging && <Link to={messagingPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "messaging" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "messaging" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><MessageCircle className="size-icon-navigation shrink-0" aria-hidden="true" />{t("messagingConnection.title")}{active === "messaging" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {configures && <Link to={settingsPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "settings" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "settings" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><Truck className="size-icon-navigation shrink-0" aria-hidden="true" />{t("deliverySettings.title")}{active === "settings" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {configures && <Link to={paymentPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "payments" ? "page" : undefined} className={`mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-background max-md:min-h-touch ${active === "payments" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent"}`}><CreditCard className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.paymentSettings")}{active === "payments" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {configures && invoicing && <Link to={invoicingPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "invoicing" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "invoicing" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><ReceiptText className="size-icon-navigation shrink-0" aria-hidden="true" />{t("invoicingSettings.nav")}{active === "invoicing" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {configures && <Link to={appearancePath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "appearance" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "appearance" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><Palette className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.storeAppearance")}{active === "appearance" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {configures && <Link to={catalogPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "catalog" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "catalog" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><Store className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.catalogSettings")}{active === "catalog" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {configures && <Link to={closingPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "closing" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "closing" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><PackageCheck className="size-icon-navigation shrink-0" aria-hidden="true" />{t("orderClosing.title")}{active === "closing" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {answersByItself && <Link to={repliesPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "replies" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "replies" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><MessageSquareReply className="size-icon-navigation shrink-0" aria-hidden="true" />{t("automaticReplies.title")}{active === "replies" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {permissions.includes("team.manage") && <Link to={teamPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "team" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "team" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><UsersRound className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.team")}{active === "team" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {managesBranches && <Link to={branchesPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "branches" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "branches" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><Warehouse className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.branches")}{active === "branches" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
        {permissions.includes("assistants.manage") && <Link to={assistantsPath} onClick={onNavigate} data-slot="navigation-link" aria-current={active === "assistants" ? "page" : undefined} className={cn("mt-1 flex min-h-control items-center gap-3 rounded-sm px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-touch", active === "assistants" ? "bg-accent text-accent-foreground" : "text-muted-foreground")}><Bot className="size-icon-navigation shrink-0" aria-hidden="true" />{t("nav.assistants")}{active === "assistants" && <Check className="ml-auto size-icon-inline" aria-hidden="true" />}</Link>}
      </nav>
      <div className="mt-auto flex flex-col gap-2 border-t border-border pt-4">
        <div className="flex min-w-0 items-center gap-3 px-3 pb-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-medium text-secondary-foreground" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 break-words text-sm font-medium leading-5">{name}</span>
        </div>
        <Button type="button" variant="ghost" className="min-h-control w-full justify-start gap-3" onClick={onTheme} aria-label={t("nav.toggleTheme")} aria-pressed={dark}>
          {dark ? <Sun data-icon="inline-start" aria-hidden="true" /> : <Moon data-icon="inline-start" aria-hidden="true" />}
          {dark ? t("nav.lightMode") : t("nav.darkMode")}
        </Button>
        <Button type="button" variant="ghost" className="min-h-control w-full justify-start gap-3" onClick={onSignOut} disabled={pending}>
          <LogOut data-icon="inline-start" aria-hidden="true" />{pending ? t("nav.signingOut") : t("nav.signOut")}
        </Button>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      </div>
    </div>
  );
}

export default function PrivateLayout() {
  const { account } = useLoaderData<typeof loader>();
  // Keyed by account: another one never reads what the previous one loaded.
  return <AccountLayout key={account} />;
}

function AccountLayout() {
  const { t } = useTranslation();
  const [queryClient] = useState(createQueryClient);
  // Emptied once the screens are gone: clearing while one is shown makes it ask again without a session.
  useEffect(() => () => queryClient.clear(), [queryClient]);
  const { company, home, name, invoicing, permissions, sellsInStore, managesBranches, answersByItself, connectsMessaging } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncTheme = () => {
      const preference = localStorage.getItem("yoyos-theme");
      const isDark = preference ? preference === "dark" : media.matches;
      document.documentElement.classList.toggle("dark", isDark);
      setDark(isDark);
    };
    syncTheme();
    media.addEventListener("change", syncTheme);
    return () => media.removeEventListener("change", syncTheme);
  }, []);

  // A refused action or request reloads the page with why in the address; said once, then the address is cleaned.
  const [searchParams] = useSearchParams();
  const denied = searchParams.get(deniedParam) === "role";
  const [notice, setNotice] = useState({ denied, open: denied });
  if (notice.denied !== denied) setNotice({ denied, open: denied || notice.open });
  useEffect(() => {
    if (!denied) return;
    const next = new URLSearchParams(location.search);
    next.delete(deniedParam);
    navigate({ search: next.size ? `?${next}` : "", hash: location.hash }, { replace: true, preventScrollReset: true, state: location.state });
  }, [denied, location.search, location.hash, location.state, navigate]);

  function toggleTheme() {
    const next = !document.documentElement.classList.contains("dark");
    localStorage.setItem("yoyos-theme", next ? "dark" : "light");
    document.documentElement.classList.toggle("dark", next);
    setDark(next);
  }

  async function signOut() {
    setPending(true);
    setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) throw result.error;
      setMenuOpen(false);
      navigate(localizedPath(location.pathname, "/login"));
    } catch {
      setError(t("nav.signOutError"));
      setPending(false);
    }
  }

  const productPath = home.replace(/\/dashboard$/, "/products");
  const orderPath = home.replace(/\/dashboard$/, "/orders");
  const discountsPath = home.replace(/\/dashboard$/, "/discounts");
  const inStorePath = home.replace(/\/dashboard$/, "/in-store-sale");
  const registerPath = home.replace(/\/dashboard$/, "/cash-register");
  const customersPath = home.replace(/\/dashboard$/, "/customers");
  const publicationsPath = home.replace(/\/dashboard$/, "/social-publications");
  const messagingPath = home.replace(/\/dashboard$/, "/settings/messaging");
  const paymentPath = home.replace(/\/dashboard$/, "/settings/payments");
  const invoicingPath = home.replace(/\/dashboard$/, "/settings/invoicing");
  const settingsPath = home.replace(/\/dashboard$/, "/settings/delivery");
  const appearancePath = home.replace(/\/dashboard$/, "/settings/store-appearance");
  const catalogPath = home.replace(/\/dashboard$/, "/settings/catalog");
  const closingPath = home.replace(/\/dashboard$/, "/settings/order-closing");
  const repliesPath = home.replace(/\/dashboard$/, "/settings/automatic-replies");
  const teamPath = home.replace(/\/dashboard$/, "/team");
  const branchesPath = home.replace(/\/dashboard$/, "/branches");
  const assistantsPath = home.replace(/\/dashboard$/, "/settings/assistants");
  const active: "sale" | "register" | "team" | "branches" | "home" | "products" | "new" | "detail" | "orders" | "discounts" | "customers" | "publications" | "messaging" | "settings" | "payments" | "invoicing" | "appearance" | "catalog" | "closing" | "assistants" | "replies" = location.pathname.includes("/in-store-sale") ? "sale" : location.pathname.includes("/cash-register") ? "register" : location.pathname.endsWith("/team") ? "team" : location.pathname.endsWith("/branches") ? "branches" : location.pathname.includes("/social-publications") ? "publications" : location.pathname.includes("/settings/messaging") ? "messaging" : location.pathname.includes("/settings/assistants") ? "assistants" : location.pathname.includes("/settings/automatic-replies") ? "replies" : location.pathname.includes("/settings/catalog") ? "catalog" : location.pathname.includes("/settings/order-closing") ? "closing" : location.pathname.includes("/settings/store-appearance") ? "appearance" : location.pathname.includes("/settings/payments") ? "payments" : location.pathname.includes("/settings/invoicing") ? "invoicing" : location.pathname.includes("/settings/delivery") ? "settings" : location.pathname.includes("/discounts") ? "discounts" : location.pathname.includes("/orders") ? "orders" : location.pathname.includes("/customers") ? "customers" : location.pathname.endsWith("/products") ? "products" : location.pathname.endsWith("/products/new") ? "new" : location.pathname.includes("/products/") ? "detail" : "home";
  const customerPage = /\/customers\/[^/]+$/.test(location.pathname);
  const discountPage = /\/discounts\/(promotions|free-deliveries)\/[^/]+$/.test(location.pathname);
  const matches = useMatches();
  const crumb = pageCrumb(matches, t);
  const section = active === "closing" ? t("orderClosing.title") : active === "replies" ? t("automaticReplies.title") : active === "sale" ? t("nav.inStoreSale") : active === "register" ? t("nav.cashRegister") : active === "team" ? t("nav.team") : active === "branches" ? t("nav.branches") : active === "messaging" ? t("messagingConnection.title") : active === "settings" ? t("deliverySettings.title") : active === "payments" ? t("nav.paymentSettings") : active === "invoicing" ? t("invoicingSettings.nav") : active === "appearance" ? t("nav.storeAppearance") : active === "catalog" ? t("nav.catalogSettings") : active === "assistants" ? t("nav.assistants") : active === "home" ? t("nav.home") : active === "products" ? t("nav.products") : active === "new" ? t("nav.newProduct") : active === "orders" ? t("nav.orders") : active === "discounts" ? t("discounts.nav") : active === "customers" ? t("customersSection.list.title") : active === "publications" ? t("nav.socialPublications") : t("nav.product");
  const navigation = { permissions, answersByItself, repliesPath, connectsMessaging, messagingPath, managesBranches, branchesPath, sellsInStore, inStorePath, registerPath, name, home, productPath, orderPath, discountsPath, customersPath, publicationsPath, settingsPath, paymentPath, invoicingPath, invoicing, appearancePath, catalogPath, closingPath, teamPath, assistantsPath, active, dark, pending, error, onTheme: toggleTheme, onSignOut: signOut };

  const skipLink = <TextLink href="#main-content" className="sr-only no-underline focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground">{t("nav.skipContent")}</TextLink>;
  const refused = <SuccessToast tone="error" open={notice.open} onOpenChange={(open) => setNotice({ denied, open })}>{t("nav.roleRefused")}</SuccessToast>;
  if (fillsTheScreen(matches)) return <QueryClientProvider client={queryClient}>
    <PageTitle>{crumb ?? section}</PageTitle>
    {skipLink}
    <main id="main-content" tabIndex={-1} className="outline-none"><Outlet /></main>
    <LinkQrDialog />
    {refused}
  </QueryClientProvider>;

  return (
    <QueryClientProvider client={queryClient}><div className="flex min-h-dvh flex-col md:flex-row">
      <PageTitle>{crumb ?? section}</PageTitle>
      {skipLink}
      <aside className="hidden md:sticky md:top-0 md:block md:h-dvh md:w-sidebar md:shrink-0 md:overflow-y-auto">
        <Navigation {...navigation} />
      </aside>
      <div className="min-w-0 flex-1 bg-card text-card-foreground md:my-3 md:mr-3 md:rounded-md md:border md:border-border">
        <header className="flex min-h-app-header items-center gap-3 border-b border-border px-page-mobile py-2 text-sm sm:px-page-desktop">
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild><Button type="button" variant="ghost" size="icon" aria-label={t("nav.openMenu")} className="min-h-touch min-w-touch md:hidden"><Menu aria-hidden="true" /></Button></SheetTrigger>
            <SheetContent title={t("nav.mainMenu")} description={company}>
              <div className="min-h-0 flex-1 overflow-y-auto"><Navigation {...navigation} onNavigate={() => setMenuOpen(false)} /></div>
            </SheetContent>
          </Sheet>
          <nav aria-label={t("nav.breadcrumb")} className="min-w-0">
            <ol className="flex min-w-0 items-center gap-3">
              <li className="min-w-0 truncate text-muted-foreground" title={company}>{company}</li>
              <li className="flex shrink-0 items-center gap-3" aria-current={crumb ? undefined : "page"}>
                <ChevronRight className="size-icon-inline text-muted-foreground" aria-hidden="true" />
                {crumb && customerPage ? <Link to={listReturnPath("customers", location.state, location.pathname)} className="text-muted-foreground hover:text-foreground hover:underline">{t("customersSection.detail.list")}</Link>
                  : crumb && discountPage ? <Link to={listReturnPath("discounts", location.state, location.pathname)} className="text-muted-foreground hover:text-foreground hover:underline">{t("discounts.nav")}</Link>
                  : crumb && active === "orders" ? <Link to={orderPath} className="text-muted-foreground hover:text-foreground hover:underline">{t("nav.orders")}</Link> : <span className="font-medium">{section}</span>}
              </li>
              {crumb && (active === "orders" || customerPage || discountPage) && <li className="flex min-w-0 items-center gap-3" aria-current="page">
                <ChevronRight className="size-icon-inline shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate font-medium">{crumb}</span>
              </li>}
            </ol>
          </nav>
        </header>
        <main id="main-content" tabIndex={-1} className="px-page-mobile py-section outline-none sm:px-page-desktop"><PageContainer className="max-w-content"><Outlet /></PageContainer></main>
        <LinkQrDialog />
        {refused}
      </div>
    </div></QueryClientProvider>
  );
}

/** What a route's `handle.crumb` returns: the last page of the top bar's breadcrumb, such as «Pedido #1126». */
export type PageCrumb = (data: unknown, t: TFunction) => string | null;
function pageCrumb(matches: ReturnType<typeof useMatches>, t: TFunction): string | null {
  for (const match of [...matches].reverse()) {
    const handle = match.handle as { crumb?: PageCrumb } | undefined;
    if (handle?.crumb) return handle.crumb(match.loaderData, t);
  }
  return null;
}

/** A route with `handle.fullScreen` takes the place of the menu and the top bar; one that was refused or failed keeps them. */
const fillsTheScreen = (matches: ReturnType<typeof useMatches>) =>
  matches.some((match) => (match.handle as { fullScreen?: boolean } | undefined)?.fullScreen === true && match.loaderData !== undefined);
