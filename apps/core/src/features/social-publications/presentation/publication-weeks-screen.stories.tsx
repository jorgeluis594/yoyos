import type { ComponentType } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import resources from "@core/app/locales";
import { PublicationWeeksScreen } from "./publication-weeks-screen";
import { failedPayload, mockWeeks, noMessagesPayload, noPublicationsPayload, notEnoughWeeksPayload, weeksPayload } from "./publication-weeks-fixtures";

const spanish = createInstance();
await spanish.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const portuguese = createInstance();
await portuguese.use(initReactI18next).init({ lng: "pt", resources, interpolation: { escapeValue: false } });

const meta = {
  title: "Social publications/Weekly view",
  component: PublicationWeeksScreen,
  decorators: [(Story: ComponentType) => <I18nextProvider i18n={spanish}><Story /></I18nextProvider>],
  args: { onRetry: () => undefined, retrying: false },
} satisfies Meta<typeof PublicationWeeksScreen>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Weeks: Story = { args: { weeks: Promise.resolve(weeksPayload()) } };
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
