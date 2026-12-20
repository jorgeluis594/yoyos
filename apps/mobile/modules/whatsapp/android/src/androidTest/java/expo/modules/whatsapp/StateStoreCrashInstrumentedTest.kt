package expo.modules.whatsapp

import android.content.ContextWrapper
import android.os.Process
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

@RunWith(AndroidJUnit4::class)
class StateStoreCrashInstrumentedTest {
  private val base get() = InstrumentationRegistry.getInstrumentation().targetContext
  private val phase get() = InstrumentationRegistry.getArguments().getString("phase")
  private val runId get() = InstrumentationRegistry.getArguments().getString("runId")
  private fun root(phase: String, runId: String): File {
    val suffix = MessageDigest.getInstance("SHA-256").digest("$runId:$phase".toByteArray())
      .take(16).joinToString("") { "%02x".format(it) }
    return File(base.noBackupFilesDir, "state-test-$suffix")
  }
  private fun store(root: File, fault: ((String) -> Unit)? = null): NativeStateStore {
    val context = object : ContextWrapper(base) { override fun getNoBackupFilesDir() = root }
    return NativeStateStore(context, root.name.removePrefix("state-test-"), fault)
  }

  @Test fun crashAtPublicationBoundary() {
    val phase = phase ?: return
    val root = root(phase, requireNotNull(runId))
    var active = false
    val writer = store(root) { reached ->
      if (active && reached == phase) {
        val marker = File(root, "crashed")
        FileOutputStream(marker).use { it.write(phase.toByteArray()); it.fd.sync() }
        Process.killProcess(Process.myPid())
        Runtime.getRuntime().halt(137)
      }
    }
    writer.open()
    writer.registerFreshGeneration(StateStoreTestSupport.GENERATION)
    StateStoreTestSupport.succeeded(writer.beginFreshProtocolSession(StateStoreTestSupport.freshSessionRequest(StateStoreTestSupport.GENERATION)))
    active = true
    // One publication: a session change, two inbox rows and a capture, or none of them.
    writer.applyProtocolChanges(StateStoreTestSupport.applyRequest(
      "1", inbox = listOf("first", "second"), captures = mapOf(StateStoreTestSupport.captureId("a") to "capture"),
      changes = listOf(StateStoreTestSupport.prekeyStateChange())))
    fail("Crash phase was not reached: $phase")
  }

  @Test fun recoverAfterPublicationCrash() {
    val phase = phase ?: return
    val root = root(phase, requireNotNull(runId))
    assertEquals(phase, File(root, "crashed").readText())
    val recovered = store(root)
    val replaced = phase == "afterCommit" || phase == "response"
    val state = recovered.open()
    val file = File(root, "whatsapp/state.db")
    assertEquals(if (replaced) "2" else "1", state.getJSONObject("session").getString("sessionRevision"))
    assertEquals(if (replaced) 2 else 0, recovered.readInbox(100).size)
    assertEquals(if (replaced) 2L else 0L, StateStoreTestSupport.scalar(file, "SELECT COUNT(*) FROM inbox"))
    assertEquals(if (replaced) 1L else 0L, StateStoreTestSupport.scalar(file, "SELECT COUNT(*) FROM history_capture"))
    // inbox_bytes is the sum of the stored sizes after the crash, whichever side of the commit it fell on.
    assertEquals(StateStoreTestSupport.inboxSizes(file).sum(), StateStoreTestSupport.scalar(file, "SELECT inbox_bytes FROM meta"))
    assertEquals(0, state.getJSONArray("sessionKeysToDelete").length())
    assertEquals(true, store(root).canRestoreSession())
    assertFalse(File(root, "whatsapp/state.db.next").exists())
  }
}
