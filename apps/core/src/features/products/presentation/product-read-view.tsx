import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { EyeOff, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { formatCurrency } from "@core/app/format-currency";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from "@core/app/components/ui/description-list";
import { FieldError } from "@core/app/components/ui/field";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { ProductImage } from "@core/src/shared/images/presentation/product-image";
import { ViewMovementsLink } from "@core/src/features/products/presentation/stock-movements-link";
import { variantLabel } from "@core/src/features/products/presentation/variant-detail-model";
import { VariantLabel, type LabelHandle } from "@core/src/features/products/presentation/variant-label";
import { WarehousePicker } from "@core/src/features/products/presentation/warehouse-picker";
import type { WarehouseOption } from "@core/src/features/products/presentation/warehouse-select";
import { unitsIn, useWarehouseStock } from "@core/src/features/products/presentation/warehouse-stock";

type Product = ProductDetailResponse["product"];
type Variant = Product["variants"][number];

/** The product page of a person who cannot change products: everything they sell with, no form and no cost. */
export function ProductReadView({ product, categories, catalog, noStock, warehouses }: Readonly<{ product: Product; categories: readonly Readonly<{ id: string; name: string }>[]; catalog: string;
  /** A person with no warehouse: their units are not 0, there are none to show. */
  noStock?: boolean;
  /** The person's warehouses and the one whose units the product was read with, `null` for all; absent with the feature off. */
  warehouses?: Readonly<{ options: readonly WarehouseOption[]; initial: string | null }> }>) {
  const { t, i18n } = useTranslation();
  const label = useRef<LabelHandle>(null);
  const [printing, setPrinting] = useState<Variant>();
  const [noFit, setNoFit] = useState<string>();
  const stockByWarehouse = useWarehouseStock();
  const choosesWarehouse = warehouses !== undefined && warehouses.options.length > 1;
  const [warehouseId, setWarehouseId] = useState(warehouses?.initial ?? null);
  const warehouse = choosesWarehouse ? warehouses.options.find((option) => option.id === warehouseId) : undefined;
  const stockLabel = !choosesWarehouse ? t("products.stock") : warehouse ? t("warehouseStock.stockIn", { name: warehouse.name }) : t("productEditor.stockTotal");
  /** The page's own figure until another warehouse is chosen, which needs the figures of each. */
  const stockOf = (variant: Variant) => warehouseId === (warehouses?.initial ?? null) ? variant.stock : unitsIn(stockByWarehouse?.data, variant.id, warehouseId) ?? variant.stock;
  const money = (value: Variant["salePrice"]) => formatCurrency(value.amount, value.currency, i18n.language);

  function print(variant: Variant) {
    // One label is on the page at a time: it is drawn before being measured and printed.
    flushSync(() => setPrinting(variant));
    if (label.current && !label.current.fits()) return setNoFit(variant.id);
    setNoFit(undefined);
    window.print();
  }

  return <PageContainer>
    <PageHeader>
      <PageHeader.Heading>
        <PageHeader.Title>{product.name}</PageHeader.Title>
      </PageHeader.Heading>
      <PageHeader.Actions><Button asChild variant="outline"><Link to={catalog}>{t("products.backProducts")}</Link></Button></PageHeader.Actions>
    </PageHeader>
    {product.hidden && <Badge variant="outline" className="mt-3"><EyeOff aria-hidden="true" />{t("products.hiddenBadge")}</Badge>}
    {product.photos.length > 0 && <ul className="mt-6 flex flex-wrap gap-3">
      {product.photos.map((photo, index) => <li key={photo.id}>
        <ProductImage url={photo.url} alt={t("productRead.photo", { name: product.name, number: index + 1 })} className="size-32 rounded-md border border-border object-cover" />
      </li>)}
    </ul>}
    {product.description && <p className="mt-6 whitespace-pre-line break-words">{product.description}</p>}
    {categories.length > 0 && <div className="mt-6 flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">{t("productCategories.listColumn")}</span>
      {categories.map((category) => <Badge key={category.id} variant="secondary">{category.name}</Badge>)}
    </div>}
    {choosesWarehouse && <div className="mt-6 sm:w-56"><WarehousePicker id="product-warehouse" options={warehouses.options} value={warehouseId} onChange={setWarehouseId}
      countedIds={product.variants.filter((variant) => variant.status === "active").map((variant) => variant.id)} /></div>}
    <ul className="mt-6 grid gap-4 md:grid-cols-2">
      {product.variants.map((variant) => {
        const combination = variantLabel(product, variant);
        const inAll = warehouse && unitsIn(stockByWarehouse?.data, variant.id, null);
        return <li key={variant.id}><Card>
          {combination !== "" && <CardHeader><CardTitle>{combination}</CardTitle></CardHeader>}
          <CardContent className={combination === "" ? "grid gap-3 pt-4" : "grid gap-3"}>
            <DescriptionList>
              <DescriptionItem><DescriptionTerm>{t("products.salePrice")}</DescriptionTerm><DescriptionDetails>{money(variant.salePrice)}</DescriptionDetails></DescriptionItem>
              {variant.volumePrices.length > 0 && <DescriptionItem><DescriptionTerm>{t("volumePrices.title")}</DescriptionTerm><DescriptionDetails>
                {variant.volumePrices.map((tier) => <span key={tier.minQuantity} className="block">{t("productRead.volumeTier", { quantity: tier.minQuantity, amount: money(tier.unitPrice) })}</span>)}
              </DescriptionDetails></DescriptionItem>}
              {!noStock && <DescriptionItem><DescriptionTerm>{stockLabel}</DescriptionTerm><DescriptionDetails>{stockOf(variant)}{inAll !== undefined && <span className="block text-sm text-muted-foreground">{t("warehouseStock.inAll", { count: inAll })}</span>}</DescriptionDetails></DescriptionItem>}
              <DescriptionItem><DescriptionTerm>SKU</DescriptionTerm><DescriptionDetails>{variant.sku ?? t("products.noSku")}</DescriptionDetails></DescriptionItem>
              <DescriptionItem><DescriptionTerm>{t("productRead.status")}</DescriptionTerm><DescriptionDetails>{t(variant.status === "active" ? "productRead.active" : "productEditor.tagInactive")}</DescriptionDetails></DescriptionItem>
            </DescriptionList>
            <ViewMovementsLink variantId={variant.id} />
            <div><Button type="button" variant="outline" className="min-h-touch" onClick={() => print(variant)}><Printer aria-hidden="true" data-icon="inline-start" />{t("productEditor.panel.print")}</Button></div>
            {noFit === variant.id && <FieldError role="alert">{t("variantDetail.labelNoFit")}</FieldError>}
          </CardContent>
        </Card></li>;
      })}
    </ul>
    {printing && <VariantLabel ref={label} productName={product.name} combination={variantLabel(product, printing)} sku={printing.sku} qrCode={printing.qrCode} />}
  </PageContainer>;
}
