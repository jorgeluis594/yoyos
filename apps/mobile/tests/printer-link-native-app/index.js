import { registerRootComponent, requireOptionalNativeModule } from 'expo';
import { useEffect, useState } from 'react';
import { ScrollView, Text } from 'react-native';

// Runs every call of the module against `fake-printer.js` on the host of an emulator.
const host = '10.0.2.2';
const port = 9100;
const bytes = (text) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const label = (size) => Uint8Array.from({ length: size }, (_, index) => index % 251);

async function run(link, log) {
  const step = async (name, call) => {
    const started = Date.now();
    const reply = await call().catch((error) => ({ rejected: String(error) }));
    const data = reply?.data instanceof Uint8Array ? [...reply.data] : reply?.data;
    log(`${name}: ${JSON.stringify({ ...reply, data })} ${Date.now() - started}ms`);
  };
  const open = (id, mode) => step(`${mode} open`, () => link.open(id, { kind: 'network', host, port }, 5000))
    .then(() => step(`${mode} status`, () => link.exchange(id, bytes(mode.padEnd(4)), 2000)));

  await step('scan', () => link.scanNetwork({ port, skipHosts: [], connectTimeoutMs: 1000, timeoutMs: 15000 }));
  await step('scan skipping the host', () => link.scanNetwork({ port, skipHosts: [host], connectTimeoutMs: 1000, timeoutMs: 15000 }));
  await step('bluetooth paired', () => link.scanBluetooth({ durationMs: 0 }));
  await step('bluetooth search', () => link.scanBluetooth({ durationMs: 2000 }));
  // A search asked while another runs shares its result: both must end together.
  await Promise.all([
    step('first of two searches', () => link.scanBluetooth({ durationMs: 4000 })),
    new Promise((resolve) => setTimeout(resolve, 1500))
      .then(() => step('second of two searches', () => link.scanBluetooth({ durationMs: 4000 }))),
  ]);

  for (const mode of ['OK', 'MUTE', 'HALF', 'STOP']) {
    await open(mode, mode);
    // HALF and STOP write more than the buffers of the host hold, so that the write meets what the server does.
    const data = mode === 'OK' || mode === 'MUTE' ? label(120000) : new Uint8Array(mode === 'HALF' ? 4000000 : 32000000);
    await step(`${mode} write`, () => link.write(mode, data, 8000));
    if (mode === 'OK' || mode === 'MUTE') {
      await step(`${mode} silent status`, () => link.exchange(mode, bytes('?'), 400));
      await step(`${mode} finish`, () => link.finish(mode, 6000));
    }
    await step(`${mode} close`, () => link.close(mode));
  }

  await step('nothing listens', () => link.open('none', { kind: 'network', host, port: 9101 }, 5000));
  const pending = step('cancelled open', () => link.open('cancel', { kind: 'network', host: '10.255.255.1', port }, 20000));
  await new Promise((resolve) => setTimeout(resolve, 500));
  await step('cancel', () => link.close('cancel'));
  await pending;
  await step('write after close', () => link.write('cancel', label(1), 1000));
  log('done');
}

function App() {
  const [lines, setLines] = useState([]);
  useEffect(() => {
    const link = requireOptionalNativeModule('PrinterLink');
    const log = (line) => { console.log(`[printer-link] ${line}`); setLines((all) => [...all, line]); };
    if (link) run(link, log);
    else log('module-unavailable');
  }, []);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 48 }}>
      {lines.map((line) => <Text key={line}>{line}</Text>)}
    </ScrollView>
  );
}

registerRootComponent(App);
