package expo.modules.notificationreader

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NotificationReaderModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context unavailable")

  override fun definition() = ModuleDefinition {
    Name("NotificationReader")

    AsyncFunction("configure") { enabled: Boolean, ownerKey: String?, packages: List<String>, maxAgeMs: Double ->
      ReaderConfig.write(context, CaptureConfig(enabled, ownerKey, packages.toSet(), maxAgeMs.toLong()))
    }

    AsyncFunction("readConfiguration") {
      val config = ReaderConfig.read(context)
      mapOf(
        "enabled" to config.enabled,
        "ownerKey" to config.ownerKey,
        "packages" to config.packages.sorted(),
        "maxAgeMs" to config.maxAgeMs,
      )
    }

    AsyncFunction("isAccessGranted") {
      NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
    }

    AsyncFunction("openAccessSettings") {
      openFirstAvailable(
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS),
        appDetailsIntent(),
      )
    }

    AsyncFunction("openAppSettings") {
      openFirstAvailable(appDetailsIntent())
    }

    AsyncFunction("isIgnoringBatteryOptimizations") {
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      power.isIgnoringBatteryOptimizations(context.packageName)
    }

    AsyncFunction("openBatterySettings") {
      openFirstAvailable(
        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
        appDetailsIntent(),
      )
    }

    AsyncFunction("listCaptured") {
      CaptureQueue.get(context).list().map {
        mapOf(
          "id" to it.id,
          "packageName" to it.packageName,
          "title" to it.title,
          "text" to it.text,
          "postedAt" to it.postedAt.toDouble(),
          "status" to it.status,
        )
      }
    }

    AsyncFunction("remove") { ids: List<String> -> CaptureQueue.get(context).remove(ids) }
    AsyncFunction("markFailed") { ids: List<String>, kind: String -> CaptureQueue.get(context).markFailed(ids, kind) }
    AsyncFunction("resetFailed") { CaptureQueue.get(context).resetFailed() }
    AsyncFunction("clear") { CaptureQueue.get(context).clear() }
  }

  private fun appDetailsIntent(): Intent =
    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))

  /** "opened" for the first intent, "fallback_opened" for a later one, "unavailable" when none can start. */
  private fun openFirstAvailable(vararg intents: Intent): String {
    intents.forEachIndexed { index, intent ->
      try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return if (index == 0) "opened" else "fallback_opened"
      } catch (_: Exception) {
        // Try the next intent.
      }
    }
    return "unavailable"
  }
}
