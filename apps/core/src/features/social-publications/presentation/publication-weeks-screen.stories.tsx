import type { ComponentType } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import resources from "@core/app/locales";
import { PublicationWeeksScreen } from "./publication-weeks-screen";
import { connectionControls, failedPayload, mockWeeks, noMessagesPayload, noPublicationsPayload, notEnoughWeeksPayload, weeksPayload } from "./publication-weeks-fixtures";

const spanish = createInstance();
await spanish.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const portuguese = createInstance();
await portuguese.use(initReactI18next).init({ lng: "pt", resources, interpolation: { escapeValue: false } });

const meta = {
  title: "Social publications/Weekly view",
  component: PublicationWeeksScreen,
  decorators: [(Story: ComponentType) => <I18nextProvider i18n={spanish}><Story /></I18nextProvider>],
  args: { onRetry: () => undefined, retrying: false, connection: connectionControls() },
} satisfies Meta<typeof PublicationWeeksScreen>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Weeks: Story = { args: { weeks: Promise.resolve(weeksPayload()) } };
export const WeeksHelpOpen: Story = {
  args: { weeks: Promise.resolve(weeksPayload({ linkNoticeShown: true })) },
  play: async ({ canvasElement }) => { await new Promise((resolve) => setTimeout(resolve, 300)); canvasElement.querySelector<HTMLElement>('[data-slot="metric-help"][aria-label$="Chats nuevos"]')?.click(); },
};
export const WeeksWithLinkNotice: Story = { args: { weeks: Promise.resolve(weeksPayload({ linkNoticeShown: true })) } };
export const TwoWeeks: Story = { args: { weeks: Promise.resolve(weeksPayload({ weeks: mockWeeks.slice(-2) })) } };
export const WithoutViews: Story = { args: { weeks: Promise.resolve(weeksPayload({ weeks: mockWeeks.map((week) => ({ ...week, views: null })), viewsShown: false })) } };
export const WeekWithoutViews: Story = { args: { weeks: Promise.resolve(weeksPayload({ weeks: mockWeeks.map((week, index) => index === 5 ? { ...week, views: null } : week) })) } };
export const Loading: Story = { args: { weeks: new Promise(() => undefined) } };
export const NoPublications: Story = { args: { weeks: Promise.resolve(noPublicationsPayload) } };
export const NoMessages: Story = { args: { weeks: Promise.resolve(noMessagesPayload) } };
export const NotEnoughWeeks: Story = { args: { weeks: Promise.resolve(notEnoughWeeksPayload) } };
export const Failed: Story = { args: { weeks: Promise.resolve(failedPayload) } };
export const Retrying: Story = { args: { weeks: Promise.resolve(failedPayload), retrying: true } };
export const Portuguese: Story = {
  args: { weeks: Promise.resolve(weeksPayload({ linkNoticeShown: true })) },
  decorators: [(Story: ComponentType) => <I18nextProvider i18n={portuguese}><Story /></I18nextProvider>],
};

const stored = (state: Parameters<typeof connectionControls>[0]) => ({ weeks: Promise.resolve(weeksPayload()), connection: connectionControls(state) });
const kira = { state: "connected", displayName: "Kira Store" } as const;
export const ConnectionFirstImportRunning: Story = { args: { weeks: Promise.resolve(noPublicationsPayload), connection: connectionControls({ state: { ...kira, import: { kind: "first_running" } }, result: "connected" }) } };
export const ConnectionFirstImportRunningWithWeeks: Story = { args: stored({ state: { ...kira, import: { kind: "first_running" } } }) };
export const ConnectionFirstImportFailed: Story = { args: stored({ state: { ...kira, import: { kind: "first_failed" } } }) };
export const ConnectionUpdated: Story = { args: stored({ state: { ...kira, import: { kind: "updated", at: "2026-12-04T11:10:00.000Z" } } }) };
export const ConnectionUpdatedPanelOpen: Story = {
  ...ConnectionUpdated,
  play: async ({ canvasElement }) => { canvasElement.querySelector<HTMLElement>('[data-slot="social-connection-chip"]')?.click(); },
};
export const ConnectionUpdatedLongName: Story = { args: stored({ state: { state: "connected", displayName: "Tienda de Kira Moda Peruana 2026", import: { kind: "updated", at: "2026-12-04T11:10:00.000Z" } } }) };
export const ConnectionUpdateFailed: Story = { args: stored({ state: { ...kira, import: { kind: "update_failed", lastSucceededAt: "2026-12-02T11:10:00.000Z" } } }) };
export const ConnectionReconnect: Story = { args: stored({ state: { state: "reconnect", displayName: "Kira Store" } }) };
export const ConnectionUnreadable: Story = { args: stored({ state: { state: "unreadable" } }) };
export const ConnectionNotConnectedWithPublications: Story = { args: stored({}) };
export const ConnectResultCancelled: Story = { args: { ...stored({ result: "cancelled" }) } };
export const ConnectionPortuguese: Story = {
  args: stored({ state: { state: "reconnect", displayName: "Kira Store" } }),
  decorators: [(Story: ComponentType) => <I18nextProvider i18n={portuguese}><Story /></I18nextProvider>],
};
