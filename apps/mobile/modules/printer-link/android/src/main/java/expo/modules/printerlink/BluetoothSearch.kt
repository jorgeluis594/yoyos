package expo.modules.printerlink

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import androidx.core.content.ContextCompat
import java.util.concurrent.ConcurrentHashMap
import java.io.IOException

/** The printing bit of the imaging class. */
private const val PRINTER_BIT = 0x0080
/** How long a search of someone else gets to stop before ours starts. */
private const val STOP_WAIT_MS = 1_000L

private val search = SharedRun<List<Map<String, String?>>>()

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
 * A search asked while another runs shares its result. The caller checks the permissions.
 */
internal fun searchBluetooth(context: Context, adapter: BluetoothAdapter, durationMs: Int): List<Map<String, String?>> =
  if (durationMs <= 0) pairedDevices(adapter).values.toList()
  else search.run { discover(context, adapter, durationMs) }

@SuppressLint("MissingPermission")
private fun pairedDevices(adapter: BluetoothAdapter): ConcurrentHashMap<String, Map<String, String?>> {
  val devices = ConcurrentHashMap<String, Map<String, String?>>()
  adapter.bondedDevices.orEmpty().forEach { device -> describe(device)?.let { devices[device.address] = it } }
  return devices
}

@SuppressLint("MissingPermission")
private fun discover(context: Context, adapter: BluetoothAdapter, durationMs: Int): List<Map<String, String?>> {
  val devices = pairedDevices(adapter)
  stopDiscovery(adapter)
  val wait = SearchWait()
  val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      when (intent.action) {
        BluetoothAdapter.ACTION_DISCOVERY_STARTED -> wait.onStarted()
        BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> wait.onFinished()
        // A device found, or its name arriving after it was found.
        else -> {
          @Suppress("DEPRECATION") // The typed getter needs Android 13.
          val device = intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE) ?: return
          describe(device, intent.getStringExtra(BluetoothDevice.EXTRA_NAME))?.let { devices[device.address] = it }
        }
      }
    }
  }
  val filter = IntentFilter(BluetoothDevice.ACTION_FOUND).apply {
    addAction(BluetoothDevice.ACTION_NAME_CHANGED)
    addAction(BluetoothAdapter.ACTION_DISCOVERY_STARTED)
    addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
  }
  // Exported: the Bluetooth app sends these, and only the system may.
  ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_EXPORTED)
  try {
    if (adapter.startDiscovery()) {
      wait.await(durationMs.toLong())
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      // Before Android 12 a phone with location off refuses, and the paired ones are still worth listing.
      throw IOException("The search did not start")
    }
  } finally {
    adapter.cancelDiscovery()
    context.unregisterReceiver(receiver)
  }
  return devices.values.toList()
}

@SuppressLint("MissingPermission")
private fun stopDiscovery(adapter: BluetoothAdapter) {
  if (!adapter.isDiscovering) return
  adapter.cancelDiscovery()
  val until = millisNow() + STOP_WAIT_MS
  while (adapter.isDiscovering && millisNow() < until) Thread.sleep(50)
}
