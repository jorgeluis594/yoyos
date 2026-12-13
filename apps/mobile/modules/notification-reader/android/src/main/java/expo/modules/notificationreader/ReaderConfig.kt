package expo.modules.notificationreader

import android.content.Context

/** Reader settings in app-private SharedPreferences, read by the listener on every notification. */
object ReaderConfig {
  private const val FILE = "notification-reader-config"

  fun read(context: Context): CaptureConfig {
    val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
    return CaptureConfig(
      enabled = prefs.getBoolean("enabled", false),
      ownerKey = prefs.getString("ownerKey", null),
      packages = prefs.getStringSet("packages", emptySet()) ?: emptySet(),
      maxAgeMs = prefs.getLong("maxAgeMs", CapturePolicy.DEFAULT_MAX_AGE_MS),
    )
  }

  fun write(context: Context, config: CaptureConfig) {
    context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit()
      .putBoolean("enabled", config.enabled)
      .putString("ownerKey", config.ownerKey)
      .putStringSet("packages", config.packages)
      .putLong("maxAgeMs", config.maxAgeMs)
      .commit()
  }
}
