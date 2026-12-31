package expo.modules.whatsapp

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.whatsapp.go.bridge.Bridge
import expo.modules.whatsapp.go.bridge.Storage
import expo.modules.whatsapp.go.bridge.ProtocolStorage
import expo.modules.whatsapp.go.bridge.ProtocolSession
import expo.modules.whatsapp.go.bridge.ConnectionEvents
import expo.modules.whatsapp.go.bridge.ConnectionSession
import expo.modules.whatsapp.go.bridge.ImageOperation
import expo.modules.whatsapp.go.bridge.ImageSession
import android.net.Uri
import java.io.File
import org.json.JSONArray
import android.content.Context
import org.json.JSONObject
import android.app.NotificationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withContext

/**
 * The module's own serial queues; no function of the module runs on Expo's shared AsyncFunctionQueue.
 * Inbox functions have a queue apart from the connection ones, because `connect` and `logout` can wait
 * (15 s for a remote unlink) and the drain must not stall behind them. Image functions keep ImageOperations.
 */
internal object WhatsAppDispatchers {
  val control: CoroutineDispatcher = Executors.newSingleThreadExecutor { Thread(it, "whatsapp-control").apply { isDaemon = true } }.asCoroutineDispatcher()
  val inbox: CoroutineDispatcher = Executors.newSingleThreadExecutor { Thread(it, "whatsapp-inbox").apply { isDaemon = true } }.asCoroutineDispatcher()
  /** A send can last its whole time limit: nothing else waits behind it, and sends leave in call order. */
  val send: CoroutineDispatcher = Executors.newSingleThreadExecutor { Thread(it, "whatsapp-send").apply { isDaemon = true } }.asCoroutineDispatcher()
}

/** The storage callbacks Go uses, over the native writer. */
internal fun protocolStorage(writer: NativeStateStore) = object : ProtocolStorage {
  override fun readState(request: String): String = writer.readProtocolState(request)
  override fun applyChanges(request: String): String = writer.applyProtocolChanges(request)
  override fun readHistoryCaptures(request: String): String = writer.readHistoryCaptures(request)
  override fun beginFreshSession(request: String): String = writer.beginFreshProtocolSession(request)
}

internal fun openProtocolSession(
  writer: NativeStateStore, generationId: String, accountId: String,
  readRecoveryBytes: Long, newRecoveryBytes: Long,
): ProtocolSession {
  writer.registerGeneration(generationId, accountId)
  val result = Bridge.openProtocolStore(protocolStorage(writer), generationId, accountId, readRecoveryBytes, newRecoveryBytes)
  if (result?.session == null) {
    writer.retireGeneration()
    throw StateFailure(result?.code ?: "STORAGE_FAILED")
  }
  return result.session
}

internal class PublicConnectionEvents(private val forward: (String, Map<String, Any?>) -> Unit) : ConnectionEvents {
  private var active = true
  private var revoked = false
  override fun onConnectionEvent(value: String) {
    synchronized(this) {
      if (!active) return
      try {
        val envelope = JSONObject(value)
        if (envelope.getInt("contractVersion") != 1) return
        val event = envelope.getString("event")
        if (event !in setOf("qr", "connectionChanged", "error")) return
        val payload = envelope.getJSONObject("payload")
        if (event == "connectionChanged" && payload.optString("state") == "sessionExpired") revoked = true
        forward(event, payload.keys().asSequence().associateWith { payload.get(it) })
      } catch (_: Exception) { /* Invalid native events never reach JavaScript. */ }
    }
  }
  fun retire(): Boolean = synchronized(this) { active = false; revoked }
}

internal object ConnectionRuntime {
  val lock = Any()
  @Volatile var writer: NativeStateStore? = null
  @Volatile var session: ConnectionSession? = null
  var eventSink: PublicConnectionEvents? = null
  var prepared = false
  var revoked = false
  @Volatile var emit: ((String, Map<String, Any?>) -> Unit)? = null
  /** Coalesces `inboxChanged`: one emission waits at most until the next `readInbox`. */
  val inboxSignalled = AtomicBoolean(false)
  // Set once by ensureImages and never cleared. Image calls read it without the runtime lock: they start on Expo's shared
  // queue, which must not wait behind a `connect` or `logout` holding that lock.
  @Volatile var images: ImageSession? = null
  var imageBudget = 0L
  /** A limit change admitted to Go's image queue; `initialize` takes it under the same lock hold and awaits it after releasing the lock. */
  class PendingImageLimit(val operation: ImageOperation, val bytes: Long)
  var pendingImageLimit: PendingImageLimit? = null

