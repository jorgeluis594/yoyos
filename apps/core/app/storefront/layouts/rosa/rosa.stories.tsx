import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import type { Meta, StoryObj } from "@storybook/react-vite";
import resources from "@core/app/locales";
import type { HomeView } from "@core/app/storefront/layout-types";
import { fixtureContent, fixtureListing, fixtureProductData, fixtureSectionsHome } from "@core/app/storefront/storefront-fixtures";
import { RosaHome } from "@core/app/storefront/layouts/rosa/home";
import { RosaProduct } from "@core/app/storefront/layouts/rosa/product";

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const view: HomeView = {
  kind: "live", companyId: "company-1",
  search: { typed: "", type: () => {}, clear: () => {}, active: "", searching: false, turning: false, pageLink: (page) => `?page=${page}`, categoryLink: (id) => (id ? `?categoria=${id}` : "?") },
};
const purchase = { selection: {}, select: () => {}, variant: null, quantity: 1, max: 0, setQuantity: () => {}, add: () => {}, notice: { text: "", id: 0 } };

const meta = {
  title: "Storefront/Rosa",
  decorators: [(Story) => <I18nextProvider i18n={i18n}><MemoryRouter><Story /></MemoryRouter></I18nextProvider>],
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const HomeSections: Story = { render: () => <RosaHome data={fixtureSectionsHome()} view={view} /> };
export const HomeGrid: Story = { render: () => <RosaHome data={fixtureSectionsHome({ front: { kind: "front", sections: null }, catalog: fixtureListing() })} view={view} /> };
export const HomeListing: Story = { render: () => <RosaHome data={fixtureSectionsHome({ front: { kind: "listing" }, catalog: fixtureListing({ all: true }) })} view={view} /> };
export const HomeWithoutContent: Story = { render: () => <RosaHome data={fixtureSectionsHome({ content: null, front: { kind: "front", sections: null } })} view={view} /> };
export const HomeEmptyStore: Story = { render: () => <RosaHome data={fixtureSectionsHome({ front: { kind: "front", sections: null }, catalog: fixtureListing({ items: [], hasMore: false, categories: [], total: 0 }) })} view={view} /> };
export const Product: Story = { render: () => <RosaProduct data={fixtureProductData()} companyId="company-1" purchase={purchase} /> };
export const ProductWithoutChat: Story = { render: () => <RosaProduct data={fixtureProductData({ content: { ...fixtureContent, chat: null }, paymentMethods: null })} companyId="company-1" purchase={purchase} /> };
