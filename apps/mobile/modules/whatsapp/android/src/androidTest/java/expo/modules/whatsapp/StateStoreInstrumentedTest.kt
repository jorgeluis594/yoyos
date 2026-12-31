package expo.modules.whatsapp

import android.content.ContextWrapper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class StateStoreInstrumentedTest {
  private val base get() = InstrumentationRegistry.getInstrumentation().targetContext
  private val freshRoot get() = File(base.noBackupFilesDir, "state-test-${java.util.UUID.randomUUID()}")
  private fun contextFor(root: File) = object : ContextWrapper(base) {
    override fun getNoBackupFilesDir(): File = root
  }
  private fun directory(root: File) = File(root, "whatsapp")
  private fun makeStore(root: File, fault: ((String) -> Unit)? = null) =
    NativeStateStore(contextFor(root), root.name.removePrefix("state-test-").replace("-", ""), fault)
  private fun creationRecord(root: File): org.json.JSONObject {
    val bytes = File(directory(root), "creation.bin").readBytes()
    val namespace = root.name.removePrefix("state-test-").replace("-", "")
    val key = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      .getKey("yoyos.whatsapp.test.$namespace.creation-key", null) as javax.crypto.SecretKey
    val cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(javax.crypto.Cipher.DECRYPT_MODE, key,
      javax.crypto.spec.GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
    return org.json.JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
  }
  private fun namespace(root: File) = root.name.removePrefix("state-test-").replace("-", "")
  private fun stateFile(root: File) = File(directory(root), "state.db")
  // A no-op handler: the default one deletes a database it finds corrupt.
  private fun <T> database(root: File, use: (android.database.sqlite.SQLiteDatabase) -> T): T =
    android.database.sqlite.SQLiteDatabase.openDatabase(stateFile(root).path, null,
      android.database.sqlite.SQLiteDatabase.OPEN_READWRITE, android.database.DatabaseErrorHandler { })
      .apply { disableWriteAheadLogging() }.use(use)
  private fun sql(root: File, statement: String, vararg args: Any) = database(root) { it.execSQL(statement, args) }
  private fun recoveryKey(root: File) = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    .getKey("yoyos.whatsapp.test.${namespace(root)}.key.${creationRecord(root).getString("recoveryKeyId")}", null) as javax.crypto.SecretKey
  private fun sessionValue(root: File): String? = database(root) { db ->
    db.rawQuery("SELECT value FROM session", null).use { if (it.moveToFirst()) String(it.getBlob(0), Charsets.UTF_8) else null }
  }

  @Test fun strictJsonRejectsDuplicateKeysAndMalformedNumbers() {
    for (value in listOf("{\"a\":1,\"a\":2}", "{\"a\":1,\"\\u0061\":2}", "{\"a\":01}", "{\"a\":1,}", "{\"a\":+1}", "{\"a\":NaN}", "{\"a\":\"\\ud800\"}")) {
      assertThrows(StateFailure::class.java) { StrictJson.check(value) }
    }
    StrictJson.check("{\"a\":[true,null,3]}")
    StrictJson.check("[".repeat(63) + "0" + "]".repeat(63))
    assertThrows(StateFailure::class.java) { StrictJson.check("[".repeat(65) + "0" + "]".repeat(65)) }
    assertThrows(Exception::class.java) { NativeStateStore.parseObject(byteArrayOf(0x7b, 0x22, 0xc3.toByte(), 0x28, 0x22, 0x7d)) }
  }

  @Test fun publishedStateSurvivesRestartAndIgnoresPreparation() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    assertEquals(true, File(directory(root), "images").isDirectory)
    val revision = currentRevision(root)
    store.commit(revision) { it.getJSONObject("options").put("maxRecoveryBufferBytes", 20L * 1024 * 1024); it }
    File(directory(root), "state.db.next").writeText("uncommitted")
    val recovered = makeStore(root).open()
    assertEquals(20L * 1024 * 1024, recovered.getJSONObject("options").getLong("maxRecoveryBufferBytes"))
    assertFalse(File(directory(root), "state.db.next").exists())
  }

  @Test fun recoveryOnlyCommitPreservesSessionCiphertext() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    store.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    val original = store.open().getJSONObject("session").getString("ciphertextBase64")
    val storedSession = sessionValue(root)
    val next = store.commit(currentRevision(root)) { it }
    assertEquals(original, next.getJSONObject("session").getString("ciphertextBase64"))
    assertEquals(storedSession, sessionValue(root))
    assertEquals("2", currentRevision(root))
    assertEquals(true, makeStore(root).canRestoreSession())
    val firstKey = store.open().getJSONObject("session").getString("sessionKeyId")
    val firstNonce = store.open().getJSONObject("session").getString("nonceBase64")
    store.endSession()
    assertEquals(org.json.JSONObject.NULL, makeStore(root).open().get("session"))
    store.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    assertEquals(false, firstKey == store.open().getJSONObject("session").getString("sessionKeyId"))
    assertEquals(false, firstNonce == store.open().getJSONObject("session").getString("nonceBase64"))
  }

  @Test fun storageKeysAreNonexportableAndDoNotRequirePerUseAuthentication() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    val namespace = namespace(root)
    val keys = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val key = recoveryKey(root)
    assertEquals(null, key.encoded)
    val info = javax.crypto.SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore")
      .getKeySpec(key, android.security.keystore.KeyInfo::class.java) as android.security.keystore.KeyInfo
    assertFalse(info.isUserAuthenticationRequired)
    store.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    val sessionId = store.open().getJSONObject("session").getString("sessionKeyId")
    keys.load(null)
    val sessionKey = keys.getKey("yoyos.whatsapp.test.$namespace.key.$sessionId", null) as javax.crypto.SecretKey
    assertEquals(null, sessionKey.encoded)
    val sessionInfo = javax.crypto.SecretKeyFactory.getInstance(sessionKey.algorithm, "AndroidKeyStore")
      .getKeySpec(sessionKey, android.security.keystore.KeyInfo::class.java) as android.security.keystore.KeyInfo
    assertFalse(sessionInfo.isUserAuthenticationRequired)
  }

  @Test fun sessionFieldsAreAuthenticatedIndependentlyOfRecoveryRevision() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    store.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    val original = store.open().getJSONObject("session")
    for (change in listOf<(org.json.JSONObject) -> Unit>(
      { it.put("accountId", "456@lid") },
      { it.put("sessionRevision", "0") },
      { it.put("sessionKeyId", (if (it.getString("sessionKeyId")[0] == '0') "1" else "0") + it.getString("sessionKeyId").drop(1)) },
      { it.put("nonceBase64", (if (it.getString("nonceBase64")[0] == 'A') "B" else "A") + it.getString("nonceBase64").drop(1)) },
      { it.put("ciphertextBase64", (if (it.getString("ciphertextBase64")[0] == 'A') "B" else "A") + it.getString("ciphertextBase64").drop(1)) },
    )) {
      assertThrows(Exception::class.java) {
        store.commit("1") { it.put("session", org.json.JSONObject(original.toString()).also(change)) }
      }
      assertEquals("1", currentRevision(root))
      assertEquals(true, store.canRestoreSession())
    }
  }

  @Test fun interruptedCreationResumesWithoutPromotingPreparation() {
    for (phase in listOf("recordResponse", "creationRecord", "recoveryKey", "initialPublication")) {
      val root = freshRoot
      assertThrows(StateFailure::class.java) {
        makeStore(root) { if (it == phase) throw StateFailure("STORAGE_FAILED") }.open()
      }
      val recovered = makeStore(root).open()
      assertEquals(org.json.JSONObject.NULL, recovered.get("session"))
      assertEquals("0", currentRevision(root))
    }
  }

  @Test fun creatingRecordRemovesPartialTemporaryBeforeReusingRecoveryKey() {
    val root = freshRoot
    assertThrows(StateFailure::class.java) {
      makeStore(root) { if (it == "recoveryKey") throw StateFailure("STORAGE_FAILED") }.open()
    }
    val record = creationRecord(root)
    assertEquals("creating", record.getString("status"))
    val namespace = root.name.removePrefix("state-test-").replace("-", "")
    val recoveryId = record.getString("recoveryKeyId")
    val readyAlias = "yoyos.whatsapp.test.$namespace.ready.${record.getString("storeId")}"
    fun ready() = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      .containsAlias(readyAlias)
    assertFalse(ready())
    fun key() = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      .getKey("yoyos.whatsapp.test.$namespace.key.$recoveryId", null) as javax.crypto.SecretKey
    val encrypted = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding").apply {
      init(javax.crypto.Cipher.ENCRYPT_MODE, key())
    }
    val nonce = encrypted.iv
    val ciphertext = encrypted.doFinal("same-recovery-key".toByteArray())
    val partial = "YOYOWA01".toByteArray() + ciphertext.copyOfRange(0, 8)
    val next = File(directory(root), "state.db.next")
    assertEquals(true, next.mkdir())
    File(next, "partial").writeBytes(partial)
    assertThrows(StateFailure::class.java) { makeStore(root).open() }
    assertEquals(false, stateFile(root).exists())
    assertEquals("creating", creationRecord(root).getString("status"))
    assertEquals(recoveryId, creationRecord(root).getString("recoveryKeyId"))
    assertFalse(ready())
    assertEquals(true, next.deleteRecursively())
    next.writeBytes(partial)
    val recovered = makeStore(root).open()
    assertEquals(org.json.JSONObject.NULL, recovered.get("session"))
    assertEquals(false, next.exists())
    assertEquals("ready", creationRecord(root).getString("status"))
    assertTrue(ready())
    assertEquals(recoveryId, creationRecord(root).getString("recoveryKeyId"))
    val decrypted = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding").apply {
      init(javax.crypto.Cipher.DECRYPT_MODE, key(), javax.crypto.spec.GCMParameterSpec(128, nonce))
    }.doFinal(ciphertext)
    assertEquals("same-recovery-key", String(decrypted, Charsets.UTF_8))
  }

  @Test fun provisionalSessionRecoveryKeepsOnlyPublishedSession() {
    for (phase in listOf("provisionalRecord", "sessionKey", "sessionPublished")) {
      val root = freshRoot
      var active = false
      val store = makeStore(root) { if (active && it == phase) throw StateFailure("STORAGE_FAILED") }
      store.open(); active = true
      assertThrows(StateFailure::class.java) {
        store.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
      }
      val recovered = makeStore(root).open()
      assertEquals(phase == "sessionPublished", recovered.get("session") != org.json.JSONObject.NULL)
    }
  }

  @Test fun sameWriterRetryRemovesOnlyItsUnpublishedSessionKey() {
    val root = freshRoot
    var fail = true
    var cleanupFail = false
    val writer = makeStore(root) {
      if (it == "sessionKey" && fail) { fail = false; throw StateFailure("STORAGE_FAILED") }
      if (it == "cleanupProvisional" && cleanupFail) { cleanupFail = false; throw StateFailure("STORAGE_FAILED") }
    }
    writer.open()
    val prefix = "yoyos.whatsapp.test.${root.name.removePrefix("state-test-").replace("-", "")}.key."
    fun keys(): Set<String> {
      val store = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      val result = mutableSetOf<String>()
      val aliases = store.aliases()
      while (aliases.hasMoreElements()) aliases.nextElement().let { if (it.startsWith(prefix)) result.add(it) }
      return result
    }
    val before = keys()
    assertThrows(StateFailure::class.java) { writer.beginSession("123@lid", "{}".toByteArray()) }
    assertEquals(before, keys())
    assertThrows(StateFailure::class.java) {
      writer.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    }
    val orphan = keys() - before
    assertEquals(1, orphan.size)
    cleanupFail = true
    assertThrows(StateFailure::class.java) { writer.open() }
    assertEquals(orphan, keys() - before)
    writer.open()
    writer.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    assertFalse(keys().contains(orphan.single()))
    assertEquals(before.size + 1, keys().size)
  }

  @Test fun lostProvisionalRecordResponseForcesSameWriterReadback() {
    val root = freshRoot
    var active = false
    val writer = makeStore(root) { if (active && it == "recordResponse") {
      active = false; throw StateFailure("STORAGE_FAILED")
    } }
    writer.open()
    active = true
    assertThrows(StateFailure::class.java) {
      writer.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    }
    assertEquals(org.json.JSONObject.NULL, writer.open().get("session"))
    writer.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    assertEquals(true, makeStore(root).canRestoreSession())
  }

  @Test fun injectedPublicationFailuresPreserveAReadableRevision() {
    for (phase in listOf("beforeCommit", "afterCommit", "response")) {
      val root = freshRoot
      var active = false
      val store = makeStore(root) { reached ->
        if (active && reached == phase) throw StateFailure("STORAGE_FAILED")
      }
      store.open()
      active = true
      assertThrows(StateFailure::class.java) { store.commit("0") { it } }
      val expected = if (phase == "beforeCommit") "0" else "1"
      assertEquals(expected, currentRevision(root))
      makeStore(root).open()
    }
  }

  @Test fun uncertainPublicationIsRereadBeforeNextMutation() {
    for (phase in listOf("afterCommit", "response")) {
      val root = freshRoot
      var active = false
      val writer = makeStore(root) { reached ->
        if (active && reached == phase) { active = false; throw StateFailure("STORAGE_FAILED") }
      }
      writer.open(); active = true
      assertThrows(StateFailure::class.java) { writer.commit("0") { it } }
      assertEquals("1", currentRevision(root))
      writer.commit("1") { it.getJSONObject("options").put("maxImageStorageBytes", 123); it }
      assertEquals("2", currentRevision(root))
      assertEquals(123L, makeStore(root).open().getJSONObject("options").getLong("maxImageStorageBytes"))
    }
  }

  @Test fun interruptedRetirementCompletesBeforeAnotherSession() {
    for (phase in listOf("retiredPublished", "deleteSessionKey", "keyDeleted")) {
      val root = freshRoot
      var active = false
      val writer = makeStore(root) { if (active && it == phase) throw StateFailure("STORAGE_FAILED") }
      writer.open()
      writer.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
      active = true
      assertThrows(StateFailure::class.java) { writer.endSession() }
      val recovered = makeStore(root)
      val state = recovered.open()
      assertEquals(org.json.JSONObject.NULL, state.get("session"))
      assertEquals(0, state.getJSONArray("sessionKeysToDelete").length())
      assertEquals("3", currentRevision(root))
      val published = makeStore(root).open()
      assertEquals(state.get("session"), published.get("session"))
      assertEquals(state.getJSONArray("sessionKeysToDelete").length(), published.getJSONArray("sessionKeysToDelete").length())
      recovered.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    }
  }

  @Test fun realFilesystemFailureCannotReplacePublishedState() {
    val root = freshRoot
    makeStore(root).open()
    // The file system refuses the write (a read-only database file): nothing is published.
    assertTrue(stateFile(root).setWritable(false, false))
    try {
      assertThrows(StateFailure::class.java) { makeStore(root).commit("0") { it.getJSONObject("options").put("maxImageStorageBytes", 123); it } }
    } finally { stateFile(root).setWritable(true, false) }
    assertEquals("0", currentRevision(root))
    val writer = makeStore(root)
    assertEquals(50L * 1024 * 1024, writer.open().getJSONObject("options").getLong("maxImageStorageBytes"))
    writer.commit("0") { it.getJSONObject("options").put("maxImageStorageBytes", 123); it }
    assertEquals(123L, makeStore(root).open().getJSONObject("options").getLong("maxImageStorageBytes"))
  }

  @Test fun staleRevisionDoesNotReplacePublishedState() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    val old = currentRevision(root)
    store.commit(old) { it }
    assertThrows(StateFailure::class.java) { store.commit(old) { it } }
    makeStore(root).open()
  }

  @Test fun revisionsAndAccountIdsRequireCanonicalForms() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    for (revision in listOf("", "00", "01", "-1", "+1", "1.0", "18446744073709551616", "999999999999999999999999")) {
      assertThrows(StateFailure::class.java) { store.commit(revision) { it } }
    }
    for (account in listOf("", "123@s.whatsapp.net", "123:1@lid", "abc@lid", "123@lid/other")) {
      assertThrows(StateFailure::class.java) { store.beginSession(account, "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray()) }
    }
    assertEquals("0", currentRevision(root))
  }

  @Test fun exhaustedRevisionCannotCreateAProvisionalKey() {
    val root = freshRoot
    makeStore(root).open()
    val maximum = "18446744073709551615"
    sql(root, "UPDATE meta SET revision = ?", maximum)
    val keys = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val recordFile = File(directory(root), "creation.bin")
    val preparedRecordBytes = recordFile.readBytes()
    fun aliases(): Set<String> {
      val result = mutableSetOf<String>()
      val values = keys.aliases()
      while (values.hasMoreElements()) result.add(values.nextElement())
      return result
    }
    val before = aliases()
    val restored = makeStore(root)
    restored.open()
    val failure = assertThrows(StateFailure::class.java) {
      restored.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    }
    assertEquals("STATE_INVALID", failure.code)
    assertEquals(before, aliases())
    assertEquals(true, preparedRecordBytes.contentEquals(recordFile.readBytes()))
    assertEquals(maximum, currentRevision(root))
  }

  @Test fun oversizedSessionCannotPublishOrPruneState() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    assertThrows(StateFailure::class.java) { store.beginSession("123@lid", ByteArray(16 * 1024 * 1024 + 1)) }
    assertEquals("0", currentRevision(root))
    assertEquals(org.json.JSONObject.NULL, makeStore(root).open().get("session"))
    fun session(ciphertextSize: Int) = org.json.JSONObject().put("accountId", "1@lid")
      .put("sessionKeyId", "a".repeat(32)).put("sessionRevision", "1")
      .put("nonceBase64", "AAAAAAAAAAAAAAAA").put("ciphertextBase64", "A".repeat(ciphertextSize))
    val overhead = session(0).toString().toByteArray().size
    val exactSize = 16 * 1024 * 1024 - overhead
    assertEquals(0, exactSize % 4)
    assertEquals(16 * 1024 * 1024, session(exactSize).toString().toByteArray().size)
    val exactFailure = assertThrows(StateFailure::class.java) {
      store.commit("0") { it.put("session", session(exactSize)) }
    }
    assertEquals("SESSION_STATE_INVALID", exactFailure.code)
    val overFailure = assertThrows(StateFailure::class.java) {
      store.commit("0") { it.put("session", session(exactSize + 4)) }
    }
    assertEquals("SESSION_STORAGE_LIMIT_REACHED", overFailure.code)
    assertEquals("0", currentRevision(root))
  }

  @Test fun exactlySixteenMiBValidSessionRestores() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    val protocol = "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray()
    store.beginSession("1@lid", protocol)
    val keyId = store.open().getJSONObject("session").getString("sessionKeyId")
    val namespace = root.name.removePrefix("state-test-").replace("-", "")
    val key = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      .getKey("yoyos.whatsapp.test.$namespace.key.$keyId", null) as javax.crypto.SecretKey
    val encodedLength = ((protocol.size + 16 + 2) / 3) * 4
    val template = org.json.JSONObject().put("accountId", "1@lid").put("sessionKeyId", keyId)
      .put("sessionRevision", "2").put("nonceBase64", "A".repeat(16))
      .put("ciphertextBase64", "A".repeat(encodedLength))
    val digits = 1 + 16 * 1024 * 1024 - template.toString().toByteArray().size
    val account = "1".repeat(digits) + "@lid"
    val storeId = creationRecord(root).getString("storeId")
    val sessionAad = org.json.JSONArray().put("yoyos-whatsapp-session").put(1)
      .put(storeId).put(account).put(keyId).put("2").toString().toByteArray()
    var session: org.json.JSONObject? = null
    for (attempt in 0 until 40) {
      val cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, key)
      cipher.updateAAD(sessionAad)
      val nonce = android.util.Base64.encodeToString(cipher.iv, android.util.Base64.NO_WRAP)
      val ciphertext = android.util.Base64.encodeToString(cipher.doFinal(protocol), android.util.Base64.NO_WRAP)
      if ('/' !in nonce && '/' !in ciphertext) {
        session = org.json.JSONObject().put("accountId", account).put("sessionKeyId", keyId)
          .put("sessionRevision", "2").put("nonceBase64", nonce).put("ciphertextBase64", ciphertext)
        break
      }
    }
    val valid = session ?: throw AssertionError("Could not produce unescaped Base64 fixture")
    assertEquals(16 * 1024 * 1024, valid.toString().toByteArray().size)
    store.commit("1") { it.put("session", valid) }
    val restored = makeStore(root)
    val restoredSession = restored.open().getJSONObject("session")
    assertEquals(16 * 1024 * 1024, restoredSession.toString().toByteArray().size)
    for (field in listOf("accountId", "sessionKeyId", "sessionRevision", "nonceBase64", "ciphertextBase64")) {
      assertEquals(valid.getString(field), restoredSession.getString(field))
    }
    assertEquals(true, restored.canRestoreSession())
  }

  @Test fun concurrentStoreInstancesCannotOverwriteAnOlderSnapshot() {
    val root = freshRoot
    val first = makeStore(root)
    val second = makeStore(root)
    first.open(); second.open()
    first.commit("0") { it.getJSONObject("options").put("maxImageStorageBytes", 123); it }
    assertThrows(StateFailure::class.java) { second.commit("0") { it } }
    second.commit("1") { it.getJSONObject("options").put("maxRecoveryBufferBytes", 456); it }
    val recovered = makeStore(root).open().getJSONObject("options")
    assertEquals(123L, recovered.getLong("maxImageStorageBytes"))
    assertEquals(456L, recovered.getLong("maxRecoveryBufferBytes"))
  }

  @Test fun corruptedPublicationDoesNotBecomeEmptyInstallation() {
    val root = freshRoot
    makeStore(root).open()
    val bytes = stateFile(root).readBytes()
    for (i in 0 until 16) bytes[i] = 0
    stateFile(root).writeBytes(bytes)
    assertThrows(Exception::class.java) { makeStore(root).open() }
    assertEquals(true, bytes.contentEquals(stateFile(root).readBytes()))
  }

  @Test fun establishedStateNeverRegeneratesMissingFileOrKeys() {
    val missingFile = freshRoot
    makeStore(missingFile).open()
    stateFile(missingFile).delete()
    assertThrows(StateFailure::class.java) { makeStore(missingFile).open() }

    val missingRecoveryKey = freshRoot
    makeStore(missingRecoveryKey).open()
    val id = creationRecord(missingRecoveryKey).getString("recoveryKeyId")
    val namespace = namespace(missingRecoveryKey)
    java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      .deleteEntry("yoyos.whatsapp.test.$namespace.key.$id")
    assertThrows(Exception::class.java) { makeStore(missingRecoveryKey).open() }

    val missingReadyMarker = freshRoot
    makeStore(missingReadyMarker).open()
    val storeId = creationRecord(missingReadyMarker).getString("storeId")
    val markerNamespace = missingReadyMarker.name.removePrefix("state-test-").replace("-", "")
    java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      .deleteEntry("yoyos.whatsapp.test.$markerNamespace.ready.$storeId")
    assertThrows(StateFailure::class.java) { makeStore(missingReadyMarker).open() }
  }

  @Test fun invalidStateDoesNotAdvancePublishedRevision() {
    val root = freshRoot
    val store = makeStore(root)
    store.open()
    val invalid = listOf<(org.json.JSONObject) -> Unit>(
      { it.getJSONObject("options").put("maxRecoveryBufferBytes", 0) },
      { it.getJSONObject("options").put("maxRecoveryBufferBytes", 1.5) },
      { it.getJSONObject("options").put("maxRecoveryBufferBytes", "100") },
      { it.getJSONObject("options").put("maxRecoveryBufferBytes", 9007199254740992L) },
      { it.put("unexpected", true) },
      { it.put("pending", org.json.JSONArray()) },
    )
    for (mutate in invalid) {
      assertThrows(Exception::class.java) { store.commit("0") { next -> mutate(next); next } }
      assertEquals("0", currentRevision(root))
      makeStore(root).open()
    }
  }

  @Test fun aSessionLinkedWithTheReceiveServiceSurvivesTheUpgrade() {
    val root = freshRoot
    val before = makeStore(root)
    before.open()
    before.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    fun control(change: ((org.json.JSONObject) -> Unit)? = null): org.json.JSONObject =
      android.database.sqlite.SQLiteDatabase.openDatabase(stateFile(root).path, null, android.database.sqlite.SQLiteDatabase.OPEN_READWRITE).use { db ->
        val stored = db.rawQuery("SELECT control FROM meta WHERE id = 1", null).use { it.moveToFirst(); org.json.JSONObject(String(it.getBlob(0))) }
        if (change != null) {
          change(stored)
          db.execSQL("UPDATE meta SET control = ? WHERE id = 1", arrayOf(stored.toString().toByteArray()))
        }
        stored
      }
    // What versions up to 1.4 stored next to the session.
    control { it.put("androidService", org.json.JSONObject().put("receiveRequested", true).put("accountId", "123@lid")) }

    val upgraded = makeStore(root)
    assertEquals("123@lid", upgraded.open().getJSONObject("session").getString("accountId"))
    assertTrue(upgraded.canRestoreSession())
    upgraded.updateOptions(20L * 1024 * 1024, 50L * 1024 * 1024)
    assertFalse("the next commit drops the old field", control().has("androidService"))
    assertTrue(makeStore(root).canRestoreSession())
  }

  private fun currentRevision(root: File): String = database(root) { db ->
    db.rawQuery("SELECT revision FROM meta", null).use { it.moveToFirst(); it.getString(0) }
  }

  @Test fun freshProtocolRejectsIncompleteDeviceWithoutPublishing() {
    val root = freshRoot
    val writer = makeStore(root)
    writer.open()
    writer.registerFreshGeneration("fresh-generation")
    val request = """{"contractVersion":1,"generationId":"fresh-generation","accountId":"123@lid","device":{"recordType":"device","recordKey":"W10","valueBase64":"eyJ2ZXJzaW9uIjoxLCJpZCI6IjEyMzoyQHMud2hhdHNhcHAubmV0IiwibGlkIjoiMTIzQGxpZCJ9"}}"""
    assertFalse(org.json.JSONObject(writer.beginFreshProtocolSession(request)).getBoolean("success"))
    assertEquals("0", currentRevision(root))
  }

  @Test fun optionsUpdateUsesCurrentWriterRevisionWithoutSession() {
    val root = freshRoot
    val writer = makeStore(root)
    writer.open()
    assertEquals("1", writer.updateOptions(12L * 1024 * 1024, 60L * 1024 * 1024))
    assertEquals("1", writer.updateOptions(12L * 1024 * 1024, 60L * 1024 * 1024))
    assertEquals(12L * 1024 * 1024, makeStore(root).open().getJSONObject("options").getLong("maxRecoveryBufferBytes"))
  }

  // IT-CFG-07 (Go reads with this bound): reducing the budget never reduces the read bound that is handed
  // to Go, and it survives a restart, so the snapshot holding the excess stays decodable while it drains.
  @Test fun recoveryReadBoundSurvivesReductionAndRestart() {
    val root = freshRoot
    val writer = makeStore(root)
    writer.open()
    assertEquals(10L * 1024 * 1024, writer.recoveryReadBound())
    writer.updateOptions(12L * 1024 * 1024, 60L * 1024 * 1024)
    assertEquals(12L * 1024 * 1024, writer.recoveryReadBound())
    writer.updateOptions(1024L, 60L * 1024 * 1024)
    assertEquals(1024L, makeStore(root).open().getJSONObject("options").getLong("maxRecoveryBufferBytes"))
    assertEquals(12L * 1024 * 1024, writer.recoveryReadBound())
    assertEquals(12L * 1024 * 1024, makeStore(root).recoveryReadBound())
  }


  // ---- Sealed inbox (schema v2) -------------------------------------------------------------------

  private fun protocolWriter(root: File, fault: ((String) -> Unit)? = null) = StateStoreTestSupport.protocolWriter { makeStore(root, fault) }
  private fun apply(writer: NativeStateStore, expected: String = "1", inbox: List<String> = emptyList(), captures: Map<String, String> = emptyMap(),
    captureDeletes: List<String> = emptyList(), changes: List<org.json.JSONObject> = emptyList()) =
    org.json.JSONObject(writer.applyProtocolChanges(StateStoreTestSupport.applyRequest(expected, inbox, captures, captureDeletes, changes)))
  private fun applied(writer: NativeStateStore, inbox: List<String> = emptyList(), captures: Map<String, String> = emptyMap()) =
    apply(writer, inbox = inbox, captures = captures).also { assertTrue(it.toString(), it.getBoolean("success")) }.getJSONObject("data")
  private fun payloads(count: Int, prefix: String = "p") = (0 until count).map { "$prefix$it" }
  private fun inboxSizes(root: File) = StateStoreTestSupport.inboxSizes(stateFile(root))
  private fun inboxBytes(root: File) = StateStoreTestSupport.scalar(stateFile(root), "SELECT inbox_bytes FROM meta")

  @Test fun readInboxReturnsTheOldest100EntriesInSequenceOrder() {
    val root = freshRoot
    val writer = protocolWriter(root)
    for (chunk in 0 until 3) applied(writer, payloads(50, "chunk$chunk-"))
    val first = writer.readInbox(100)
    assertEquals((1L..100L).toList(), first.map { it.first })
    assertEquals(payloads(50, "chunk0-") + payloads(50, "chunk1-"), first.map { it.second })
    assertEquals(10, writer.readInbox(10).size)
    for (limit in listOf(0, 101, -1)) assertEquals("INVALID_REQUEST", assertThrows(StateFailure::class.java) { writer.readInbox(limit) }.code)
    // Sealed: the payload text is nowhere in the file.
    assertFalse(String(stateFile(root).readBytes(), Charsets.ISO_8859_1).contains("chunk0-0"))
    // Arrival order survives a restart, and the next sequence continues instead of restarting.
    val restarted = makeStore(root)
    assertEquals(100, restarted.readInbox(100).size)
    val data = applied(writer, listOf("after"))
    assertEquals(151L, StateStoreTestSupport.scalar(stateFile(root), "SELECT MAX(sequence) FROM inbox"))
    assertEquals(inboxBytes(root), data.getLong("inboxBytes"))
  }

  @Test fun readInboxReturnsAnEntryLargerThanACursorWindowBesideSmallOnes() {
    val root = freshRoot
    val writer = protocolWriter(root)
    val big = "B".repeat(3 * 1024 * 1024)
    applied(writer, listOf("small", big, "after"))
    assertEquals(listOf("small", big, "after"), writer.readInbox(100).map { it.second })
  }

  @Test fun deleteInboxEntriesRemovesTheGivenSequencesInOneTransactionAndSucceedsForAbsentOnes() {
    val root = freshRoot
    val writer = protocolWriter(root)
    applied(writer, payloads(10))
    val before = inboxBytes(root)
    val sizes = inboxSizes(root)
    val remaining = writer.deleteInboxEntries(listOf(1L, 2L, 3L, 9999L))
    assertEquals(before - sizes.take(3).sum(), remaining)
    assertEquals(remaining, inboxBytes(root))
    assertEquals((4L..10L).toList(), writer.readInbox(100).map { it.first })
    assertEquals(remaining, writer.deleteInboxEntries(listOf(1L, 2L))) // already gone: succeeds, changes nothing
    for (bad in listOf(emptyList(), listOf(0L), listOf(5L, 5L), (1L..101L).toList())) {
      assertEquals("INVALID_REQUEST", assertThrows(StateFailure::class.java) { writer.deleteInboxEntries(bad) }.code)
    }
    assertEquals(7, writer.readInbox(100).size)
  }

  @Test fun deleteInboxEntriesReportsTheInboxSizeThatWakesAPausedReception() {
    val root = freshRoot
    val writer = protocolWriter(root)
    applied(writer, payloads(5))
    val reported = writer.deleteInboxEntries(listOf(1L, 2L, 3L, 4L, 5L))
    assertEquals(0L, reported)
    assertEquals(0L, inboxBytes(root))
  }

  @Test fun inboxBytesEqualsTheSumOfRowSizesAfterInsertsDeletesAndAFailedCommit() {
    val root = freshRoot
    var failNext = false
    val writer = protocolWriter(root) { if (failNext && it == "beforeCommit") throw StateFailure("STORAGE_FAILED") }
    val first = applied(writer, listOf("a", "bb", "ccc"))
    assertEquals(listOf(29L, 30L, 31L), inboxSizes(root)) // payload bytes plus 28 of nonce and tag
    assertEquals(90L, first.getLong("inboxBytes"))
    writer.deleteInboxEntries(listOf(2L))
    failNext = true
    assertFalse(apply(writer, inbox = listOf("lost")).getBoolean("success"))
    failNext = false
    assertEquals(inboxSizes(root).sum(), inboxBytes(root))
    assertEquals(60L, inboxBytes(root))
    assertEquals(listOf("a", "ccc"), writer.readInbox(100).map { it.second })
    assertEquals(inboxSizes(root).sum(), inboxBytes(root))
  }

  @Test fun applyChangesStoresSessionChangesInboxRowsAndCapturesTogetherOrNoneOfThem() {
    val root = freshRoot
    var active = false
    val writer = protocolWriter(root) { if (active && it == "beforeCommit") throw StateFailure("STORAGE_FAILED") }
    val changes = listOf(StateStoreTestSupport.prekeyStateChange())
    val request = StateStoreTestSupport.applyRequest("1", listOf("one", "two"), mapOf(StateStoreTestSupport.captureId("a") to "capture"), changes = changes)
    active = true
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(request)).getBoolean("success"))
    active = false
    assertEquals("1", currentRevision(root))
    assertEquals(0, makeStore(root).readInbox(100).size)
    assertEquals(0L, StateStoreTestSupport.scalar(stateFile(root), "SELECT COUNT(*) FROM history_capture"))
    assertEquals("1", makeStore(root).open().getJSONObject("session").getString("sessionRevision"))
    val data = StateStoreTestSupport.succeeded(writer.applyProtocolChanges(request)).getJSONObject("data")
    assertEquals("2", data.getString("sessionRevision"))
    assertEquals(2, makeStore(root).readInbox(100).size)
    assertEquals(1L, StateStoreTestSupport.scalar(stateFile(root), "SELECT COUNT(*) FROM history_capture"))
  }

  private fun historyLinkChange(value: String) = org.json.JSONObject().put("operation", "put").put("recordType", "history-link")
    .put("recordKey", "W10").put("valueBase64", android.util.Base64.encodeToString(value.toByteArray(), android.util.Base64.NO_WRAP))

  // history-link is stored and read back
  @Test fun historyLinkIsStoredAndReadBack() {
    val root = freshRoot
    val writer = protocolWriter(root)
    val change = historyLinkChange("{\"version\":1,\"linkedAtSeconds\":1700000000}")
    StateStoreTestSupport.succeeded(writer.applyProtocolChanges(StateStoreTestSupport.applyRequest("1", changes = listOf(change))))
    val records = StateStoreTestSupport.succeeded(makeStore(root).readProtocolState("{\"contractVersion\":2}")).getJSONObject("data")
      .getJSONObject("session").getJSONArray("records").toString()
    assertTrue(records, records.contains("history-link") && records.contains(change.getString("valueBase64").replace("/", "\\/")))
  }

  // history-link with an extra field or a non-positive time is refused
  @Test fun historyLinkWithAnExtraFieldOrANonPositiveTimeIsRefused() {
    val root = freshRoot
    val writer = protocolWriter(root)
    for (value in listOf("{\"version\":1,\"linkedAtSeconds\":1700000000,\"extra\":1}", "{\"version\":1,\"linkedAtSeconds\":0}",
      "{\"version\":1,\"linkedAtSeconds\":-1}", "{\"version\":1}")) {
      val request = StateStoreTestSupport.applyRequest("1", changes = listOf(historyLinkChange(value)))
      assertFalse(value, org.json.JSONObject(writer.applyProtocolChanges(request)).getBoolean("success"))
    }
    assertEquals("1", makeStore(root).open().getJSONObject("session").getString("sessionRevision"))
  }

  @Test fun historyCapturesAreStoredReadInOrderAndDeletedInTheSameCommitThatAdmitsTheirBatch() {
    val root = freshRoot
    val writer = protocolWriter(root)
    val ids = listOf("a", "b", "c").map { StateStoreTestSupport.captureId(it) }
    applied(writer, captures = linkedMapOf(ids[0] to "one", ids[1] to "two", ids[2] to "three"))
    fun captures(limit: Int) = org.json.JSONObject(writer.readHistoryCaptures("{\"contractVersion\":2,\"limit\":$limit}"))
      .getJSONObject("data").getJSONArray("captures")
    assertEquals(listOf("one", "two", "three"), (0 until 3).map { captures(16).getJSONObject(it).getString("payload") })
    assertEquals(ids[0], captures(1).getJSONObject(0).getString("captureId"))
    assertEquals("123@lid", captures(1).getJSONObject(0).getString("accountId"))
    // One commit admits the batch (inbox rows) and removes its capture.
    val data = StateStoreTestSupport.succeeded(writer.applyProtocolChanges(
      StateStoreTestSupport.applyRequest("1", listOf("message"), captureDeletes = listOf(ids[0], StateStoreTestSupport.captureId("f"))))).getJSONObject("data")
    assertEquals(listOf("two", "three"), (0 until 2).map { captures(16).getJSONObject(it).getString("payload") })
    assertEquals(1, writer.readInbox(10).size)
    assertEquals(inboxBytes(root), data.getLong("inboxBytes"))
    for (bad in listOf("{\"contractVersion\":2,\"limit\":0}", "{\"contractVersion\":2,\"limit\":17}", "{\"contractVersion\":1,\"limit\":1}", "{\"contractVersion\":2}")) {
      assertFalse(org.json.JSONObject(writer.readHistoryCaptures(bad)).getBoolean("success"))
    }
    assertFalse(String(stateFile(root).readBytes(), Charsets.ISO_8859_1).contains("three"))
  }

  @Test fun aTamperedInboxRowFailsReadInboxWithSessionStateInvalidAndIsNeverSkipped() {
    for (tamper in listOf<(File) -> Unit>(
      { sql(it, "UPDATE inbox SET ciphertext = substr(ciphertext, 2) || x'00' WHERE sequence = 2") },
      { sql(it, "UPDATE inbox SET sequence = 9 WHERE sequence = 2") }, // sealed under another sequence: AAD mismatch
      { sql(it, "UPDATE inbox SET nonce = x'00' WHERE sequence = 2") },
    )) {
      val root = freshRoot
      val writer = protocolWriter(root)
      applied(writer, payloads(3))
      tamper(root)
      val failure = assertThrows(StateFailure::class.java) { makeStore(root).readInbox(100) }
      assertEquals("SESSION_STATE_INVALID", failure.code)
      assertEquals(3L, StateStoreTestSupport.scalar(stateFile(root), "SELECT COUNT(*) FROM inbox"))
    }
  }

  @Test fun openingAStoreWith10000InboxEntriesReadsNoInboxRowAndTakesUnderASecond() {
    val root = freshRoot
    val writer = protocolWriter(root)
    for (chunk in 0 until 10) applied(writer, payloads(1000, "c$chunk-"))
    assertEquals(10_000L, StateStoreTestSupport.scalar(stateFile(root), "SELECT COUNT(*) FROM inbox"))
    // If open read a row it would fail on this one: every row is made unreadable first.
    sql(root, "UPDATE inbox SET ciphertext = x'00'")
    val started = System.nanoTime()
    val reopened = makeStore(root)
    val state = reopened.open()
    val elapsedMs = (System.nanoTime() - started) / 1_000_000
    assertEquals("123@lid", state.getJSONObject("session").getString("accountId"))
    assertTrue("open took $elapsedMs ms", elapsedMs < 1000)
    assertEquals(true, reopened.canRestoreSession())
  }

  @Test fun readInboxAndDeleteInboxEntriesOf100EntriesTakeTheSameTimeWith100And10000EntriesStored() {
    fun median(values: List<Long>) = values.sorted()[values.size / 2]
    fun measure(stored: Int): Long {
      val root = freshRoot
      val writer = protocolWriter(root)
      var left = stored
      while (left > 0) { applied(writer, payloads(minOf(left, 1000), "bulk")); left -= 1000 }
      val times = (0 until 20).map {
        applied(writer, payloads(100, "run$it-"))
        val started = System.nanoTime()
        val read = writer.readInbox(100)
        writer.deleteInboxEntries(read.map { it.first })
        System.nanoTime() - started
      }
      return median(times)
    }
    // The 100-entry inbox is the empty-ish baseline: it holds only what each run inserted.
    val small = measure(0)
    val large = measure(10_000)
    // Rows are read and deleted by primary key, so the cost does not grow with the table. 5 ms of slack absorbs emulator jitter.
    assertTrue("small ${small / 1000} us, large ${large / 1000} us", large <= small * 3 / 2 + 5_000_000)
  }

  @Test fun loggingOutAndLinkingAgainKeepsTheInboxEntriesReadable() {
    val root = freshRoot
    val writer = protocolWriter(root)
    applied(writer, payloads(50), captures = mapOf(StateStoreTestSupport.captureId("a") to "capture"))
    writer.endSession()
    val relaunched = makeStore(root)
    assertEquals(org.json.JSONObject.NULL, relaunched.open().get("session"))
    assertEquals(payloads(50), relaunched.readInbox(100).map { it.second })
    relaunched.registerFreshGeneration("again")
    StateStoreTestSupport.succeeded(relaunched.beginFreshProtocolSession(StateStoreTestSupport.freshSessionRequest("again")))
    assertEquals(payloads(50), relaunched.readInbox(100).map { it.second })
    assertEquals(inboxSizes(root).sum(), inboxBytes(root))
    assertEquals(1L, StateStoreTestSupport.scalar(stateFile(root), "SELECT COUNT(*) FROM history_capture"))
    // Sequences continue after the new link instead of starting over.
    assertEquals(52L, StateStoreTestSupport.scalar(stateFile(root), "SELECT next_sequence FROM meta")) // 50 rows plus the capture used 51 numbers
  }

  @Test fun readInboxDoesNotWaitForASessionCommitInProgress() {
    val root = freshRoot
    val writer = protocolWriter(root)
    applied(writer, payloads(3))
    val entered = java.util.concurrent.CountDownLatch(1)
    val release = java.util.concurrent.CountDownLatch(1)
    val workers = java.util.concurrent.Executors.newSingleThreadExecutor()
    try {
      // The commit callback runs while the store holds its session lock.
      val slow = workers.submit {
        writer.commit(currentRevision(root)) { state ->
          entered.countDown()
          if (!release.await(10, java.util.concurrent.TimeUnit.SECONDS)) throw StateFailure("STORAGE_FAILED")
          state
        }
      }
      assertTrue(entered.await(10, java.util.concurrent.TimeUnit.SECONDS))
      val started = System.nanoTime()
      assertEquals(3, writer.readInbox(100).size)
      writer.deleteInboxEntries(listOf(1L))
      assertTrue("the drain waited ${(System.nanoTime() - started) / 1_000_000} ms", System.nanoTime() - started < 1_000_000_000L)
      release.countDown()
      slow.get(10, java.util.concurrent.TimeUnit.SECONDS)
    } finally {
      release.countDown()
      workers.shutdownNow()
    }
  }

  @Test fun anotherInstanceSeesADeletionMadeByTheFirst() {
    val root = freshRoot
    val writer = protocolWriter(root)
    applied(writer, payloads(4))
    val reader = makeStore(root)
    assertEquals(4, reader.readInbox(100).size)
    writer.deleteInboxEntries(listOf(1L, 2L))
    assertEquals(2, reader.readInbox(100).size)
  }

  @Test fun protocolCallbacksRequireTheRegisteredGenerationAndValidShapes() {
    val root = freshRoot
    val writer = protocolWriter(root)
    val ok = StateStoreTestSupport.applyRequest("1", listOf("x"))
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(StateStoreTestSupport.applyRequest("1", listOf("x"), generation = "other"))).getBoolean("success"))
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(StateStoreTestSupport.applyRequest("0", listOf("x")))).getBoolean("success"))
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(StateStoreTestSupport.applyRequest("1"))).getBoolean("success")) // empty publication
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(ok.replace("\"contractVersion\":2", "\"contractVersion\":1"))).getBoolean("success"))
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(StateStoreTestSupport.applyRequest("1", listOf("")))).getBoolean("success"))
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(StateStoreTestSupport.applyRequest("1", captures = mapOf("wa-capture:v1:nope" to "x")))).getBoolean("success"))
    val extra = org.json.JSONObject(ok).put("pendingInserts", org.json.JSONArray()).toString()
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(extra)).getBoolean("success"))
    assertEquals("1", currentRevision(root))
    assertEquals(0, writer.readInbox(10).size)
    val data = StateStoreTestSupport.succeeded(writer.applyProtocolChanges(ok)).getJSONObject("data")
    assertEquals("2", data.getString("revision"))
    assertEquals("1", data.getString("sessionRevision")) // no protocol change: the session is not rewritten
    assertEquals(29L, data.getLong("inboxBytes"))
    val state = org.json.JSONObject(makeStore(root).readProtocolState("{\"contractVersion\":2}")).getJSONObject("data")
    assertEquals(29L, state.getLong("inboxBytes"))
    assertFalse(state.has("pending"))
    assertFalse(org.json.JSONObject(makeStore(root).readProtocolState("{\"contractVersion\":1}")).getBoolean("success"))
    writer.retireGeneration()
    assertFalse(org.json.JSONObject(writer.applyProtocolChanges(ok)).getBoolean("success"))
  }

  @Test fun enospcDuringAnInboxInsertKeepsThePublishedState() {
    if (InstrumentationRegistry.getArguments().getString("enospc") != "true") return
    val root = freshRoot
    val writer = protocolWriter(root)
    val big = "A".repeat(8 * 1024 * 1024)
    applied(writer, listOf(big))
    val filler = File(base.noBackupFilesDir, "wa02-enospc-${java.util.UUID.randomUUID()}")
    try {
      java.io.RandomAccessFile(filler, "rw").use { file ->
        val available = android.os.StatFs(base.noBackupFilesDir.path).availableBytes
        assertEquals(true, available > 16L * 1024 * 1024)
        android.system.Os.posix_fallocate(file.fd, 0, available - 4L * 1024 * 1024)
        // A second 8 MiB entry needs more room than is left: the transaction rolls back.
        assertFalse(apply(writer, inbox = listOf(big)).getBoolean("success"))
        assertEquals("2", currentRevision(root))
      }
    } finally { filler.delete() }
    assertEquals(1, makeStore(root).readInbox(10).size)
    assertEquals(inboxSizes(root).sum(), inboxBytes(root))
  }

  // ---- The first format is discarded, never migrated ---------------------------------------------

  @Test fun aFirstFormatStateDbIsDiscardedAndTheStoreStartsEmptyWithoutMigratingAnything() {
    val root = freshRoot
    val first = makeStore(root)
    first.open()
    first.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    val oldKey = first.open().getJSONObject("session").getString("sessionKeyId")
    val record = creationRecord(root)
    val keyStore = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val oldAlias = "yoyos.whatsapp.test.${namespace(root)}.key.$oldKey"
    assertTrue(keyStore.containsAlias(oldAlias))
    // Rebuild state.db the way the first version laid it out: no user_version, no data key, a `pending` table.
    stateFile(root).delete()
    File(stateFile(root).path + "-journal").delete()
    android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(stateFile(root), null).use { db ->
      db.disableWriteAheadLogging()
      db.execSQL("CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK (id = 1), store_id TEXT NOT NULL, revision TEXT NOT NULL, control BLOB NOT NULL)")
      db.execSQL("CREATE TABLE session (id INTEGER PRIMARY KEY CHECK (id = 1), value BLOB NOT NULL)")
      db.execSQL("CREATE TABLE pending (delivery_id TEXT PRIMARY KEY, created_revision TEXT NOT NULL, created_ordinal INTEGER NOT NULL, nonce BLOB NOT NULL, ciphertext BLOB NOT NULL, UNIQUE (created_revision, created_ordinal))")
      db.execSQL("INSERT INTO meta (id, store_id, revision, control) VALUES (1, ?, '7', ?)", arrayOf(record.getString("storeId"), "{\"sessionKeysToDelete\":[],\"options\":{\"maxRecoveryBufferBytes\":10485760,\"maxImageStorageBytes\":52428800},\"androidService\":null}".toByteArray()))
      db.execSQL("INSERT INTO pending VALUES ('wa-delivery:v1:${"a".repeat(32)}', '3', 0, x'00', x'00')")
    }
    val recovered = makeStore(root)
    val state = recovered.open()
    assertEquals(org.json.JSONObject.NULL, state.get("session"))
    assertFalse(state.has("pending"))
    assertEquals("0", currentRevision(root))
    assertEquals(2L, StateStoreTestSupport.scalar(stateFile(root), "PRAGMA user_version"))
    assertEquals(0L, StateStoreTestSupport.scalar(stateFile(root), "SELECT COUNT(*) FROM sqlite_master WHERE name = 'pending'"))
    assertEquals(0, recovered.readInbox(10).size)
    assertFalse("the old session key is gone", keyStore.containsAlias(oldAlias))
    assertTrue("the recovery key and the store identity are kept", keyStore.containsAlias("yoyos.whatsapp.test.${namespace(root)}.key.${record.getString("recoveryKeyId")}"))
    assertEquals(record.getString("storeId"), creationRecord(root).getString("storeId"))
    assertEquals("ready", creationRecord(root).getString("status"))
    // The seller links again: a new session works on the discarded store, and so does the inbox.
    recovered.beginSession("123@lid", "{\"protocolSchemaVersion\":1,\"records\":[]}".toByteArray())
    assertEquals(true, makeStore(root).canRestoreSession())
  }

  @Test fun aCrashDuringALargeWriteLeavesAHotJournalThatTheNextOpenRollsBack() {
    val root = freshRoot
    val writer = protocolWriter(root)
    applied(writer, payloads(3))
    val file = stateFile(root)
    val journal = File(file.path + "-journal")
    val crashed = File(file.path + ".crashed")
    val crashedJournal = File(crashed.path + "-journal")
    // A raw connection with a tiny cache: the transaction spills to disk, so the journal header is synced (hot).
    val db = android.database.sqlite.SQLiteDatabase.openDatabase(file.path, null, android.database.sqlite.SQLiteDatabase.OPEN_READWRITE, android.database.DatabaseErrorHandler { })
    db.disableWriteAheadLogging()
    db.rawQuery("PRAGMA journal_mode = TRUNCATE", null).use { it.moveToFirst() }
    db.execSQL("PRAGMA synchronous = FULL")
    db.rawQuery("PRAGMA cache_size = 10", null).use { it.moveToFirst() }
    db.beginTransaction()
    try {
      val row = ByteArray(100 * 1024)
      for (i in 0 until 50) db.execSQL("INSERT INTO inbox (sequence, size, nonce, ciphertext) VALUES (?, ?, ?, ?)", arrayOf(1000L + i, 100L * 1024, ByteArray(12), row))
      // What a process killed here would leave on disk.
      file.copyTo(crashed, overwrite = true)
      journal.copyTo(crashedJournal, overwrite = true)
    } finally { db.endTransaction(); db.close() }
    file.delete(); journal.delete()
    crashed.renameTo(file); crashedJournal.renameTo(journal)
    val magic = journal.readBytes().take(8).map { it.toInt() and 0xff }
    assertEquals("the journal must be hot", listOf(0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7), magic)
    val recovered = makeStore(root)
    val state = recovered.open()
    assertEquals("123@lid", state.getJSONObject("session").getString("accountId"))
    assertEquals(true, recovered.canRestoreSession())
    assertEquals(payloads(3), recovered.readInbox(100).map { it.second }) // the uncommitted rows are gone
    assertEquals(inboxSizes(root).sum(), inboxBytes(root))
  }

  @Test fun aStateDbOfAnUnknownVersionIsRefusedAndNeverDiscarded() {
    val root = freshRoot
    makeStore(root).open()
    sql(root, "PRAGMA user_version = 7")
    val before = stateFile(root).readBytes()
    assertEquals("SESSION_STATE_INVALID", assertThrows(StateFailure::class.java) { makeStore(root).open() }.code)
    assertTrue(before.contentEquals(stateFile(root).readBytes()))
  }
}
