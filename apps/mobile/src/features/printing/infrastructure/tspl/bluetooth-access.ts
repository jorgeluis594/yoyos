import { PermissionsAndroid, Platform } from "react-native";
import type { DiscoveryProblem } from "@mobile/features/printing/application/contracts";

/** Android 12 replaced the location permission of a Bluetooth search with the "nearby devices" ones. */
const nearbyDevicesVersion = 31;
const usesNearbyDevices = () => Number(Platform.Version) >= nearbyDevicesVersion;

export type BluetoothAccess = Readonly<{ pairedOnly: boolean; scan: boolean; problem: DiscoveryProblem | null }>;

const denied: BluetoothAccess = { scan: false, pairedOnly: true, problem: { code: "BLUETOOTH_PERMISSION_DENIED", message: "Bluetooth permission was denied" } };

/** Asks the seller for what a search needs. Searching and connecting ask; sending and choosing check. */
export async function requestBluetoothAccess(): Promise<BluetoothAccess> {
  try {
    if (usesNearbyDevices()) {
      const needed = [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT];
      const answers = await PermissionsAndroid.requestMultiple(needed);
      return needed.every((permission) => answers[permission] === PermissionsAndroid.RESULTS.GRANTED) ? { scan: true, pairedOnly: false, problem: null } : denied;
    }
    const location = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
    // Without location, old Android still lists the paired printers.
    return location === PermissionsAndroid.RESULTS.GRANTED ? { scan: true, pairedOnly: false, problem: null }
      : { scan: true, pairedOnly: true, problem: { code: "LOCATION_PERMISSION_DENIED", message: "Location permission was denied" } };
  } catch {
    return denied;
  }
}

export async function requestBluetoothConnect(): Promise<boolean> {
  if (!usesNearbyDevices()) return true;
  try { return await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT) === PermissionsAndroid.RESULTS.GRANTED; }
  catch { return false; }
}

export async function canConnectBluetooth(): Promise<boolean> {
  if (!usesNearbyDevices()) return true;
  try { return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT); }
  catch { return false; }
}
