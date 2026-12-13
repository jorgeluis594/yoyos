package expo.modules.notificationreader

import java.security.MessageDigest
import java.util.UUID

data class CaptureConfig(
  val enabled: Boolean,
  val ownerKey: String?,
  val packages: Set<String>,
  val maxAgeMs: Long,
) {
  companion object {
    val DISABLED = CaptureConfig(false, null, emptySet(), CapturePolicy.DEFAULT_MAX_AGE_MS)
  }
}

/** Pure capture rules: no Android types, so they run as JVM tests. */
object CapturePolicy {
  const val MAX_ENTRIES = 100
  const val DEFAULT_MAX_AGE_MS = 3_600_000L
  const val TASK_NAME = "notification-reader-captured"
  const val TASK_TIMEOUT_MS = 30_000L
  const val TASK_ALLOWED_IN_FOREGROUND = true

  fun shouldCapture(packageName: String, isGroupSummary: Boolean, isOngoing: Boolean, config: CaptureConfig): Boolean =
    config.enabled && !isGroupSummary && !isOngoing && packageName in config.packages

  /**
   * Name-based UUID (version 5 layout) from SHA-256. `postTime` is not an input: Android re-posts an updated
   * notification under the same key with a new `postTime`, and the same payment must keep one id.
   */
  fun captureId(packageName: String, key: String, title: String, text: String): String {
    val name = listOf(packageName, key, title, text).joinToString("\u0000")
    val hash = MessageDigest.getInstance("SHA-256").digest(name.toByteArray(Charsets.UTF_8)).copyOf(16)
    hash[6] = ((hash[6].toInt() and 0x0f) or 0x50).toByte()
    hash[8] = ((hash[8].toInt() and 0x3f) or 0x80).toByte()
    var msb = 0L
    var lsb = 0L
    for (i in 0 until 8) msb = (msb shl 8) or (hash[i].toLong() and 0xff)
    for (i in 8 until 16) lsb = (lsb shl 8) or (hash[i].toLong() and 0xff)
    return UUID(msb, lsb).toString()
  }

  fun isExpired(postedAt: Long, now: Long, maxAgeMs: Long): Boolean = now - postedAt > maxAgeMs
}
