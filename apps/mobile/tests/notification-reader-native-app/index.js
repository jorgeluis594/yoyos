import { registerRootComponent, requireOptionalNativeModule } from 'expo';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

function App() {
  const [result, setResult] = useState('pending');
  useEffect(() => {
    const module = requireOptionalNativeModule('NotificationReader');
    if (!module) { setResult('module-unavailable'); return; }
    module.isAccessGranted().then(() => setResult('module-ok')).catch(() => setResult('module-failed'));
  }, []);
  return <View><Text accessibilityLabel="Notification reader test result">{result}</Text></View>;
}

registerRootComponent(App);
