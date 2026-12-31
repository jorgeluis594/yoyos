import type { ComponentType } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import resources from "@core/app/locales";
import { MessagingConnectionScreen } from "./messaging-connection-screen";

const spanish = createInstance();
await spanish.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const portuguese = createInstance();
await portuguese.use(initReactI18next).init({ lng: "pt", resources, interpolation: { escapeValue: false } });

const connected = { kind: "connected", phoneNumber: "+51900000100", connectedAt: "2026-12-30T15:00:00.000Z" } as const;
const cut = { kind: "disconnected", phoneNumber: "+51900000100", disconnectedAt: "2027-01-14T15:00:00.000Z" } as const;

const meta = {
  title: "Messaging connection/WhatsApp",
  component: MessagingConnectionScreen,
  decorators: [(Story: ComponentType) => <I18nextProvider i18n={spanish}><Story /></I18nextProvider>],
  args: {
    connection: { kind: "not_connected" }, store: "Tienda Demo", connecting: false, connectProblem: null, onConnect: () => undefined,
    disconnecting: false, disconnectOutcome: null, onDisconnect: () => undefined, retrying: false, onRetry: () => undefined,
  },
} satisfies Meta<typeof MessagingConnectionScreen>;
export default meta;

type Story = StoryObj<typeof meta>;

export const NotConnected: Story = {};
export const Connecting: Story = { args: { connecting: true } };
export const ConnectFailed: Story = { args: { connectProblem: "failed" } };
export const Connected: Story = { args: { connection: connected } };
export const DisconnectFailed: Story = { args: { connection: connected, disconnectOutcome: "failed" } };
export const Disconnected: Story = { args: { connection: cut } };
export const NumberTaken: Story = { args: { connection: cut, connectProblem: "number_taken" } };
export const Unreadable: Story = { args: { connection: { kind: "unreadable" } } };
export const Portuguese: Story = {
  args: { connection: cut },
  decorators: [(Story: ComponentType) => <I18nextProvider i18n={portuguese}><Story /></I18nextProvider>],
};
