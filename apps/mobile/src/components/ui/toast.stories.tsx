import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { ToastProvider, useToast, type ToastTone } from '@/components/ui/toast';

function Demo({ tone, message }: { tone: ToastTone; message: string }) {
  const showToast = useToast();
  return <View style={{ minHeight: 240, maxWidth: 360, padding: 16 }}><Button onPress={() => showToast({ message, tone })}>Mostrar aviso</Button></View>;
}

const meta = { title: 'UI/Toast', component: Demo, decorators: [(Story) => <ToastProvider><Story /></ToastProvider>],
  args: { tone: 'success', message: 'Ajuste guardado: 1 variante actualizada.' } } satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Success: Story = {};
export const Error: Story = { args: { tone: 'error', message: 'No se guardó el ajuste: una variante ya no existe. Quítala y guarda otra vez.' } };
export const Info: Story = { args: { tone: 'info', message: 'No sabemos si el ajuste se guardó.' } };
