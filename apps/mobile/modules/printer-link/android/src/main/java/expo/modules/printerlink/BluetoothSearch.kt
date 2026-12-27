package expo.modules.printerlink

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The printing bit of the imaging class. */
private const val PRINTER_BIT = 0x0080

private fun category(bluetoothClass: BluetoothClass?): String = when (bluetoothClass?.majorDeviceClass) {
  null, BluetoothClass.Device.Major.MISC, BluetoothClass.Device.Major.UNCATEGORIZED -> "unknown"
  BluetoothClass.Device.Major.IMAGING ->
    if (bluetoothClass.deviceClass and PRINTER_BIT != 0) "printer" else "other"
  else -> "other"
}

/** Low Energy only devices have no serial port profile, so they are left out. */
@SuppressLint("MissingPermission")
private fun describe(device: BluetoothDevice, announcedName: String? = null): Map<String, String?>? =
  if (device.type == BluetoothDevice.DEVICE_TYPE_LE) null
  else mapOf("address" to device.address, "name" to (announcedName ?: device.name), "category" to category(device.bluetoothClass))

/**
 * Paired devices, plus those a search of `durationMs` finds; 0 lists the paired ones only.
 * The caller checks the permissions.
 */
@SuppressLint("MissingPermission")
internal fun searchBluetooth(context: Context, adapter: BluetoothAdapter, durationMs: Int): List<Map<String, String?>> {
  val devices = ConcurrentHashMap<String, Map<String, String?>>()
  adapter.bondedDevices.orEmpty().forEach { device -> describe(device)?.let { devices[device.address] = it } }
  if (durationMs <= 0) return devices.values.toList()

  val finished = CountDownLatch(1)
  val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == BluetoothAdapter.ACTION_DISCOVERY_FINISHED) return finished.countDown()
      @Suppress("DEPRECATION") // The typed getter needs Android 13.
      val device = intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE) ?: return
      describe(device, intent.getStringExtra(BluetoothDevice.EXTRA_NAME))?.let { devices[device.address] = it }
    }
  }
  val filter = IntentFilter(BluetoothDevice.ACTION_FOUND).apply { addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED) }
  // Exported: the Bluetooth app sends these, and only the system may.
  ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_EXPORTED)
  try {
    // A search left running would report that it finished and cut this one short.
    adapter.cancelDiscovery()
    if (adapter.startDiscovery()) finished.await(durationMs.toLong(), TimeUnit.MILLISECONDS)
  } finally {
    adapter.cancelDiscovery()
    context.unregisterReceiver(receiver)
  }
  return devices.values.toList()
}
