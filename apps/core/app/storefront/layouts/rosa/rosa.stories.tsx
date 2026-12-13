import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import type { Meta, StoryObj } from "@storybook/react-vite";
import resources from "@core/app/locales";
import type { HomeView } from "@core/app/storefront/layout-types";
import { fixtureContent, fixtureListing, fixtureListingHome, fixtureProduct, fixtureProductData, fixtureStoreHome } from "@core/app/storefront/storefront-fixtures";
import { RosaStoreHome } from "@core/app/storefront/layouts/rosa/store-home";
import { RosaHome } from "@core/app/storefront/layouts/rosa/home";
import { RosaProduct } from "@core/app/storefront/layouts/rosa/product";

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const view: HomeView = {
  kind: "live", companyId: "company-1",
  search: { typed: "", type: () => {}, clear: () => {}, active: "", searching: false, turning: false, attachField: () => {}, pageLink: (page) => `?page=${page}`, categoryLink: (id) => (id ? `?categoria=${id}` : "?") },
};
const purchase = { selection: {}, select: () => {}, variant: null, quantity: 1, max: 0, setQuantity: () => {}, add: () => {}, notice: { text: "", id: 0 } };

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const tieredVariant = { ...fixtureProduct().variants[0]!, price: pen(6), volumePrices: [{ minQuantity: 6, unitPrice: pen(5.5) }, { minQuantity: 12, unitPrice: pen(5) }] };
const tieredProduct = { ...fixtureProduct(), price: { kind: "single" as const, amount: pen(6) }, variants: [tieredVariant, fixtureProduct().variants[1]!] };

const meta = {
  title: "Storefront/Rosa",
  decorators: [(Story) => <I18nextProvider i18n={i18n}><MemoryRouter><Story /></MemoryRouter></I18nextProvider>],
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const StoreHome: Story = { render: () => <RosaStoreHome data={fixtureStoreHome()} companyId="company-1" search={{ typed: "", type: () => {} }} /> };
export const StoreHomeWithoutSections: Story = { render: () => <RosaStoreHome data={fixtureStoreHome({ content: { ...fixtureContent, hero: null }, sections: { newest: fixtureStoreHome().sections.newest, sections: [], more: fixtureStoreHome().sections.sections[0]!.items } })} companyId="company-1" search={{ typed: "", type: () => {} }} /> };
export const StoreHomeWithoutHero: Story = { render: () => <RosaStoreHome data={fixtureStoreHome({ content: { ...fixtureContent, hero: null } })} companyId="company-1" search={{ typed: "", type: () => {} }} /> };
export const Listing: Story = { render: () => <RosaHome data={fixtureListingHome()} view={view} /> };
export const ListingCategory: Story = { render: () => <RosaHome data={fixtureListingHome({ catalog: fixtureListing({ categoryId: fixtureListing().categories[0]!.id, active: fixtureListing().categories[0]! }) })} view={view} /> };
export const ListingWithoutContent: Story = { render: () => <RosaHome data={fixtureListingHome({ content: null })} view={view} /> };
export const ListingEmptyStore: Story = { render: () => <RosaHome data={fixtureListingHome({ catalog: fixtureListing({ items: [], hasMore: false, categories: [], total: 0 }) })} view={view} /> };
export const Product: Story = { render: () => <RosaProduct data={fixtureProductData()} companyId="company-1" purchase={purchase} /> };
export const ProductWithoutChat: Story = { render: () => <RosaProduct data={fixtureProductData({ content: { ...fixtureContent, chat: null }, paymentMethods: null })} companyId="company-1" purchase={purchase} /> };
export const ProductWithVolumePrices: Story = { render: () => <RosaProduct data={fixtureProductData({ product: tieredProduct })} companyId="company-1" purchase={{ ...purchase, selection: { Talla: "S", Color: "Azul" }, variant: tieredVariant, quantity: 7, max: 20 }} /> };
