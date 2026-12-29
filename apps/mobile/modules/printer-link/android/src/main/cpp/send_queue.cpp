#include <jni.h>
#include <linux/sockios.h>
#include <sys/ioctl.h>

// Bytes of a TCP socket that the peer has not acknowledged yet, its closing mark included; -1 when unknown.
extern "C" JNIEXPORT jint JNICALL
Java_expo_modules_printerlink_SendQueue_unacknowledged(JNIEnv *, jobject, jint fd) {
  int bytes = 0;
  return ioctl(fd, SIOCOUTQ, &bytes) == 0 ? bytes : -1;
}
