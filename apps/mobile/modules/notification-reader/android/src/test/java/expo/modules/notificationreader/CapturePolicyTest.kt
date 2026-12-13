package expo.modules.notificationreader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CapturePolicyTest {
  private val config = CaptureConfig(
    enabled = true,
    ownerKey = "user-1:company-1",
    packages = setOf("com.example.wallet"),
    maxAgeMs = 3_600_000,
  )

  @Test fun capturesOnlyConfiguredPackagesWhileEnabled() {
    assertTrue(CapturePolicy.shouldCapture("com.example.wallet", false, false, config))
    assertFalse(CapturePolicy.shouldCapture("com.whatsapp", false, false, config))
  }

  @Test fun ignoresGroupSummariesAndOngoingNotifications() {
    assertFalse(CapturePolicy.shouldCapture("com.example.wallet", true, false, config))
    assertFalse(CapturePolicy.shouldCapture("com.example.wallet", false, true, config))
  }

  @Test fun ignoresEverythingWhenDisabled() {
    val disabled = config.copy(enabled = false)
    assertFalse(CapturePolicy.shouldCapture("com.example.wallet", false, false, disabled))
    assertFalse(CapturePolicy.shouldCapture("com.example.wallet", false, false, CaptureConfig.DISABLED))
  }

  @Test fun sameNotificationContentGivesTheSameId() {
    val first = CapturePolicy.captureId("com.example.wallet", "0|key|1", "Yape!", "Juan te yapeó S/ 25")
    val second = CapturePolicy.captureId("com.example.wallet", "0|key|1", "Yape!", "Juan te yapeó S/ 25")
    assertEquals(first, second)
    assertTrue(Regex("^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").matches(first))
  }

  // Android re-posts an updated notification under the same key with a new postTime; postTime is not an input.
  @Test fun updateOfTheSameNotificationWithNewPostTimeKeepsTheId() {
    val posted = CapturePolicy.captureId("com.example.wallet", "0|key|1", "Yape!", "Juan te yapeó S/ 25")
    val updated = CapturePolicy.captureId("com.example.wallet", "0|key|1", "Yape!", "Juan te yapeó S/ 25")
    assertEquals(posted, updated)
  }

  @Test fun differentTextUnderTheSameKeyGivesANewId() {
    val first = CapturePolicy.captureId("com.example.wallet", "0|key|1", "Yape!", "Juan te yapeó S/ 25")
    val second = CapturePolicy.captureId("com.example.wallet", "0|key|1", "Yape!", "Juan te yapeó S/ 30")
    assertNotEquals(first, second)
    assertNotEquals(first, CapturePolicy.captureId("com.example.wallet", "0|key|2", "Yape!", "Juan te yapeó S/ 25"))
  }

  @Test fun expiresEntriesOlderThanMaxAge() {
    val now = 10_000_000L
    assertTrue(CapturePolicy.isExpired(now - 3_600_001, now, 3_600_000))
    assertFalse(CapturePolicy.isExpired(now - 3_600_000, now, 3_600_000))
    assertFalse(CapturePolicy.isExpired(now, now, 3_600_000))
  }

  @Test fun taskConfigIsAllowedInForegroundWithBoundedTimeout() {
    assertEquals("notification-reader-captured", CapturePolicy.TASK_NAME)
    assertEquals(30_000L, CapturePolicy.TASK_TIMEOUT_MS)
    assertTrue(CapturePolicy.TASK_ALLOWED_IN_FOREGROUND)
    assertEquals(100, CapturePolicy.MAX_ENTRIES)
  }
}
