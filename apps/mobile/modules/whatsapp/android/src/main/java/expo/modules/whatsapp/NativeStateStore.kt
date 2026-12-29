package expo.modules.whatsapp

import android.content.Context
import android.os.Build
import android.os.UserManager
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.system.Os
import android.system.ErrnoException
import android.system.OsConstants
import android.util.Base64
import expo.modules.whatsapp.go.bridge.Bridge
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.SecureRandom
import java.util.concurrent.locks.ReentrantLock
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal class StateFailure(val code: String, cause: Throwable? = null) : Exception(code, cause)

/** Native-only snapshot writer. Callers hold no mutable copy of the published state. */
internal class NativeStateStore(private val context: Context, keySpaceSuffix: String = "", private val fault: ((String) -> Unit)? = null) {
  private val keySpace = if (keySpaceSuffix.isEmpty()) "yoyos.whatsapp" else {
    require(Regex("[0-9a-f]{32}").matches(keySpaceSuffix))
    "yoyos.whatsapp.test.$keySpaceSuffix"
  }
  private val directory = File(context.noBackupFilesDir, "whatsapp")
  private val published = File(directory, "state.db")
  private val temporary = File(directory, "state.db.next")
  private val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  // All mutable writer state is guarded by GLOBAL_LOCK. Do not add instance-monitor
  // synchronization: callers such as applyProtocolChanges take GLOBAL_LOCK first.
  private var current: JSONObject? = null
  // The database handle and the data key are replaced under DB_SWAP, which inbox operations hold while they use
  // them; inbox operations never take GLOBAL_LOCK once the store is open, so a long session commit cannot stall them.
  private val dbSwap = Any()
  @Volatile private var database: StateDatabase? = null
  @Volatile private var dataKey: SecretKey? = null
  @Volatile private var storeId = ""
  /** Called after a commit that inserted inbox rows. Runs under GLOBAL_LOCK: it must only signal. */
  @Volatile var inboxListener: (() -> Unit)? = null
  private var recoveryId = ""
  private var revision = BigInteger.ZERO
  @Volatile private var readBudget = DEFAULT_BUFFER
  private var uncertain = false
  private var sessionUsable = true
  private var registeredGeneration: String? = null
  private var registeredAccount: String? = null
  private var observedPublication = -1L

  // The secure creation record is a Keystore-backed encrypted file. Its key is created before
  // the first state key; a partial record cannot be mistaken for an empty installation.
  private val recordFile get() = File(directory, "creation.bin")
  private val recordNext get() = File(directory, "creation.next")
  private val recordAlias = "$keySpace.creation-key"
  private val markerPrefix = "$keySpace.creation."
  private val readyPrefix = "$keySpace.ready."
  private fun marker(store: String, recovery: String) = "$markerPrefix$store.$recovery"
  private fun alias(id: String) = "$keySpace.key.$id"

  fun open(): JSONObject {
    GLOBAL_LOCK.lock()
    try { return JSONObject(snapshot().toString()) } finally { GLOBAL_LOCK.unlock() }
  }

  /** The cached published state, loaded once per publication. Callers hold GLOBAL_LOCK and must not mutate it. */
  private fun snapshot(): JSONObject {
    GLOBAL_LOCK.lock()
    try {
      if (Build.VERSION.SDK_INT >= 24 && !context.getSystemService(UserManager::class.java).isUserUnlocked) throw StateFailure("STORAGE_FAILED")
      if (uncertain) { current = null; uncertain = false }
      if (observedPublication == publication) current?.let { return it }
      current = null
      closeDatabase()
      val hasDirectory = existsChecked(directory)
      if (!hasDirectory && !directory.mkdirs()) throw StateFailure("STORAGE_FAILED")
      val record = readRecord()
      if (record == null) {
        val aliases = mutableListOf<String>()
        val names = keys.aliases()
        while (names.hasMoreElements()) aliases.add(names.nextElement())
        if (aliases.any { it.startsWith(readyPrefix) } || existsChecked(published)) throw StateFailure("SESSION_STATE_INVALID")
        val markers = aliases.filter { it.startsWith(markerPrefix) }
        if (markers.size > 1) throw StateFailure("SESSION_STATE_INVALID")
        removeTemp(recordNext)
        if (markers.size == 1) {
          val parts = markers.single().removePrefix(markerPrefix).split('.')
          if (parts.size != 2 || !ID.matches(parts[0]) || !ID.matches(parts[1])) throw StateFailure("SESSION_STATE_INVALID")
          removeTemp(temporary)
          storeId = parts[0]; recoveryId = parts[1]; readBudget = DEFAULT_BUFFER
          val pending = JSONObject().put("status", "creating").put("storeId", storeId)
            .put("recoveryKeyId", recoveryId).put("readBudget", readBudget)
            .put("provisionalSessionKeyId", JSONObject.NULL)
          ensureKey(recordAlias)
          writeRecord(pending)
          return snapshot()
        }
        if (existsChecked(temporary)) throw StateFailure("SESSION_STATE_INVALID")
        if (hasDirectory) {
          val entries = directory.listFiles() ?: throw StateFailure("STORAGE_FAILED")
          if (entries.isNotEmpty()) throw StateFailure("SESSION_STATE_INVALID")
        }
        return create()
      }
      storeId = record.getString("storeId")
      recoveryId = record.getString("recoveryKeyId")
      readBudget = record.getLong("readBudget")
      if (!keys.containsAlias(marker(storeId, recoveryId))) throw StateFailure("SESSION_STATE_INVALID")
      if (existsChecked(published)) {
        when (try { StateDatabase.format(published) } catch (e: Exception) { throw StateFailure("SESSION_STATE_INVALID") }) {
          StoreFormat.CURRENT -> Unit
          StoreFormat.UNKNOWN -> throw StateFailure("SESSION_STATE_INVALID")
          StoreFormat.LEGACY -> { discardLegacyStore(record); return snapshot() }
        }
        val state = readSnapshot(readBudget)
        if (record.getString("status") == "creating") {
          ensureNamedKey(readyPrefix + storeId)
          writeRecord(record.put("status", "ready"))
        } else if (!keys.containsAlias(readyPrefix + storeId)) throw StateFailure("SESSION_STATE_INVALID")
        removeTemp(temporary)
        removeTemp(recordNext)
        ensureImagesDirectory()
        current = state
        observedPublication = publication
        try {
          cleanupProvisional(record, state)
          if (state.getJSONArray("sessionKeysToDelete").length() > 0) {
            endSession()
            return snapshot()
          }
        } catch (e: Exception) {
          current = null
          throw e
        }
        return current ?: snapshot()
      }
      if (record.getString("status") != "creating") throw StateFailure("SESSION_STATE_INVALID")
      removeTemp(temporary)
      ensureKey(recoveryId)
      val state = emptyState()
      createDatabase(state)
      fault?.invoke("initialPublication")
      ensureNamedKey(readyPrefix + storeId)
      writeRecord(record.put("status", "ready"))
      ensureImagesDirectory()
      current = state
      observedPublication = publication
      return state
    } finally { GLOBAL_LOCK.unlock() }
  }

  fun commit(expectedRevision: String, change: (JSONObject) -> JSONObject): JSONObject {
    GLOBAL_LOCK.lock()
    try {
      val before = snapshot()
      val old = JSONObject(before.toString())
      val originalSession = old.opt("session")?.toString()
      if (parseRevision(expectedRevision) != revision) throw StateFailure("SESSION_REVISION_MISMATCH")
      if (revision == MAX_REVISION) throw StateFailure("STATE_INVALID")
      val next = change(old)
      val requested = next.getJSONObject("options").getLong("maxRecoveryBufferBytes")
      val nextBound = maxOf(readBudget, requested)
      val nextRevision = revision + BigInteger.ONE
      validateState(next, nextRevision, nextBound, !sessionUsable && next.opt("session")?.toString() == originalSession)
      if (nextBound != readBudget) {
        // Raised before publishing: a larger bound than the published state needs is harmless, a smaller one is not.
        val record = readRecord() ?: throw StateFailure("SESSION_STATE_INVALID")
        writeRecord(record.put("readBudget", nextBound))
        readBudget = nextBound
      }
      val sessionChanged = next.opt("session")?.toString() != before.opt("session")?.toString()
      // The cache gets its own copy: the caller may keep and mutate the objects it built.
      persist(JSONObject(next.toString()), nextRevision, sessionChanged)
      return JSONObject(next.toString())
    } catch (e: Exception) {
      current = null
      throw e
    } finally { GLOBAL_LOCK.unlock() }
  }

