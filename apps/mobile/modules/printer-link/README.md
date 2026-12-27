# Printer link

Local Expo module that moves bytes between the phone and a label printer: over the home network (Android and iPhone) or classic Bluetooth (Android only). It knows no print language, label, model or order; `index.ts` is the only file that touches the native side and validates every reply.

## Behavior

| Call | Network | Bluetooth |
| --- | --- | --- |
| `scanNetwork` | Connects to the port on the other addresses of the phone's subnet, at most its /24, 48 at a time. Sends nothing. | |
| `scanBluetooth` | | Paired devices plus a search of `durationMs`; 0 lists the paired ones. A search asked while another runs shares its result. Low Energy only devices are left out. iPhone answers `UNAVAILABLE`. |
| `open` | Never over mobile data. On iPhone it waits up to 20 s while the system asks for access to the local network. | Serial port profile; Android asks to pair on the first connection. |
| `finish` | Ends the sending and reports whether the printer is known to have received everything. | Waits up to 1 s for the last bytes to leave the phone and closes; always `delivered: false`. |

`close` also cancels an `open` in progress. The module asks for no permission: `scanBluetooth` and `open` answer `PERMISSION_DENIED` when it is missing.

### When `finish` answers `delivered: true`

- **Android:** the system reports that no byte is waiting for an acknowledgement, during 500 ms, either on a connection that stays open or after the printer closed its side following ours. A queue the system cannot report, or a printer that closed before our end of the sending, is never delivered. `TCP_USER_TIMEOUT` (Android 8 or later) makes a vanished printer fail the connection; on Android 7 only a printer that closes counts. The queue is read with `ioctl(SIOCOUTQ)` in `android/src/main/cpp`, because the timeout alone may fire after the limit on kernels older than 4.19.
- **iPhone:** only when the printer closes its side after ours. Network.framework does not document whether `availableSendBuffer` counts unacknowledged bytes, so a printer that stays connected is never reported as delivered.

## Test app

`tests/printer-link-native-app` holds an app with only this module, built by `.github/workflows/printer-link-native.yml`: JVM tests of the Android network code and a release build on Linux, and a compilation of the Swift code on macOS.

To run every call on an Android emulator, start the fake printer with `node tests/printer-link-native-app/fake-printer.js` and install the release APK. The app writes each reply on screen and to logcat, and the fake printer prints what it received. To build it:

```sh
cd apps/mobile
ln -s ../../node_modules tests/printer-link-native-app/node_modules
mkdir -p tests/printer-link-native-app/modules
ln -s ../../../modules/printer-link tests/printer-link-native-app/modules/printer-link
pnpm exec expo prebuild tests/printer-link-native-app --platform android --no-install
(cd tests/printer-link-native-app/android && ./gradlew :yoyos-printer-link:testDebugUnitTest :app:assembleRelease)
```

A real printer, classic Bluetooth and an iPhone are only checked by hand.
