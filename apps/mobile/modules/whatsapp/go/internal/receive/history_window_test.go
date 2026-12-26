package receive

import (
	"fmt"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"yoyos-whatsapp/internal/history"
)

// capturedAt is the server time of the notification l.capture builds.
const capturedAt = 1700000000

const day = 86400

func oldAndRecent(old, recent, bodyBytes int) *waHistorySync.HistorySync {
	var items []*waHistorySync.HistorySyncMsg
	for i := range old {
		items = append(items, textMessage(fmt.Sprintf("old%d", i), "501@lid", uint64(capturedAt-40*day+i), strings.Repeat("o", bodyBytes)))
	}
	for i := range recent {
		items = append(items, textMessage(fmt.Sprintf("new%d", i), "501@lid", uint64(capturedAt-day+i), strings.Repeat("n", bodyBytes)))
	}
	return batchOf(conversationOf("501@lid", items...))
}

func TestAHistoryMessageFrom40DaysAgoIsAdmittedWithNoMark(t *testing.T) {
	n := newNative()
	remote := defaultRemote(n)
	h := newHistoryLife(t, n, bigBuffer, remote)
	grant, _ := h.capture("notif-1", remote.serve(t, "/v/batch", oldAndRecent(1, 0, 4)))
	grant.ack(t)
	h.mustDrain()
	payloads := n.payloads()
	if len(payloads) != 1 || strings.Contains(payloads[0], `"history"`) {
		t.Fatalf("payloads %v", payloads)
	}
}

func TestABatchLargerThanTheInboxIsRefusedWholeAlthoughItsLast30DaysFit(t *testing.T) {
	n := newNative()
	remote := defaultRemote(n)
	h := newHistoryLife(t, n, 8<<10, remote)
	grant, _ := h.capture("notif-1", remote.serve(t, "/v/batch", oldAndRecent(100, 2, 200)))
	grant.ack(t)
	h.mustDrain()
	select {
	case code := <-h.rejected:
		if code != history.CodeBufferFull {
			t.Fatalf("code %s", code)
		}
	default:
		t.Fatal("the batch was not refused")
	}
	if messages, _ := n.historyEntries(); messages != 0 {
		t.Fatalf("%d entries", messages)
	}
}