  /**
   * The private image directory and its byte budget exist apart from any session, so complete
   * files stay reusable and deletable after disconnect or logout.
   */
  fun ensureImages(store: NativeStateStore, imageBytes: Long): String? {
    val current = images
    if (current != null) {
      if (imageBudget == imageBytes) return null
      // The change is ordered behind the cleanup of a cancelled download (Go's image queue) and must
      // not be awaited here: this runs under the runtime lock, which confirmations and disconnects share.
      // `imageBudget` is only updated once Go confirmed the change (initialize), so a failure retries.
      pendingImageLimit = PendingImageLimit(current.beginSetLimit(imageBytes), imageBytes)
      return null
    }
    val result = Bridge.openImages(store.imagesDirectory().path, imageBytes)
    val opened = result?.session ?: return bridgeCode(result?.code ?: "")
    images = opened
    imageBudget = imageBytes
    return null
  }

  /** The native writer, created once; its commits wake the drain with a payload-free event. */
  fun writerFor(context: Context): NativeStateStore = writer ?: NativeStateStore(context).also { store ->
    store.inboxListener = { signalInbox() }
    writer = store
  }

  private fun signalInbox() {
    val send = emit ?: return
    if (inboxSignalled.compareAndSet(false, true)) send("inboxChanged", emptyMap())
  }

  fun runtimeDestroyed() {
    emit = null
    inboxSignalled.set(false)
  }

  /** forLogout opens the stored session without network even after disconnect or revocation. */
  fun openConnection(context: Context, snapshot: JSONObject, forLogout: Boolean = false): String? {
    if (revoked && !forLogout) return "SESSION_EXPIRED"
    val store = writerFor(context)
    if (snapshot.optJSONObject("session") != null && !store.canRestoreSession()) { stop(); return "SESSION_STATE_INVALID" }
    if (session != null) return null
    val account = snapshot.optJSONObject("session")?.getString("accountId") ?: ""
    val generation = UUID.randomUUID().toString()
    val limits = snapshot.getJSONObject("options")
    val recovery = limits.getLong("maxRecoveryBufferBytes")
    try {
      if (account.isEmpty()) store.registerFreshGeneration(generation) else store.registerGeneration(generation, account)
      val sink = PublicConnectionEvents { event, fields -> emit?.invoke(event, fields) }
      val result = Bridge.openConnection(protocolStorage(store), sink, generation, account, store.recoveryReadBound(), recovery)
      if (result?.session == null) {
        sink.retire()
        store.retireGeneration()
        return bridgeCode(result?.code ?: "")
      }
      session = result.session
      images?.let { session?.attachImages(it) }
      eventSink = sink
      if (revoked) session?.markRevoked() // reopened only to log out: never connect to unlink it
      return null
    } catch (error: Exception) {
      store.retireGeneration()
      return publicError(error)
    }
  }

  // ---- App on screen ------------------------------------------------------------------------------

  private val screenQueue = Executors.newSingleThreadScheduledExecutor { Thread(it, "whatsapp-screen").apply { isDaemon = true } }
  private val observingScreen = AtomicBoolean(false)

  /** The connection only lives while the app is on screen; the stored session outlives it. */
  val screen = ScreenConnection(
    after = { delayMs, work ->
      val scheduled = screenQueue.schedule(work, delayMs, TimeUnit.MILLISECONDS)
      ({ scheduled.cancel(false) })
    },
    suspend = { synchronized(lock) { session?.suspend() } },
    resume = {
      // Read under the lock, resumed outside it: building the attempt must not hold up a disconnect.
      val code = synchronized(lock) { session }?.resume() ?: ""
      if (code.isNotEmpty()) emit?.invoke("error", mapOf("code" to code, "message" to "WhatsApp connection failed"))
    },
  )