  /** [armReceive] publishes the receive intent in the same revision as the session (QR linking). */
  fun beginSession(accountId: String, protocolBytes: ByteArray, armReceive: Boolean = false) {
    GLOBAL_LOCK.lock()
    try {
      registeredGeneration = null
      registeredAccount = null
      val state = open()
      if (protocolBytes.size > SESSION_LIMIT) throw StateFailure("SESSION_STORAGE_LIMIT_REACHED")
      if (state.opt("session") != JSONObject.NULL || state.getJSONArray("sessionKeysToDelete").length() != 0) throw StateFailure("SESSION_STATE_INVALID")
      if (!ACCOUNT.matches(accountId)) throw StateFailure("INVALID_INPUT")
      if (revision == MAX_REVISION) throw StateFailure("STATE_INVALID")
      val protocol = parseObject(protocolBytes)
      exact(protocol, "protocolSchemaVersion", "records")
      if (protocol.get("protocolSchemaVersion") !is Number || protocol.get("protocolSchemaVersion").toString() != "1" || protocol.get("records") !is JSONArray) throw StateFailure("SESSION_STATE_INVALID")
      val record = readRecord() ?: throw StateFailure("SESSION_STATE_INVALID")
      val id = newId()
      writeRecord(record.put("provisionalSessionKeyId", id))
      fault?.invoke("provisionalRecord")
      ensureKey(id)
      fault?.invoke("sessionKey")
      val nextRevision = revision + BigInteger.ONE
      val aad = sessionAad(storeId, accountId, id, nextRevision.toString())
      val (nonce, ciphertext) = encrypt(id, protocolBytes, aad)
      val session = JSONObject().put("accountId", accountId).put("sessionKeyId", id).put("sessionRevision", nextRevision.toString())
        .put("nonceBase64", b64(nonce)).put("ciphertextBase64", b64(ciphertext))
      commit(revision.toString()) {
        it.put("session", session)
        if (armReceive) it.put("androidService", JSONObject().put("receiveRequested", true).put("accountId", accountId)) else it
      }
      fault?.invoke("sessionPublished")
      val committedRecord = readRecord() ?: throw StateFailure("SESSION_STATE_INVALID")
      writeRecord(committedRecord.put("provisionalSessionKeyId", JSONObject.NULL))
    } catch (e: Exception) {
      current = null // the next read reloads and cleans up a provisional key left behind
      throw e
    } finally { GLOBAL_LOCK.unlock() }
  }

  /**
   * The reliable read bound of the container: the largest recovery budget it ever accepted. It never
   * shrinks when the budget is reduced, so a snapshot that still holds the excess stays readable
   * (and can be drained), while the bound stays finite. Go decodes responses against it.
   */
  fun recoveryReadBound(): Long {
    GLOBAL_LOCK.lock()
    try {
      open()
      return readBudget
    } finally { GLOBAL_LOCK.unlock() }
  }

  fun canRestoreSession(): Boolean {
    GLOBAL_LOCK.lock()
    try {
      open()
      return sessionUsable
    } finally { GLOBAL_LOCK.unlock() }
  }

  /** Called by the native connection controller before opening the Go store. */
  fun registerGeneration(generationId: String, accountId: String) {
    GLOBAL_LOCK.lock()
    try {
      val snapshot = open()
      if (generationId.isEmpty() || !ACCOUNT.matches(accountId) ||
        snapshot.optJSONObject("session")?.getString("accountId") != accountId) throw StateFailure("STALE_GENERATION")
      registeredGeneration = generationId
      registeredAccount = accountId
    } finally { GLOBAL_LOCK.unlock() }
  }

  fun registerFreshGeneration(generationId: String) {
    GLOBAL_LOCK.lock()
    try {
      val snapshot = open()
      if (generationId.isEmpty() || snapshot.optJSONObject("session") != null) throw StateFailure("STALE_GENERATION")
      registeredGeneration = generationId
      registeredAccount = null
    } finally { GLOBAL_LOCK.unlock() }
  }

  fun retireGeneration() {
    GLOBAL_LOCK.lock()
    try { registeredGeneration = null; registeredAccount = null } finally { GLOBAL_LOCK.unlock() }
  }

  /** The durable receive intent, or null when the container has none (never prepared, iOS-shaped or logged out). */
  fun receiveIntent(): ReceiveIntent? {
    GLOBAL_LOCK.lock()
    try {
      val service = open().optJSONObject("androidService") ?: return null
      return ReceiveIntent(service.getBoolean("receiveRequested"), if (service.isNull("accountId")) null else service.getString("accountId"))
    } finally { GLOBAL_LOCK.unlock() }
  }

  /** Arms reception for the stored session of [accountId]. Throws when the session is absent or belongs to another account. */
  fun armReceiveIntent(accountId: String) {
    GLOBAL_LOCK.lock()
    try {
      val snapshot = open()
      if (!ACCOUNT.matches(accountId) || snapshot.optJSONObject("session")?.getString("accountId") != accountId) throw StateFailure("STALE_GENERATION")
      val current = receiveIntent()
      if (current?.receiveRequested == true && current.accountId == accountId) return
      commit(revision.toString()) { it.put("androidService", JSONObject().put("receiveRequested", true).put("accountId", accountId)) }
    } finally { GLOBAL_LOCK.unlock() }
  }

  /**
   * Durably withdraws the intent. Returns normally only after the new revision is published (or when
   * nothing was armed); a storage failure propagates so callers never claim a retirement that did not happen.
   */
  fun withdrawReceiveIntent() {
    GLOBAL_LOCK.lock()
    try {
      if (receiveIntent()?.receiveRequested != true) return
      commit(revision.toString()) { it.put("androidService", JSONObject().put("receiveRequested", false).put("accountId", JSONObject.NULL)) }
    } finally { GLOBAL_LOCK.unlock() }
  }

  fun updateOptions(maxRecoveryBufferBytes: Long, maxImageStorageBytes: Long): String {
    GLOBAL_LOCK.lock()
    try {
      if (maxRecoveryBufferBytes !in 1L..9007199254740991L || maxImageStorageBytes !in 1L..9007199254740991L) throw StateFailure("INVALID_REQUEST")
      val snapshot = open()
      val old = snapshot.getJSONObject("options")
      if (old.getLong("maxRecoveryBufferBytes") == maxRecoveryBufferBytes && old.getLong("maxImageStorageBytes") == maxImageStorageBytes) return revision.toString()
      commit(revision.toString()) { state ->
        state.put("options", JSONObject().put("maxRecoveryBufferBytes", maxRecoveryBufferBytes).put("maxImageStorageBytes", maxImageStorageBytes))
      }
      return revision.toString()
    } finally { GLOBAL_LOCK.unlock() }
  }

