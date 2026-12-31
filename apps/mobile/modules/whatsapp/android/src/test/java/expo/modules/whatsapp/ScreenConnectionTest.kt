package expo.modules.whatsapp

import org.junit.Assert.assertEquals
import org.junit.Test

class ScreenConnectionTest {
  private class Task(val at: Long, val work: () -> Unit)

  private val calls = mutableListOf<String>()
  private val tasks = mutableListOf<Task>()
  private var now = 0L
  private val screen = ScreenConnection(
    after = { delayMs, work ->
      val task = Task(now + delayMs, work).also { tasks.add(it) }
      ({ tasks.remove(task) })
    },
    suspend = { calls.add("suspend") },
    resume = { calls.add("resume") },
  )

  private fun advance(ms: Long) {
    now += ms
    val due = tasks.filter { it.at <= now }
    tasks.removeAll(due)
    due.forEach { it.work() }
  }

  private fun open() { screen.shown(); advance(0); calls.clear() }

  @Test fun leavingTheScreenEndsTheConnectionAfterTheGraceAndReturningTakesItBack() {
    open()
    screen.hidden()
    advance(ScreenConnection.GRACE_MS - 1)
    assertEquals(emptyList<String>(), calls)
    advance(1)
    assertEquals(listOf("suspend"), calls)
    screen.shown()
    advance(0)
    assertEquals(listOf("suspend", "resume"), calls)
  }

  @Test fun aQuickAppSwitchDoesNotCutTheConnection() {
    open()
    screen.hidden()
    advance(ScreenConnection.GRACE_MS - 1)
    screen.shown()
    advance(ScreenConnection.GRACE_MS)
    assertEquals(listOf("resume"), calls)
  }

  @Test fun aConnectionAcceptedOutOfTheScreenEndsAfterItsOwnGrace() {
    screen.connected()
    advance(ScreenConnection.GRACE_MS)
    assertEquals(listOf("suspend"), calls)
  }

  @Test fun aConnectionAcceptedOnScreenStays() {
    open()
    screen.connected()
    advance(ScreenConnection.GRACE_MS)
    assertEquals(emptyList<String>(), calls)
  }
}
