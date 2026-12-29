import { useEffect, useState } from "react";
import type { ColorSchemeHandle } from "@core/app/color-scheme";
import { useLoaderData, type LoaderFunctionArgs } from "react-router";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import { privateUserContext } from "@core/app/private-user-context";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { parseCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";
import { CountryPlaces } from "@core/app/components/places";
import { previewHome } from "@core/app/storefront/preview-home";
import { storefrontLayouts } from "@core/app/storefront/layouts";
import type { StorePreviewMessage } from "@core/app/components/store-preview/store-preview-schemas";
import { CheckoutPreviewPage } from "@core/src/features/store-appearance/presentation/checkout-preview-page";
import { announcePreviewReady, listenForPreviewUpdates } from "@core/app/components/store-preview/preview-protocol";
import { requirePagePermission } from "@core/app/page-access";

export { middleware } from "@core/app/private-access";
export const headers = () => ({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
export const handle = { colorScheme: () => "fixed" } satisfies ColorSchemeHandle;
export const meta = () => [{ title: "Vista previa de la tienda" }, { name: "robots", content: "noindex, nofollow" }];

export async function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "settings.manage");
  bindRequestOperation({ operation: "get_store_preview" });
  const { company } = context.get(privateUserContext);
  const companyId = parseCompanyId(company.id);
  const preview = companyId.success ? await storeAppearance.getPreview(companyId.data) : companyId;
  if (!preview.success) {
    bindRequestOperation({ outcome: "technical_failure" });
    throw new Response("Preview unavailable", { status: 503, headers: headers() });
  }
  bindRequestOperation({ outcome: "rendered" });
  return { ...preview.data, country: company.country };
}

export default function StoreAppearancePreview() {
  const { companyName, paymentMethods, country } = useLoaderData<typeof loader>();
  const [draft, setDraft] = useState<StorePreviewMessage | null>(null);

  useEffect(() => {
    const stop = listenForPreviewUpdates(window, setDraft);
    // Tests and the editor can rely on this: from here on, updates are applied.
    document.documentElement.dataset.storePreview = "ready";
    announcePreviewReady(window);
    return () => { stop(); delete document.documentElement.dataset.storePreview; };
  }, []);

  // The frame paints only the draft the editor sends, so the page stays blank until the first message.
  if (!draft) return null;
  if (draft.surface === "catalog") return <CatalogPreview companyName={companyName} draft={draft} />;
  return <CountryPlaces country={country}><CheckoutPreviewPage companyName={companyName} appearance={draft.appearance} state={draft.state} paymentMethods={paymentMethods} /></CountryPlaces>;
}

/** The home layout of the draft theme in its preview view, inside the inert wrapper: hidden from screen readers because the editor announces the label of the view. */
function CatalogPreview({ companyName, draft }: Readonly<{ companyName: string; draft: StorePreviewMessage }>) {
  const { data, view } = previewHome(companyName, draft);
  const { home: Home } = storefrontLayouts[draft.appearance.theme];
  return <div aria-hidden="true" inert data-slot="catalog-preview"><Home data={data} view={view} /></div>;
}