  fun beginFreshProtocolSession(request: String): String = protocolResponse {
    if (request.toByteArray(Charsets.UTF_8).size > SESSION_LIMIT + 1024) throw StateFailure("INVALID_REQUEST")
    val input = parseProtocolRequest(request)
    exact(input, "contractVersion", "generationId", "accountId", "device")
    if (input.get("contractVersion") !is Number || input.get("contractVersion").toString() != "1") throw StateFailure("INVALID_REQUEST")
    val generation = input.getString("generationId")
    val account = input.getString("accountId")
    if (generation.isEmpty() || !ACCOUNT.matches(account)) throw StateFailure("INVALID_REQUEST")
    val device = input.getJSONObject("device")
    exact(device, "recordType", "recordKey", "valueBase64")
    if (device.getString("recordType") != "device") throw StateFailure("INVALID_REQUEST")
    validateProtocolChange(JSONObject(device.toString()).put("operation", "put"))
    if (!Bridge.validateProtocolChange("put", device.getString("recordType"), device.getString("recordKey"), device.getString("valueBase64"))) throw StateFailure("INVALID_REQUEST")
    val value = parseObject(decode(device.getString("valueBase64"), SESSION_LIMIT))
    if (deviceAccount(value.getString("lid")) != account || value.getString("id").isEmpty()) throw StateFailure("INVALID_REQUEST")
    val protocol = JSONObject().put("protocolSchemaVersion", 1).put("records", JSONArray().put(device))
    validateProtocolRecords(protocol.getJSONArray("records"), account)
    GLOBAL_LOCK.lock()
    try {
      if (registeredGeneration != generation || (registeredAccount != null && registeredAccount != account)) throw StateFailure("STALE_GENERATION")
      val existing = open().optJSONObject("session")
      if (existing == null) {
        try { beginSession(account, protocol.toString().toByteArray(Charsets.UTF_8), armReceive = true) }
        finally { registeredGeneration = generation; registeredAccount = null }
      }
      else {
        if (!sessionUsable || existing.getString("accountId") != account ||
          decryptProtocol(existing).getJSONArray("records").toString() != protocol.getJSONArray("records").toString()) throw StateFailure("STALE_GENERATION")
      }
      registerGeneration(generation, account)
      val final = open().getJSONObject("session")
      JSONObject().put("revision", revision.toString()).put("sessionRevision", final.getString("sessionRevision"))
    } finally { GLOBAL_LOCK.unlock() }
  }

  fun readProtocolState(request: String): String = protocolResponse(2) {
    if (request.toByteArray(Charsets.UTF_8).size > 128) throw StateFailure("INVALID_REQUEST")
    val input = parseProtocolRequest(request)
    exact(input, "contractVersion")
    if (input.get("contractVersion") !is Number || input.get("contractVersion").toString() != "2") throw StateFailure("INVALID_REQUEST")
    GLOBAL_LOCK.lock()
    try {
      val snapshot = snapshot()
      val session = snapshot.optJSONObject("session")
      val data = JSONObject().put("revision", revision.toString())
        .put("sessionRevision", session?.getString("sessionRevision") ?: "0")
        .put("inboxBytes", db().inboxBytes())
      if (session == null) data.put("session", JSONObject.NULL) else {
        if (!sessionUsable) throw StateFailure("STATE_INVALID")
        val plain = decryptProtocol(session)
        validateProtocolRecords(plain.getJSONArray("records"), session.getString("accountId"))
        data.put("session", JSONObject().put("accountId", session.getString("accountId"))
          .put("protocolSchemaVersion", 1).put("records", plain.getJSONArray("records")))
      }
      data
    } finally { GLOBAL_LOCK.unlock() }
  }

  /** Go's history reader: the captures of its own decrypted notifications, oldest first. Needs no generation. */
  fun readHistoryCaptures(request: String): String = protocolResponse(2) {
    if (request.toByteArray(Charsets.UTF_8).size > 128) throw StateFailure("INVALID_REQUEST")
    val input = parseProtocolRequest(request)
    exact(input, "contractVersion", "limit")
    val limit = input.opt("limit")
    if (input.get("contractVersion") !is Number || input.get("contractVersion").toString() != "2" ||
      limit !is Int || limit !in 1..CAPTURE_LIMIT) throw StateFailure("INVALID_REQUEST")
    val bound = readBudget + 1024
    val captures = withInbox { db, key, store ->
      db.readCaptures(limit, bound).map { row ->
        val payload = openRow(key, captureAad(store, row.captureId), row.row)
        JSONObject().put("captureId", row.captureId).put("accountId", row.accountId).put("payload", String(payload, Charsets.UTF_8))
      }
    }
    JSONObject().put("captures", JSONArray(captures))
  }

  /** The oldest [limit] inbox entries in sequence order. Opens only the rows it returns. */
  fun readInbox(limit: Int): List<Pair<Long, String>> {
    if (limit !in 1..INBOX_BATCH_LIMIT) throw StateFailure("INVALID_REQUEST")
    return withInbox { db, key, store ->
      db.readInbox(limit, readBudget + 1024).map { row -> row.sequence to String(openRow(key, inboxAad(store, row.sequence), row.row), Charsets.UTF_8) }
    }
  }

  /** Deletes the entries in one transaction (absent ones succeed) and returns the inbox size afterwards. */
  fun deleteInboxEntries(sequences: List<Long>): Long {
    if (sequences.size !in 1..INBOX_BATCH_LIMIT || sequences.any { it < 1 } || sequences.toSet().size != sequences.size) throw StateFailure("INVALID_REQUEST")
    return withInbox { db, _, _ ->
      try { db.deleteInbox(sequences) } catch (e: StateFailure) { throw e } catch (e: Exception) { throw StateFailure("STORAGE_FAILED") }
    }
  }