  /**
   * Follows the whole process, so a rotation or another screen of the app changes nothing, and `stop`
   * rather than `pause`, so a permission dialog does not cut the connection.
   */
  fun observeScreen() {
    if (!observingScreen.compareAndSet(false, true)) return
    Handler(Looper.getMainLooper()).post {
      ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
        override fun onStart(owner: LifecycleOwner) = screen.shown()
        override fun onStop(owner: LifecycleOwner) = screen.hidden()
      })
    }
  }

  /** Versions up to 1.4 created this channel for their permanent notification; Android keeps it in the settings otherwise. */
  fun removeServiceChannel(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    context.getSystemService(NotificationManager::class.java)?.deleteNotificationChannel("whatsapp-connection")
  }

  fun stop() {
    if (eventSink?.retire() == true) revoked = true
    eventSink = null
    val hadSession = session != null
    if (session?.close() == true) revoked = true
    writer?.retireGeneration()
    session = null
    if (hadSession) emit?.invoke("connectionChanged", mapOf("state" to "disconnected"))
  }
}

private fun publicError(error: Exception): String = when ((error as? StateFailure)?.code) {
  "INVALID_INPUT", "INVALID_REQUEST" -> "INVALID_INPUT"
  "SESSION_STATE_INVALID", "STATE_INVALID" -> "SESSION_STATE_INVALID"
  "SESSION_STORAGE_LIMIT_REACHED", "SESSION_FULL" -> "SESSION_STORAGE_LIMIT_REACHED"
  "BUFFER_FULL" -> "RECOVERY_BUFFER_FULL"
  "STORAGE_FAILED", "STALE_GENERATION", "SESSION_REVISION_MISMATCH" -> "SESSION_STORAGE_FAILED"
  else -> "NATIVE_CALL_FAILED"
}
private fun bridgeCode(code: String): String = when (code) {
  "INVALID_INPUT", "NOT_INITIALIZED", "SESSION_STATE_INVALID", "SESSION_STORAGE_FAILED", "SESSION_STORAGE_LIMIT_REACHED", "RECOVERY_BUFFER_FULL" -> code
  else -> "NATIVE_CALL_FAILED"
}
private fun imageCode(code: String): String = when (code) {
  "INVALID_INPUT", "NOT_INITIALIZED", "IMAGE_UNAVAILABLE", "ACCOUNT_NOT_CONNECTED", "STORAGE_LIMIT_REACHED",
  "IMAGE_DOWNLOAD_FAILED", "IMAGE_DELETE_FAILED" -> code
  else -> "NATIVE_CALL_FAILED"
}
private fun failure(code: String): Map<String, Any?> = mapOf("success" to false, "error" to mapOf("code" to code))
private fun success(data: Any? = null): Map<String, Any?> = mapOf("success" to true, "data" to data)

class WhatsAppModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WhatsApp")
    Events("qr", "connectionChanged", "inboxChanged", "error")
    ConnectionRuntime.emit = { event, payload -> this@WhatsAppModule.sendEvent(event, payload) }

    OnCreate {
      appContext.reactContext?.let { ConnectionRuntime.removeServiceChannel(it) }
      ConnectionRuntime.observeScreen()
    }

    AsyncFunction("initialize") Coroutine { options: Map<String, Any?> -> withContext(WhatsAppDispatchers.control) {
      var limit: ConnectionRuntime.PendingImageLimit? = null
      var mutated = false
      val initialized = synchronized(ConnectionRuntime.lock) {
        ConnectionRuntime.pendingImageLimit = null
        // Taken under the same lock hold as the work that created it, so an interleaved initialize
        // can neither overwrite it nor await another call's operation.
        val result = run {
        try {
          val context = appContext.reactContext ?: return@run failure("MODULE_UNAVAILABLE")
          val writer = ConnectionRuntime.writerFor(context)
          var snapshot = writer.open()
          if (options.keys.any { it !in setOf("maxRecoveryBufferBytes", "maxImageStorageBytes") }) return@run failure("INVALID_INPUT")
          val saved = snapshot.getJSONObject("options")
          val requested = mapOf(
            "maxRecoveryBufferBytes" to (options["maxRecoveryBufferBytes"] ?: 10L * 1024 * 1024),
            "maxImageStorageBytes" to (options["maxImageStorageBytes"] ?: 50L * 1024 * 1024),
          )
          for ((key, raw) in requested) {
            val value = raw as? Number ?: return@run failure("INVALID_INPUT")
            val integer = value.toLong()
            if (integer <= 0 || integer > 9007199254740991L || integer.toDouble() != value.toDouble()) return@run failure("INVALID_INPUT")
          }
          val recovery = (requested["maxRecoveryBufferBytes"] as Number).toLong()
          val image = (requested["maxImageStorageBytes"] as Number).toLong()
          if (recovery != saved.getLong("maxRecoveryBufferBytes") || image != saved.getLong("maxImageStorageBytes")) {
            if (ConnectionRuntime.revoked) return@run failure("INVALID_INPUT")
            if (ConnectionRuntime.session?.canUpdateOptions() == false) return@run failure("INVALID_INPUT")
            mutated = true // from here a failure may already have published: never report it as a refusal
            ConnectionRuntime.stop()
            writer.updateOptions(recovery, image)
            snapshot = writer.open()
          }
          ConnectionRuntime.prepared = true
          ConnectionRuntime.ensureImages(writer, image)?.let { return@run failure(it) }
          if (ConnectionRuntime.revoked) return@run success(mapOf("state" to "sessionExpired"))
          ConnectionRuntime.openConnection(context, snapshot)?.let { return@run failure(it) }
          val session = ConnectionRuntime.session ?: return@run failure("NATIVE_CALL_FAILED")
          val state = mutableMapOf<String, Any?>("state" to session.state())
          session.connectedAccount().takeIf { it.isNotEmpty() }?.let { state["accountId"] = it }
          session.connectedPhoneNumber().takeIf { it.isNotEmpty() }?.let { state["phoneNumber"] = it }
          session.currentQR().takeIf { it.isNotEmpty() }?.let { qr ->
            val value = JSONObject(qr)
            state["qr"] = mapOf("value" to value.getString("value"), "expiresAt" to value.getLong("expiresAt"))
          }
          success(state)
        } catch (error: Exception) { ConnectionRuntime.stop(); failure(publicError(error)) }
        }
        limit = ConnectionRuntime.pendingImageLimit
        ConnectionRuntime.pendingImageLimit = null
        result
      }
      // Success is reported only after a reduced or raised image limit took effect, i.e. after the
      // cancelled download's cleanup; the writer and the runtime lock are free while this waits.
      val code = try { limit?.operation?.outcome()?.code ?: "" } catch (_: Exception) { "NATIVE_CALL_FAILED" }
      if (initialized["success"] == true && limit != null && code.isEmpty()) {
        synchronized(ConnectionRuntime.lock) { ConnectionRuntime.imageBudget = limit.bytes }
      }
      when {
        initialized["success"] == true && code.isNotEmpty() -> failure(imageCode(code))
        // INVALID_INPUT means "refused before anything changed"; after the options were published or
        // the session stopped it would make the client keep believing in the old options.
        mutated && ((initialized["error"] as? Map<*, *>)?.get("code") == "INVALID_INPUT") -> failure("NATIVE_CALL_FAILED")
        else -> initialized
      }
    } }

    AsyncFunction("connect") Coroutine { -> withContext(WhatsAppDispatchers.control) {
      synchronized(ConnectionRuntime.lock) {
        if (!ConnectionRuntime.prepared) return@synchronized failure("NOT_INITIALIZED")
        try {
          val context = appContext.reactContext ?: return@synchronized failure("MODULE_UNAVAILABLE")
          val writer = ConnectionRuntime.writer ?: return@synchronized failure("NOT_INITIALIZED")
          if (ConnectionRuntime.revoked) return@synchronized failure("SESSION_EXPIRED")
          ConnectionRuntime.openConnection(context, writer.open())?.let { return@synchronized failure(it) }
          val code = ConnectionRuntime.session?.connect() ?: "NOT_INITIALIZED"
          if (code.isEmpty()) { ConnectionRuntime.screen.connected(); success() } else failure(code)
        } catch (error: Exception) { ConnectionRuntime.stop(); failure(publicError(error)) }
      }
    } }

    AsyncFunction("disconnect") Coroutine { -> withContext(WhatsAppDispatchers.control) {
      synchronized(ConnectionRuntime.lock) {
        if (!ConnectionRuntime.prepared) failure("NOT_INITIALIZED") else {
          try { ConnectionRuntime.stop(); success() } catch (error: Exception) { failure(publicError(error)) }
        }
      }
    } }

    AsyncFunction("logout") Coroutine { -> withContext(WhatsAppDispatchers.control) {
      synchronized(ConnectionRuntime.lock) {
        if (!ConnectionRuntime.prepared) failure("NOT_INITIALIZED") else {
          try {
            val writer = ConnectionRuntime.writer ?: return@synchronized failure("NOT_INITIALIZED")
            // After disconnect or revocation there is no Go session: open the stored one (no network)
            // so its verifiable mappings are completed before the credentials go. Unreadable credentials
            // (SESSION_STATE_INVALID) cannot be resolved and still allow retirement; any other failure keeps them.
            if (ConnectionRuntime.session == null && writer.open().optJSONObject("session") != null) {
              val context = appContext.reactContext ?: return@synchronized failure("MODULE_UNAVAILABLE")
              val opened = ConnectionRuntime.openConnection(context, writer.open(), forLogout = true)
              if (opened != null && opened != "SESSION_STATE_INVALID") {
                if (ConnectionRuntime.revoked) ConnectionRuntime.emit?.invoke("connectionChanged", mapOf("state" to "sessionExpired"))
                return@synchronized failure(opened)
              }
            }
            // Go stops reception, completes verifiable mappings and asks WhatsApp to unlink (15 s).
            val remote = ConnectionRuntime.session?.logout() ?: "REMOTE_LOGOUT_UNCONFIRMED"
            ConnectionRuntime.stop()
            // Any other code means nothing was unlinked or retired; credentials stay.
            if (remote.isNotEmpty() && remote != "REMOTE_LOGOUT_UNCONFIRMED") {
              // stop() announced disconnected; a revoked session is still sessionExpired.
              if (ConnectionRuntime.revoked) ConnectionRuntime.emit?.invoke("connectionChanged", mapOf("state" to "sessionExpired"))
              return@synchronized failure(bridgeCode(remote))
            }
            val hadSession = writer.open().optJSONObject("session") != null
            writer.endSession()
            ConnectionRuntime.revoked = false
            if (hadSession && remote.isNotEmpty()) failure("REMOTE_LOGOUT_UNCONFIRMED") else success()
          } catch (error: Exception) { failure(publicError(error)) }
        }
      }
    } }

    OnDestroy { synchronized(ConnectionRuntime.lock) { ConnectionRuntime.runtimeDestroyed() } }

    // The inbox functions never take the runtime lock: a `logout` waiting for the remote unlink must not stall the drain.
    AsyncFunction("readInbox") Coroutine { limit: Int -> withContext(WhatsAppDispatchers.inbox) {
      val writer = ConnectionRuntime.writer
      if (writer == null) failure("NOT_INITIALIZED") else try {
        // Cleared before reading: an entry committed after this read signals again.
        ConnectionRuntime.inboxSignalled.set(false)
        success(mapOf("entries" to writer.readInbox(limit).map { (sequence, payload) -> mapOf("sequence" to sequence, "payload" to payload) }))
      } catch (error: Exception) { failure(publicError(error)) }
    } }

    AsyncFunction("deleteInboxEntries") Coroutine { sequences: List<Long> -> withContext(WhatsAppDispatchers.inbox) {
      val writer = ConnectionRuntime.writer
      if (writer == null) failure("NOT_INITIALIZED") else try {
        val inboxBytes = writer.deleteInboxEntries(sequences)
        // Wakes a reception paused for capacity; Go only records the number, it never blocks here.
        runCatching { ConnectionRuntime.session?.inboxBytesChanged(inboxBytes) }
        success()
      } catch (error: Exception) { failure(publicError(error)) }
    } }

    AsyncFunction("completeMessages") Coroutine { request: String -> withContext(WhatsAppDispatchers.inbox) {
      try {
        val response = Bridge.completeMessages(request)
        if (response.isEmpty()) failure("INVALID_INPUT") else success(response)
      } catch (_: Exception) { failure("NATIVE_CALL_FAILED") }
    } }

    AsyncFunction("newOutgoingMessage") Coroutine { request: String -> withContext(WhatsAppDispatchers.inbox) {
      try {
        val response = Bridge.createOutgoingMessage(request)
        if (response.isEmpty()) failure("INVALID_INPUT") else success(response)
      } catch (_: Exception) { failure("NATIVE_CALL_FAILED") }
    } }

    // No runtime lock: disconnect, logout and the inbox do not wait for a send, and retiring the connection cancels it.
    AsyncFunction("sendText") Coroutine { request: String -> withContext(WhatsAppDispatchers.send) {
      val session = ConnectionRuntime.session
      if (session == null) failure("NOT_INITIALIZED") else try {
        val response = session.sendText(request)
        if (response.isEmpty()) failure("INVALID_INPUT") else success(response)
      } catch (_: Exception) { failure("NATIVE_CALL_FAILED") }
    } }

    // Image calls can block for a whole download (60 s) and may wait in Go's own queue. Expo's default
    // AsyncFunction queue is one thread shared by every function and module, so the long wait runs
    // elsewhere (ImageOperations): readInbox, disconnect and logout never wait behind a
    // download, and a disconnect cancels the transfer immediately. Admission order, which Go fixes in
    // beginDownload/beginDelete, follows call order because one dedicated thread admits. Go returns
    // the published file path, never its bytes.
    AsyncFunction("downloadImage") Coroutine { reference: Map<String, Any?> ->
      val images = ConnectionRuntime.images
      val messageId = reference["messageId"] as? String
      val downloadReference = reference["downloadReference"] as? String
      when {
        images == null -> failure("NOT_INITIALIZED")
        messageId == null || downloadReference == null -> failure("INVALID_INPUT")
        else -> ImageOperations.run({ images.beginDownload(messageId, downloadReference) }) { operation ->
          try {
            val result = operation.outcome()
            when {
              result == null -> failure("NATIVE_CALL_FAILED")
              result.code.isNotEmpty() -> failure(imageCode(result.code))
              else -> success(mapOf("uri" to Uri.fromFile(File(result.path)).toString(), "mimeType" to result.mimeType, "size" to result.size))
            }
          } catch (_: Exception) { failure("NATIVE_CALL_FAILED") }
        }
      }
    }
    AsyncFunction("deleteDownloadedImage") Coroutine { messageId: String ->
      val images = ConnectionRuntime.images
      if (images == null) failure("NOT_INITIALIZED") else ImageOperations.run({ images.beginDelete(messageId) }) { operation ->
        try {
          val code = operation.outcome().code
          if (code.isEmpty()) success() else failure(imageCode(code))
        } catch (_: Exception) { failure("NATIVE_CALL_FAILED") }
      }
    }

    AsyncFunction("probe") Coroutine { value: String, failCallback: Boolean -> withContext(WhatsAppDispatchers.control) {
      try {
        val result = Bridge.probe(object : Storage {
          override fun commit(value: String): String {
            if (failCallback) throw Exception("probe callback failed")
            return value
          }
        }, value)
        when {
          result == null -> mapOf("status" to "error", "code" to "NATIVE_CALL_FAILED")
          result.code.isNotEmpty() -> mapOf("status" to "error", "code" to result.code)
          else -> mapOf("status" to "ok", "value" to result.value)
        }
      } catch (_: Exception) {
        mapOf("status" to "error", "code" to "NATIVE_CALL_FAILED")
      }
    } }
  }
}
