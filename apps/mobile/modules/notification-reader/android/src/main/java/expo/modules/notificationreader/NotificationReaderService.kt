package expo.modules.notificationreader

import android.app.Notification
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

class NotificationReaderService : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    try {
      if (sbn == null) return
      val config = ReaderConfig.read(this)
      val notification = sbn.notification
      val isGroupSummary = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0
      if (!CapturePolicy.shouldCapture(sbn.packageName, isGroupSummary, sbn.isOngoing, config)) return
      val extras = notification.extras
      val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
      val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
      val queue = CaptureQueue.get(this)
      queue.insert(CapturedEntry(CapturePolicy.captureId(sbn.packageName, sbn.key, title, text), sbn.packageName, title, text, sbn.postTime, CaptureQueue.STATUS_PENDING))
      queue.trim(System.currentTimeMillis(), config.maxAgeMs)
      startDrainTask()
    } catch (_: Throwable) {
      // A failure here must never crash the listener; a queued entry is sent at the next trigger.
    }
  }

  private fun startDrainTask() {
    try {
      val intent = Intent(applicationContext, NotificationReaderTaskService::class.java)
      applicationContext.startService(intent)
      com.facebook.react.HeadlessJsTaskService.acquireWakeLockNow(applicationContext)
    } catch (_: Throwable) {
      // The system may refuse the start; the entry stays queued.
    }
  }
}