  fun applyProtocolChanges(request: String): String = protocolResponse(2) {
    if (request.toByteArray(Charsets.UTF_8).size > requestLimit()) throw StateFailure("INVALID_REQUEST")
    val input = parseProtocolRequest(request)
    exact(input, "contractVersion", "generationId", "accountId", "expectedSessionRevision", "protocolChanges", "inboxInserts", "captureInserts", "captureDeletes")
    if (input.get("contractVersion") !is Number || input.get("contractVersion").toString() != "2" || input.get("generationId") !is String ||
      input.get("accountId") !is String || input.get("expectedSessionRevision") !is String) throw StateFailure("INVALID_REQUEST")
    val generation = input.getString("generationId")
    val account = input.getString("accountId")
    val expected = parseRevision(input.getString("expectedSessionRevision"))
    val changes = input.getJSONArray("protocolChanges")
    val inserts = input.getJSONArray("inboxInserts")
    val captures = input.getJSONArray("captureInserts")
    val deletes = input.getJSONArray("captureDeletes")
    if (changes.length() == 0 && inserts.length() == 0 && captures.length() == 0 && deletes.length() == 0) throw StateFailure("INVALID_REQUEST")
    for (i in 0 until changes.length()) {
      val change = changes.getJSONObject(i)
      validateProtocolChange(change)
      if (!Bridge.validateProtocolChange(change.getString("operation"), change.getString("recordType"), change.getString("recordKey"), change.optString("valueBase64"))) throw StateFailure("INVALID_REQUEST")
    }
    // The payloads are opaque: native checks only their shape, never their content.
    val payloads = (0 until inserts.length()).map {
      val item = inserts.getJSONObject(it)
      exact(item, "payload")
      item.getString("payload").also { payload -> if (payload.isEmpty()) throw StateFailure("INVALID_REQUEST") }.toByteArray(Charsets.UTF_8)
    }
    val seenCaptures = mutableSetOf<String>()
    val insertions = (0 until captures.length()).map {
      val item = captures.getJSONObject(it)
      exact(item, "captureId", "accountId", "payload")
      val id = item.getString("captureId")
      if (!CAPTURE.matches(id) || item.getString("accountId") != account || item.getString("payload").isEmpty() || !seenCaptures.add(id)) throw StateFailure("INVALID_REQUEST")
      CaptureInsertion(id, account, item.getString("payload").toByteArray(Charsets.UTF_8))
    }
    val removed = (0 until deletes.length()).map { deletes.getString(it).also { id -> if (!CAPTURE.matches(id)) throw StateFailure("INVALID_REQUEST") } }
    GLOBAL_LOCK.lock()
    try {
      if (request.toByteArray(Charsets.UTF_8).size > requestLimit()) throw StateFailure("INVALID_REQUEST")
      if (registeredGeneration != generation || registeredAccount != account) throw StateFailure("STALE_GENERATION")
      val snapshot = snapshot()
      val session = snapshot.optJSONObject("session") ?: throw StateFailure("STALE_GENERATION")
      if (session.getString("accountId") != account) throw StateFailure("STALE_GENERATION")
      if (parseRevision(session.getString("sessionRevision")) != expected) throw StateFailure("SESSION_REVISION_MISMATCH")
      val oldProtocol = decryptProtocol(session)
      val records = oldProtocol.getJSONArray("records")
      val ordered = linkedMapOf<String, JSONObject>()
      for (i in 0 until records.length()) {
        val record = records.getJSONObject(i)
        ordered[record.getString("recordType") + "\u0000" + record.getString("recordKey")] = record
      }
      for (i in 0 until changes.length()) {
        val change = changes.getJSONObject(i)
        val key = change.getString("recordType") + "\u0000" + change.getString("recordKey")
        if (change.getString("operation") == "delete") ordered.remove(key)
        else ordered[key] = JSONObject().put("recordType", change.getString("recordType"))
          .put("recordKey", change.getString("recordKey")).put("valueBase64", change.getString("valueBase64"))
      }
      val merged = JSONArray()
      ordered.values.forEach { merged.put(it) }
      validateProtocolRecords(merged, account)
      val oldDevice = (0 until records.length()).map { records.getJSONObject(it) }.firstOrNull { it.getString("recordType") == "device" }
      val newDevice = (0 until merged.length()).map { merged.getJSONObject(it) }.firstOrNull { it.getString("recordType") == "device" }
      if (oldDevice != null && (newDevice == null ||
        parseObject(decode(oldDevice.getString("valueBase64"), SESSION_LIMIT)).getString("id") !=
        parseObject(decode(newDevice.getString("valueBase64"), SESSION_LIMIT)).getString("id"))) throw StateFailure("INVALID_REQUEST")
      val protocol = JSONObject().put("protocolSchemaVersion", 1).put("records", merged)
      val plain = protocol.toString().toByteArray(Charsets.UTF_8)
      if (plain.size > SESSION_LIMIT) throw StateFailure("SESSION_STORAGE_LIMIT_REACHED")
      if (revision == MAX_REVISION) throw StateFailure("STATE_INVALID")
      val nextRevision = revision + BigInteger.ONE
      val nextSession = if (changes.length() == 0) session else {
        val id = session.getString("sessionKeyId")
        val (nonce, ciphertext) = encrypt(id, plain, sessionAad(storeId, account, id, nextRevision.toString()))
        JSONObject().put("accountId", account).put("sessionKeyId", id).put("sessionRevision", nextRevision.toString())
          .put("nonceBase64", b64(nonce)).put("ciphertextBase64", b64(ciphertext))
      }
      val next = JSONObject().put("session", nextSession).put("sessionKeysToDelete", snapshot.get("sessionKeysToDelete"))
        .put("options", snapshot.get("options")).put("androidService", snapshot.get("androidService"))
      val inboxBytes = persist(next, nextRevision, sessionChanged = changes.length() > 0,
        captureDeletes = removed, inboxInserts = payloads, captureInserts = insertions)
      if (payloads.isNotEmpty()) runCatching { inboxListener?.invoke() }
      JSONObject().put("revision", revision.toString()).put("sessionRevision", nextSession.getString("sessionRevision")).put("inboxBytes", inboxBytes)
    } finally { GLOBAL_LOCK.unlock() }
  }

  // Same bound as Go's payloadLimit: a session plus two inbox budgets (JSON escaping can enlarge a payload) and binding metadata.
  private fun requestLimit(): Long = SESSION_LIMIT.toLong() + 2 * readBudget + 12340L

  private fun decryptProtocol(session: JSONObject): JSONObject {
    val id = session.getString("sessionKeyId")
    val nonce = decode(session.getString("nonceBase64"), 12)
    val ciphertext = decode(session.getString("ciphertextBase64"), SESSION_LIMIT)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, getKey(id), GCMParameterSpec(128, nonce))
    cipher.updateAAD(sessionAad(storeId, session.getString("accountId"), id, session.getString("sessionRevision")))
    return parseObject(cipher.doFinal(ciphertext))
  }

  private fun parseProtocolRequest(request: String): JSONObject = try {
    parseObject(request.toByteArray(Charsets.UTF_8))
  } catch (_: Exception) { throw StateFailure("INVALID_REQUEST") }

  private fun protocolResponse(version: Int = 1, action: () -> JSONObject): String = try {
    JSONObject().put("contractVersion", version).put("success", true).put("data", action()).toString()
  } catch (e: StateFailure) {
    JSONObject().put("contractVersion", version).put("success", false)
      .put("error", JSONObject().put("code", when (e.code) {
        "SESSION_STORAGE_LIMIT_REACHED" -> "SESSION_FULL"
        "SESSION_STATE_INVALID" -> "STATE_INVALID"
        "SESSION_REVISION_MISMATCH" -> "SESSION_REVISION_MISMATCH"
        "BUFFER_FULL" -> "BUFFER_FULL"
        "STALE_GENERATION" -> "STALE_GENERATION"
        "INVALID_REQUEST" -> "INVALID_REQUEST"
        else -> "STORAGE_FAILED"
      }).put("message", e.code)).toString()
  } catch (_: Exception) {
    JSONObject().put("contractVersion", version).put("success", false)
      .put("error", JSONObject().put("code", "STORAGE_FAILED").put("message", "native writer failed")).toString()
  }

  private fun validateProtocolChange(change: JSONObject) {
    val put = change.optString("operation") == "put"
    if (!put && change.optString("operation") != "delete") throw StateFailure("INVALID_REQUEST")
    exact(change, "operation", "recordType", "recordKey", *(if (put) arrayOf("valueBase64") else emptyArray()))
    val kind = change.getString("recordType")
    if (kind == "device" && !put) throw StateFailure("INVALID_REQUEST")
    val arity = when (kind) {
      "device", "prekey-state", "nct-salt", "history-link" -> 0
      "identity", "signal-session", "prekey", "app-state-key", "app-state-version", "contact", "chat-setting", "privacy-token", "lid-mapping", "retry-hash" -> 1
      "sender-key", "app-state-mac" -> 2
      "message-secret" -> 3
      else -> throw StateFailure("INVALID_REQUEST")
    }
    val key = change.getString("recordKey")
    if (key.length > 2048 || !Regex("[A-Za-z0-9_-]+").matches(key)) throw StateFailure("INVALID_REQUEST")
    val bytes = Base64.decode(key, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    if (Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING) != key) throw StateFailure("INVALID_REQUEST")
    StrictJson.check(bytes.toString(Charsets.UTF_8))
    // Canonical layout is checked on the raw text: re-serializing with org.json escapes differently from Go.
    val tuple = JSONArray(bytes.toString(Charsets.UTF_8))
    if (tuple.length() != arity || (0 until arity).any { tuple.get(it) !is String || tuple.getString(it).isEmpty() || tuple.getString(it).length > 512 } || !StrictJson.isCompactArray(bytes.toString(Charsets.UTF_8))) throw StateFailure("INVALID_REQUEST")
    val parts = (0 until arity).map { tuple.getString(it) }
    fun decimal(text: String, max: Long, allowZero: Boolean): Boolean =
      Regex(if (allowZero) "0|[1-9][0-9]*" else "[1-9][0-9]*").matches(text) && (text.toLongOrNull()?.let { it <= max } == true)
    fun binary(text: String, min: Int, max: Int): Boolean = try { decode(text, max).size in min..max } catch (_: Exception) { false }
    when (kind) {
      "prekey" -> if (!decimal(parts[0], 4294967295L, false)) throw StateFailure("INVALID_REQUEST")
      "identity", "signal-session" -> if (!validSignalAddress(parts[0])) throw StateFailure("INVALID_REQUEST")
      "sender-key" -> if (!validSignalAddress(parts[1])) throw StateFailure("INVALID_REQUEST")
      "app-state-key" -> if (!binary(parts[0], 1, 256)) throw StateFailure("INVALID_REQUEST")
      "app-state-mac" -> if (!binary(parts[1], 32, 32)) throw StateFailure("INVALID_REQUEST")
      "retry-hash" -> if (!binary(parts[0], 32, 32)) throw StateFailure("INVALID_REQUEST")
      "lid-mapping" -> if (!Regex("[0-9]+@s\\.whatsapp\\.net").matches(parts[0])) throw StateFailure("INVALID_REQUEST")
    }
    if (put) {
      val encoded = change.getString("valueBase64")
      if (encoded.length > SESSION_LIMIT) throw StateFailure("INVALID_REQUEST")
      val value = decode(encoded, SESSION_LIMIT)
      val parsed = parseObject(value)
      if (parsed.get("version") !is Number || parsed.get("version").toString() != "1") throw StateFailure("INVALID_REQUEST")
      validateProtocolValue(kind, parsed)
    }
  }

  private fun validSignalAddress(value: String): Boolean {
    val cut = value.lastIndexOf(':')
    return cut > 0 && value.substring(0, cut).none { it == '@' || it == '/' || it == '\\' } &&
      Regex("0|[1-9][0-9]*").matches(value.substring(cut + 1)) && value.substring(cut + 1).toLongOrNull()?.let { it <= 4294967295L } == true
  }

  private fun validateProtocolValue(kind: String, value: JSONObject) {
    fun bytes(field: String, min: Int, max: Int): Int {
      if (value.get(field) !is String) throw StateFailure("INVALID_REQUEST")
      val count = decode(value.getString(field), max).size
      if (count !in min..max) throw StateFailure("INVALID_REQUEST")
      return count
    }
    fun number(field: String, max: Long, allowZero: Boolean = true): Long {
      val raw = value.get(field)
      val text = raw.toString()
      if (raw !is Number || !Regex(if (allowZero) "0|[1-9][0-9]*" else "[1-9][0-9]*").matches(text)) throw StateFailure("INVALID_REQUEST")
      val n = text.toLongOrNull() ?: throw StateFailure("INVALID_REQUEST")
      if (n > max) throw StateFailure("INVALID_REQUEST")
      return n
    }
    when (kind) {
      "device" -> {
        exact(value, "version", "noisePrivateKey", "identityPrivateKey", "signedPreKeyPrivate", "signedPreKeyId", "signedPreKeySignature", "registrationId", "advSecretKey", "id", "lid", "account", "platform", "businessName", "pushName", "facebookUuid", "lidMigrationTimestamp", "companionMetaNonce")
        for (field in listOf("noisePrivateKey", "identityPrivateKey", "signedPreKeyPrivate", "advSecretKey")) bytes(field, 32, 32)
        bytes("signedPreKeySignature", 64, 64); bytes("account", 1, SESSION_LIMIT)
        number("signedPreKeyId", 4294967295L); number("registrationId", 4294967295L)
        for (field in listOf("id", "lid", "platform", "businessName", "pushName", "facebookUuid", "companionMetaNonce")) if (value.get(field) !is String) throw StateFailure("INVALID_REQUEST")
        if (!Regex("[0-9]+(?:_[0-9]+)?(?::[0-9]+)?@s\\.whatsapp\\.net").matches(value.getString("id")) || deviceAccount(value.getString("lid")) == null) throw StateFailure("INVALID_REQUEST")
        if (value.get("lidMigrationTimestamp") !is Number || value.get("lidMigrationTimestamp").toString().toLongOrNull() == null) throw StateFailure("INVALID_REQUEST")
      }
      "identity", "signal-session", "sender-key", "message-secret", "nct-salt" -> {
        exact(value, "version", "data"); bytes("data", if (kind == "identity") 32 else 1, if (kind == "identity") 32 else SESSION_LIMIT)
      }
      "prekey" -> { exact(value, "version", "privateKey", "uploaded"); bytes("privateKey", 32, 32); if (value.get("uploaded") !is Boolean) throw StateFailure("INVALID_REQUEST") }
      "prekey-state" -> { exact(value, "version", "nextId", "uploadedThrough"); val next = number("nextId", 4294967296L, false); if (number("uploadedThrough", 4294967295L) >= next) throw StateFailure("INVALID_REQUEST") }
      "app-state-key" -> { exact(value, "version", "data", "fingerprint", "timestamp"); bytes("data", 1, SESSION_LIMIT); bytes("fingerprint", 0, SESSION_LIMIT); number("timestamp", Long.MAX_VALUE) }
      "app-state-version" -> { exact(value, "version", "number", "hash"); number("number", Long.MAX_VALUE, false); bytes("hash", 128, 128) }
      "app-state-mac" -> { exact(value, "version", "mutationVersion", "valueMac"); number("mutationVersion", Long.MAX_VALUE, false); bytes("valueMac", 32, 32) }
      "contact" -> { exact(value, "version", "firstName", "fullName", "pushName", "businessName", "redactedPhone"); for (field in listOf("firstName", "fullName", "pushName", "businessName", "redactedPhone")) if (value.get(field) !is String) throw StateFailure("INVALID_REQUEST") }
      "chat-setting" -> { exact(value, "version", "mutedUntil", "pinned", "archived", "wasaRootSecretId"); if (value.get("mutedUntil") !is String || value.get("pinned") !is Boolean || value.get("archived") !is Boolean || value.get("wasaRootSecretId") !is String) throw StateFailure("INVALID_REQUEST") }
      "privacy-token" -> { exact(value, "version", "token", "timestamp", "senderTimestamp"); bytes("token", 1, SESSION_LIMIT); number("timestamp", Long.MAX_VALUE); if (value.get("senderTimestamp") != JSONObject.NULL) number("senderTimestamp", Long.MAX_VALUE) }
      "lid-mapping" -> { exact(value, "version", "lid"); if (value.get("lid") !is String || !ACCOUNT.matches(value.getString("lid"))) throw StateFailure("INVALID_REQUEST") }
      "history-link" -> { exact(value, "version", "linkedAtSeconds"); number("linkedAtSeconds", Long.MAX_VALUE, false) }
      "retry-hash" -> { exact(value, "version", "insertTimeMs", "serverTimeSeconds"); number("insertTimeMs", Long.MAX_VALUE); number("serverTimeSeconds", Long.MAX_VALUE) }
    }
  }

  private fun validateProtocolRecords(records: JSONArray, account: String) {
    val seen = mutableSetOf<String>()
    val inverse = mutableMapOf<String, String>()
    var devices = 0
    for (i in 0 until records.length()) {
      val record = records.getJSONObject(i)
      exact(record, "recordType", "recordKey", "valueBase64")
      validateProtocolChange(JSONObject(record.toString()).put("operation", "put"))
      val kind = record.getString("recordType")
      val key = record.getString("recordKey")
      if (!seen.add("$kind\u0000$key")) throw StateFailure("INVALID_REQUEST")
      if (kind == "device") {
        devices++
        val value = parseObject(decode(record.getString("valueBase64"), SESSION_LIMIT))
        if (deviceAccount(value.getString("lid")) != account || value.getString("id").isEmpty()) throw StateFailure("INVALID_REQUEST")
      }
      if (kind == "lid-mapping") {
        val tuple = JSONArray(Base64.decode(key, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING).toString(Charsets.UTF_8))
        val pn = tuple.getString(0)
        val value = parseObject(decode(record.getString("valueBase64"), SESSION_LIMIT))
        val lid = value.getString("lid")
        if (!Regex("[0-9]+@s\\.whatsapp\\.net").matches(pn) || !ACCOUNT.matches(lid) ||
          (inverse[lid] != null && inverse[lid] != pn)) throw StateFailure("INVALID_REQUEST")
        inverse[lid] = pn
      }
    }
    if (devices != 1) throw StateFailure("INVALID_REQUEST")
  }

  private fun deviceAccount(jid: String): String? {
    val match = Regex("([0-9]+)(?:_[0-9]+)?(?::[0-9]+)?@lid").matchEntire(jid) ?: return null
    return match.groupValues[1] + "@lid"
  }

  fun endSession() {
    GLOBAL_LOCK.lock()
    try {
      registeredGeneration = null
      registeredAccount = null
      var state = open()
      val session = state.optJSONObject("session")
      if (session != null) {
        val id = session.getString("sessionKeyId")
        commit(revision.toString()) {
          it.put("session", JSONObject.NULL).put("sessionKeysToDelete", JSONArray().put(id))
            .put("androidService", JSONObject.NULL)
        }
        fault?.invoke("retiredPublished")
        state = open()
      }
      val retired = state.getJSONArray("sessionKeysToDelete")
      if (retired.length() == 1) {
        val id = retired.getString(0)
        if (id == recoveryId || !ID.matches(id)) throw StateFailure("SESSION_STATE_INVALID")
        fault?.invoke("deleteSessionKey")
        keys.deleteEntry(alias(id))
        fault?.invoke("keyDeleted")
        commit(revision.toString()) { it.put("sessionKeysToDelete", JSONArray()) }
      }
    } catch (e: Exception) {
      current = null // the next read reloads and finishes the interrupted retirement
      throw e
    } finally { GLOBAL_LOCK.unlock() }
  }

  /**
   * Deletes everything this store keeps: images, state, creation record and Keystore entries. It reads nothing, so it
   * also clears a damaged or half-deleted store, and it can be repeated. The store starts empty on its next use.
   */
  fun deleteLocalData() {
    GLOBAL_LOCK.lock()
    try {
      registeredGeneration = null
      registeredAccount = null
      closeDatabase()
      dataKey = null
      current = null
      publication++
      val images = imagesDirectory()
      if (existsChecked(images) && !images.deleteRecursively()) throw StateFailure("STORAGE_FAILED")
      for (file in listOf(published, File(published.path + "-journal"), temporary, File(temporary.path + "-journal"), recordFile, recordNext)) removeTemp(file)
      val prefixes = listOf(markerPrefix, readyPrefix, "$keySpace.key.")
      keys.aliases().toList().filter { name -> name == recordAlias || prefixes.any(name::startsWith) }.forEach(keys::deleteEntry)
      if (existsChecked(directory) && !directory.deleteRecursively()) throw StateFailure("STORAGE_FAILED")
    } finally { GLOBAL_LOCK.unlock() }
  }

  private fun create(): JSONObject {
    storeId = newId(); recoveryId = newId(); readBudget = DEFAULT_BUFFER
    val record = JSONObject().put("status", "creating").put("storeId", storeId)
      .put("recoveryKeyId", recoveryId).put("readBudget", readBudget).put("provisionalSessionKeyId", JSONObject.NULL)
    ensureNamedKey(marker(storeId, recoveryId))
    ensureKey(recordAlias)
    writeRecord(record)
    fault?.invoke("creationRecord")
    ensureKey(recoveryId)
    fault?.invoke("recoveryKey")
    val state = emptyState()
    createDatabase(state)
    fault?.invoke("initialPublication")
    ensureNamedKey(readyPrefix + storeId)
    writeRecord(record.put("status", "ready"))
    ensureImagesDirectory()
    current = state
    observedPublication = publication
    return state
  }

  private fun emptyState() = JSONObject().put("session", JSONObject.NULL)
    .put("sessionKeysToDelete", JSONArray())
    .put("options", JSONObject().put("maxRecoveryBufferBytes", DEFAULT_BUFFER).put("maxImageStorageBytes", 50L * 1024 * 1024))
    .put("androidService", JSONObject.NULL)

  private fun cleanupProvisional(record: JSONObject, state: JSONObject) {
    val id = record.optString("provisionalSessionKeyId")
    if (id.isEmpty() || id == "null") return
    if (!ID.matches(id) || id == recoveryId) throw StateFailure("SESSION_STATE_INVALID")
    if (state.optJSONObject("session")?.optString("sessionKeyId") != id) {
      fault?.invoke("cleanupProvisional")
      keys.deleteEntry(alias(id))
    }
    writeRecord(record.put("provisionalSessionKeyId", JSONObject.NULL))
  }

  /** The first publication: a complete database is built aside and renamed into place, so it exists whole or not at all. */
  private fun createDatabase(state: JSONObject) {
    try {
      removeTemp(temporary)
      removeTemp(File(temporary.path + "-journal"))
      val raw = ByteArray(32).also { SecureRandom().nextBytes(it) }
      val wrapped = wrapDataKey(raw)
      StateDatabase.create(temporary, storeId, control(state), wrapped)
      dataKey = SecretKeySpec(raw, "AES")
      Os.rename(temporary.path, published.path)
      removeTemp(File(temporary.path + "-journal")) // the creation transaction's empty journal
      syncDirectory()
      publication++
      revision = BigInteger.ZERO
    } catch (e: StateFailure) {
      throw e
    } catch (e: Exception) {
      throw StateFailure("STORAGE_FAILED")
    }
  }

  /** Publishes [next] at [nextRevision] in one transaction; the cache follows only a committed write. Returns `inbox_bytes`. */
  private fun persist(
    next: JSONObject, nextRevision: BigInteger, sessionChanged: Boolean,
    captureDeletes: List<String> = emptyList(), inboxInserts: List<ByteArray> = emptyList(), captureInserts: List<CaptureInsertion> = emptyList(),
  ): Long {
    val session = next.opt("session").takeIf { it != JSONObject.NULL }?.toString()?.toByteArray(Charsets.UTF_8)
    val change = StateChange(nextRevision.toString(), control(next), sessionChanged, session, captureDeletes, inboxInserts, captureInserts)
    val key = dataKey ?: throw StateFailure("SESSION_STATE_INVALID")
    val store = storeId
    val sealer = object : RowSealer {
      override fun inbox(sequence: Long, payload: ByteArray) = sealRow(key, inboxAad(store, sequence), payload)
      override fun capture(captureId: String, payload: ByteArray) = sealRow(key, captureAad(store, captureId), payload)
    }
    try {
      uncertain = true
      val inboxBytes = db().write(change, sealer) { fault?.invoke("beforeCommit") }
      publication++
      fault?.invoke("afterCommit")
      revision = nextRevision
      current = next
      observedPublication = publication
      fault?.invoke("response")
      uncertain = false
      return inboxBytes
    } catch (e: Exception) {
      current = null
      throw if (e is StateFailure && e.code == "INVALID_REQUEST") e else StateFailure("STORAGE_FAILED")
    }
  }

  private fun db(): StateDatabase = database ?: try {
    StateDatabase(published).also { synchronized(dbSwap) { database = it } }
  } catch (e: Exception) { throw StateFailure("SESSION_STATE_INVALID") }

  private fun closeDatabase() = synchronized(dbSwap) { database?.close(); database = null }

  /**
   * Runs an inbox operation on the open database with the data key. It does not take GLOBAL_LOCK once the store
   * is open, so a session commit in progress does not delay it; SQLite serializes the actual statements.
   */
  private fun <T> withInbox(action: (StateDatabase, SecretKey, String) -> T): T {
    if (database == null || dataKey == null) {
      // First use after creation, a discard or an error: the handle is opened lazily, once, under the session lock.
      GLOBAL_LOCK.lock()
      try { snapshot(); db() } finally { GLOBAL_LOCK.unlock() }
    }
    synchronized(dbSwap) {
      val handle = database ?: throw StateFailure("STORAGE_FAILED")
      val key = dataKey ?: throw StateFailure("SESSION_STATE_INVALID")
      return try {
        action(handle, key, storeId)
      } catch (e: StateFailure) { throw e }
      catch (e: android.database.sqlite.SQLiteException) { throw StateFailure("STORAGE_FAILED", e) }
    }
  }

  /** Everything except the session: the small control part of the state. */
  private fun control(state: JSONObject): ByteArray = JSONObject().put("sessionKeysToDelete", state.get("sessionKeysToDelete"))
    .put("options", state.get("options")).put("androidService", state.get("androidService")).toString().toByteArray(Charsets.UTF_8)

  private fun dataKeyAad() = "wa-datakey:v1\u0000$storeId".toByteArray(Charsets.UTF_8)

  private fun wrapDataKey(raw: ByteArray): ByteArray {
    val (nonce, ciphertext) = encrypt(recoveryId, raw, dataKeyAad())
    return nonce + ciphertext
  }

  private fun unwrapDataKey(wrapped: ByteArray): SecretKey {
    if (wrapped.size != 12 + 32 + 16) throw StateFailure("SESSION_STATE_INVALID")
    try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, getKey(recoveryId), GCMParameterSpec(128, wrapped.copyOfRange(0, 12)))
      cipher.updateAAD(dataKeyAad())
      return SecretKeySpec(cipher.doFinal(wrapped, 12, wrapped.size - 12), "AES")
    } catch (e: StateFailure) { throw e } catch (e: Exception) { throw StateFailure("SESSION_STATE_INVALID") }
  }

  /**
   * The first format had no data key and no inbox. There are no users on it: its session, keys and rows are discarded
   * and the seller links again by QR. The creation record is rewritten as `creating` first, so a crash at any later point
   * resumes through the ordinary creation path; only the recovery key and the store id are kept.
   */
  private fun discardLegacyStore(record: JSONObject) {
    writeRecord(record.put("status", "creating").put("provisionalSessionKeyId", JSONObject.NULL))
    val names = keys.aliases()
    val doomed = mutableListOf<String>()
    while (names.hasMoreElements()) names.nextElement().let { if (it.startsWith("$keySpace.key.") && it != alias(recoveryId)) doomed.add(it) }
    doomed.forEach { keys.deleteEntry(it) }
    closeDatabase()
    dataKey = null
    current = null
    removeTemp(File(published.path + "-journal"))
    removeTemp(published)
    syncDirectory()
    publication++
  }

  /** Loads and validates the published state once (meta and session only); afterwards it is served from the cache. */
  private fun readSnapshot(bound: Long): JSONObject {
    val stored = try { db().read(SESSION_LIMIT.toLong() * 2) } catch (e: StateFailure) { throw e } catch (e: Exception) { throw StateFailure("SESSION_STATE_INVALID") }
    if (stored.storeId != storeId) throw StateFailure("SESSION_STATE_INVALID")
    getKey(recoveryId) // an established store without its recovery key is invalid even with no inbox entry
    if (dataKey == null) dataKey = unwrapDataKey(stored.wrappedDataKey)
    val nextRevision = parseRevision(stored.revision)
    val state = parseObject(stored.control)
    exact(state, "sessionKeysToDelete", "options", "androidService")
    state.put("session", stored.session?.let { parseObject(it) } ?: JSONObject.NULL)
    validateState(state, nextRevision, bound, true)
    revision = nextRevision
    return state
  }

  private fun validateState(state: JSONObject, atRevision: BigInteger, bound: Long, allowSessionFailure: Boolean = false) {
    exact(state, "session", "sessionKeysToDelete", "options", "androidService")
    val options = state.getJSONObject("options")
    exact(options, "maxRecoveryBufferBytes", "maxImageStorageBytes")
    for (key in listOf("maxRecoveryBufferBytes", "maxImageStorageBytes")) {
      val value = options.get(key)
      val number = value.toString().toLongOrNull()
      if (value !is Number || !Regex("[1-9][0-9]*").matches(value.toString()) || number == null || number !in 1L..9007199254740991L) throw StateFailure("SESSION_STATE_INVALID")
    }
    val service = state.optJSONObject("androidService")
    if (service != null) {
      exact(service, "receiveRequested", "accountId")
      if (service.opt("accountId") != JSONObject.NULL) strings(service, "accountId")
      if (service.get("receiveRequested") !is Boolean || (service.opt("accountId") != JSONObject.NULL && !ACCOUNT.matches(service.getString("accountId")))) throw StateFailure("SESSION_STATE_INVALID")
    } else if (state.get("androidService") != JSONObject.NULL) throw StateFailure("SESSION_STATE_INVALID")
    val session = state.optJSONObject("session")
    val sessionSize = session?.toString()?.toByteArray(Charsets.UTF_8)?.size ?: 0
    if (session != null) {
      exact(session, "accountId", "sessionKeyId", "sessionRevision", "nonceBase64", "ciphertextBase64")
      strings(session, "accountId", "sessionKeyId", "sessionRevision", "nonceBase64", "ciphertextBase64")
      val id = session.getString("sessionKeyId")
      if (session.get("sessionRevision") !is String) throw StateFailure("SESSION_STATE_INVALID")
      val sessionRevision = parseRevision(session.getString("sessionRevision"))
      if (!ACCOUNT.matches(session.getString("accountId")) || !ID.matches(id) || id == recoveryId || sessionRevision > atRevision) throw StateFailure("SESSION_STATE_INVALID")
      val nonce = decode(session.getString("nonceBase64"), 12)
      if (nonce.size != 12) throw StateFailure("SESSION_STATE_INVALID")
      if (sessionSize > SESSION_LIMIT) {
        if (!allowSessionFailure) throw StateFailure("SESSION_STORAGE_LIMIT_REACHED")
        canonicalBase64(session.getString("ciphertextBase64"))
        if (session.getString("ciphertextBase64").length < 24) throw StateFailure("SESSION_STATE_INVALID")
        sessionUsable = false
      } else {
        val ciphertext = decode(session.getString("ciphertextBase64"), SESSION_LIMIT)
        if (ciphertext.size < 16) throw StateFailure("SESSION_STATE_INVALID")
        try {
          val cipher = Cipher.getInstance("AES/GCM/NoPadding")
          cipher.init(Cipher.DECRYPT_MODE, getKey(id), GCMParameterSpec(128, nonce))
          cipher.updateAAD(sessionAad(storeId, session.getString("accountId"), id, sessionRevision.toString()))
          val protocol = parseObject(cipher.doFinal(ciphertext))
          exact(protocol, "protocolSchemaVersion", "records")
          if (protocol.get("protocolSchemaVersion") !is Number || protocol.get("protocolSchemaVersion").toString() != "1" || protocol.get("records") !is JSONArray) throw StateFailure("SESSION_STATE_INVALID")
          sessionUsable = true
        } catch (e: Exception) {
          sessionUsable = false
          if (!allowSessionFailure) throw StateFailure("SESSION_STATE_INVALID")
        }
      }
    } else if (state.get("session") != JSONObject.NULL) throw StateFailure("SESSION_STATE_INVALID")
    else sessionUsable = true
    if (service?.getBoolean("receiveRequested") == true &&
      (session == null || service.getString("accountId") != session.getString("accountId"))) throw StateFailure("SESSION_STATE_INVALID")
    val retired = state.getJSONArray("sessionKeysToDelete")
    if (retired.length() == 1 && retired.get(0) !is String) throw StateFailure("SESSION_STATE_INVALID")
    if (retired.length() > 1 || (retired.length() == 1 && (!ID.matches(retired.getString(0)) || retired.getString(0) == recoveryId || retired.getString(0) == session?.optString("sessionKeyId")))) throw StateFailure("SESSION_STATE_INVALID")
    if (control(state).size > 4096) throw StateFailure("SESSION_STATE_INVALID")
  }

  private fun readRecord(): JSONObject? {
    if (!existsChecked(recordFile)) return null
    val key = getKey(recordAlias)
    val size = recordFile.length()
    if (size !in 29L..4096L) throw StateFailure("SESSION_STATE_INVALID")
    val bytes = ByteArray(size.toInt())
    FileInputStream(recordFile).use { input ->
      var offset = 0
      while (offset < bytes.size) {
        val count = input.read(bytes, offset, bytes.size - offset)
        if (count <= 0) throw StateFailure("SESSION_STATE_INVALID")
        offset += count
      }
      if (input.read() != -1) throw StateFailure("SESSION_STATE_INVALID")
    }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
    val record = parseObject(cipher.doFinal(bytes, 12, bytes.size - 12))
    exact(record, "status", "storeId", "recoveryKeyId", "readBudget", "provisionalSessionKeyId")
    strings(record, "status", "storeId", "recoveryKeyId")
    if (record.opt("provisionalSessionKeyId") != JSONObject.NULL) strings(record, "provisionalSessionKeyId")
    val budget = record.get("readBudget")
    val budgetValue = budget.toString().toLongOrNull()
    if (record.getString("status") !in listOf("creating", "ready") || !ID.matches(record.getString("storeId")) || !ID.matches(record.getString("recoveryKeyId")) || budget !is Number || !Regex("[1-9][0-9]*").matches(budget.toString()) || budgetValue == null || budgetValue !in 1L..9007199254740991L) throw StateFailure("SESSION_STATE_INVALID")
    return record
  }

  private fun writeRecord(record: JSONObject) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, getKey(recordAlias))
    val nonce = cipher.iv.also { if (it.size != 12) throw StateFailure("STORAGE_FAILED") }
    val bytes = nonce + cipher.doFinal(record.toString().toByteArray(Charsets.UTF_8))
    removeTemp(recordNext)
    FileOutputStream(recordNext).use { it.write(bytes); it.fd.sync() }
    uncertain = true
    Os.rename(recordNext.path, recordFile.path)
    syncDirectory()
    fault?.invoke("recordResponse")
    uncertain = false
  }

  private fun ensureKey(id: String) = ensureNamedKey(if (id == recordAlias) id else alias(id))

  private fun ensureNamedKey(name: String) {
    if (keys.containsAlias(name)) return
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    val spec = KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setRandomizedEncryptionRequired(true).setUserAuthenticationRequired(false)
    if (Build.VERSION.SDK_INT >= 28) spec.setUnlockedDeviceRequired(false)
    generator.init(spec.build()); generator.generateKey()
  }

  private fun getKey(id: String): SecretKey = (keys.getKey(if (id == recordAlias) id else alias(id), null) as? SecretKey)
    ?: throw StateFailure("SESSION_STATE_INVALID")

  private fun encrypt(id: String, bytes: ByteArray, aad: ByteArray): Pair<ByteArray, ByteArray> {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, getKey(id))
    val nonce = cipher.iv.also { if (it.size != 12) throw StateFailure("STORAGE_FAILED") }
    cipher.updateAAD(aad)
    return nonce to cipher.doFinal(bytes)
  }

  private fun removeTemp(file: File) {
    if (existsChecked(file) && (file.isDirectory || !file.delete())) throw StateFailure("STORAGE_FAILED")
  }

  /** Private, persistent and outside backups and caches (it lives under noBackupFilesDir). */
  fun imagesDirectory(): File = File(directory, "images")

  private fun ensureImagesDirectory() {
    val images = File(directory, "images")
    if (!existsChecked(images) && !images.mkdir()) throw StateFailure("STORAGE_FAILED")
    if (!images.isDirectory) throw StateFailure("STORAGE_FAILED")
  }

  private fun existsChecked(file: File): Boolean = try {
    Os.stat(file.path)
    true
  } catch (e: ErrnoException) {
    if (e.errno == OsConstants.ENOENT) false else throw StateFailure("STORAGE_FAILED")
  }

  private fun syncDirectory() {
    val fd = Os.open(directory.path, OsConstants.O_RDONLY, 0)
    try { Os.fsync(fd) } finally { Os.close(fd) }
  }

  companion object {
    private val GLOBAL_LOCK = ReentrantLock()
    private var publication = 0L
    private const val SESSION_LIMIT = 16 * 1024 * 1024
    private const val DEFAULT_BUFFER = 10L * 1024 * 1024
    private val MAX_REVISION = BigInteger.ONE.shiftLeft(64) - BigInteger.ONE
    private val ID = Regex("[0-9a-f]{32}")
    private val ACCOUNT = Regex("[0-9]+@lid")
    private val CAPTURE = Regex("wa-capture:v1:[0-9a-f]{32}")
    private const val CAPTURE_LIMIT = 16
    private const val INBOX_BATCH_LIMIT = 100
    private fun inboxAad(store: String, sequence: Long) = "wa-inbox:v1\u0000$store\u0000$sequence".toByteArray(Charsets.UTF_8)
    private fun captureAad(store: String, captureId: String) = "wa-capture:v1\u0000$store\u0000$captureId".toByteArray(Charsets.UTF_8)

    /** Software AES-GCM with the data key: no Keystore call per row. */
    private fun sealRow(key: SecretKey, aad: ByteArray, payload: ByteArray): SealedRow {
      val nonce = ByteArray(12).also { SecureRandom().nextBytes(it) }
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, nonce))
      cipher.updateAAD(aad)
      return SealedRow(nonce, cipher.doFinal(payload))
    }

    /** A row that fails authentication fails the whole read: native never skips a row it cannot open. */
    private fun openRow(key: SecretKey, aad: ByteArray, row: SealedRow): ByteArray {
      if (row.nonce.size != 12 || row.ciphertext.size < 16) throw StateFailure("SESSION_STATE_INVALID")
      try {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, row.nonce))
        cipher.updateAAD(aad)
        return cipher.doFinal(row.ciphertext)
      } catch (e: Exception) { throw StateFailure("SESSION_STATE_INVALID") }
    }
    private fun newId(): String = ByteArray(16).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
    private fun parseRevision(value: String): BigInteger {
      if (!Regex("0|[1-9][0-9]*").matches(value) || value.length > 20) throw StateFailure("SESSION_STATE_INVALID")
      return BigInteger(value).also { if (it > MAX_REVISION) throw StateFailure("SESSION_STATE_INVALID") }
    }
    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)
    private fun canonicalBase64(value: String) {
      if (value.length % 4 != 0) throw StateFailure("SESSION_STATE_INVALID")
      var padding = 0
      var last = 0
      for (char in value) {
        if (char == '=') { padding++; continue }
        if (padding != 0) throw StateFailure("SESSION_STATE_INVALID")
        last = when (char) {
          in 'A'..'Z' -> char - 'A'
          in 'a'..'z' -> char - 'a' + 26
          in '0'..'9' -> char - '0' + 52
          '+' -> 62
          '/' -> 63
          else -> -1
        }
        if (last < 0) throw StateFailure("SESSION_STATE_INVALID")
      }
      if (padding > 2 || (padding != 0 && value.length < 4) ||
        (padding != 0 && (last and ((1 shl (2 * padding)) - 1)) != 0)) throw StateFailure("SESSION_STATE_INVALID")
    }
    private fun decode(value: String, max: Int): ByteArray {
      if (value.length > ((max + 2L) / 3 * 4)) throw StateFailure("SESSION_STATE_INVALID")
      canonicalBase64(value)
      val bytes = Base64.decode(value, Base64.DEFAULT)
      if (bytes.size > max || b64(bytes) != value) throw StateFailure("SESSION_STATE_INVALID")
      return bytes
    }
    private fun sessionAad(store: String, account: String, key: String, revision: String) =
      JSONArray().put("yoyos-whatsapp-session").put(1).put(store).put(account).put(key).put(revision).toString().toByteArray(Charsets.UTF_8)
    private fun exact(obj: JSONObject, vararg fields: String) {
      if (obj.length() != fields.size || obj.keys().asSequence().any { it !in fields }) throw StateFailure("SESSION_STATE_INVALID")
    }
    private fun strings(obj: JSONObject, vararg fields: String) {
      if (fields.any { obj.opt(it) !is String }) throw StateFailure("SESSION_STATE_INVALID")
    }
    internal fun parseObject(bytes: ByteArray): JSONObject {
      val decoded = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()
      StrictJson.check(decoded)
      return JSONObject(decoded)
    }
  }
}
