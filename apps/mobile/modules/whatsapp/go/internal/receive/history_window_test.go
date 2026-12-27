package receive

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/history"
)

// capturedAt is the server time of the notification l.capture builds.
const capturedAt = 1700000000

const day = 86400

const windowStart = capturedAt - 30*day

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

type entry struct {
	Kind    string `json:"kind"`
	History bool   `json:"history"`
	Message struct {
		WhatsAppMessageID string `json:"whatsappMessageId"`
	} `json:"message"`
}

// messageEntries reads the inbox entries that carry a message, by WhatsApp id.
func messageEntries(t *testing.T, n *native) map[string]entry {
	t.Helper()
	out := map[string]entry{}
	for _, payload := range n.payloads() {
		var e entry
		if err := json.Unmarshal([]byte(payload), &e); err != nil {
			t.Fatal(err)
		}
		if e.Kind == "message" || e.Kind == "unresolvedMessage" {
			out[e.Message.WhatsAppMessageID] = e
		}
	}
	return out
}

func idsOf(t *testing.T, n *native) string {
	t.Helper()
	var ids []string
	for id := range messageEntries(t, n) {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	return strings.Join(ids, " ")
}

// dated builds a batch with one message at each of the given times, named by its key.
func dated(at map[string]int64) *waHistorySync.HistorySync {
	var items []*waHistorySync.HistorySyncMsg
	for id, seconds := range at {
		items = append(items, textMessage(id, "501@lid", uint64(seconds), "hello"))
	}
	return batchOf(conversationOf("501@lid", items...))
}

// admit takes one batch through capture and admission in the given life.
func (h *historyLife) admit(t *testing.T, id string, at int64, batch *waHistorySync.HistorySync) {
	t.Helper()
	grant, _ := h.captureAt(id, h.remote.serve(t, "/v/"+id, batch), time.Unix(at, 0))
	grant.ack(t)
	h.mustDrain()
}

func linkedAt(t *testing.T, h *historyLife) int64 {
	t.Helper()
	at, found, err := h.store.LinkedAt(context.Background())
	if err != nil || !found {
		t.Fatalf("no link moment: %v %v", found, err)
	}
	return at
}

func startHistoryLife(t *testing.T, buffer int64) (*historyLife, *native) {
	t.Helper()
	n := newNative()
	return newHistoryLife(t, n, buffer, defaultRemote(n)), n
}

func TestTheFirstHistoryNotificationFixesTheLinkMomentWithTheServerTime(t *testing.T) {
	h, _ := startHistoryLife(t, bigBuffer)
	at := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC).Unix()
	h.admit(t, "first", at, dated(map[string]int64{
		"exact":    time.Date(2026, 11, 26, 10, 0, 0, 0, time.UTC).Unix(),
		"earlier":  time.Date(2026, 11, 26, 9, 59, 59, 0, time.UTC).Unix(),
		"no-date":  0,
		"tomorrow": at + day,
	}))
	if got := linkedAt(t, h); got != at {
		t.Fatalf("link moment %d, want %d", got, at)
	}
	if got := idsOf(t, h.native); got != "exact tomorrow" {
		t.Fatalf("kept %q", got)
	}
}

func TestALaterNotificationDoesNotMoveTheLinkMoment(t *testing.T) {
	h, n := startHistoryLife(t, bigBuffer)
	h.admit(t, "first", capturedAt, dated(map[string]int64{"a": capturedAt}))
	// a restarted process reads the same cut
	next := newHistoryLife(t, n, bigBuffer, h.remote)
	next.admit(t, "second", capturedAt+10*day, dated(map[string]int64{"b": windowStart, "c": windowStart - 1}))
	if got := linkedAt(t, next); got != capturedAt {
		t.Fatalf("link moment %d", got)
	}
	if got := idsOf(t, n); got != "a b" {
		t.Fatalf("kept %q", got)
	}
}

func TestACaptureMadeBeforeTheLinkMomentExistedUsesItsOwnServerTime(t *testing.T) {
	for name, later := range map[string]bool{"with no record": false, "with the record of a later notification": true} {
		t.Run(name, func(t *testing.T) {
			h, n := startHistoryLife(t, bigBuffer)
			grant, _ := h.captureAt("old", h.remote.serve(t, "/v/old", dated(map[string]int64{"a": windowStart, "b": windowStart - 1})), time.Unix(capturedAt, 0))
			grant.ack(t)
			// as captured by the version before the record existed
			n.set(func() {
				for key, r := range n.records {
					if r.RecordType == "history-link" {
						delete(n.records, key)
					}
				}
			})
			next := newHistoryLife(t, n, bigBuffer, h.remote)
			if later {
				g, _ := next.captureAt("new", h.remote.serve(t, "/v/new", dated(map[string]int64{"c": capturedAt + 20*day})), time.Unix(capturedAt+20*day, 0))
				g.ack(t)
			}
			next.mustDrain()
			if got := idsOf(t, n); !strings.HasPrefix(got, "a") || strings.Contains(got, "b") {
				t.Fatalf("kept %q", got)
			}
			if !later && n.hasRecord("history-link") {
				t.Fatal("the capture's own time is not stored")
			}
		})
	}
}

func TestA20001MessageBatchWith300InsideTheCutIsAdmitted(t *testing.T) {
	h, n := startHistoryLife(t, bigBuffer)
	h.admit(t, "large", capturedAt, oldAndRecent(19_701, 300, 1))
	if got := len(messageEntries(t, n)); got != 300 {
		t.Fatalf("%d entries", got)
	}
}

func TestABatchLargerThanTheInboxWhoseLast30DaysFitIsAdmitted(t *testing.T) {
	h, n := startHistoryLife(t, 8<<10)
	h.admit(t, "large", capturedAt, oldAndRecent(100, 2, 200))
	if got := idsOf(t, n); got != "new0 new1" {
		t.Fatalf("kept %q", got)
	}
}

func TestABatchWhoseLast30DaysDoNotFitIsRefusedWithRecoveryBufferFull(t *testing.T) {
	h, n := startHistoryLife(t, 8<<10)
	h.admit(t, "large", capturedAt, oldAndRecent(1, 100, 200))
	select {
	case code := <-h.rejected:
		if code != history.CodeBufferFull {
			t.Fatalf("code %s", code)
		}
	default:
		t.Fatal("the batch was not refused")
	}
	if messages, captures := n.historyEntries(); messages != 0 || captures != 0 {
		t.Fatalf("%d %d", messages, captures)
	}
}

func TestAnUnreadableOldMessageDoesNotFailTheBatch(t *testing.T) {
	unreadableAt := func(at int64) *waHistorySync.HistorySync {
		broken := textMessage("broken", "501@lid", uint64(at), "x")
		broken.Message.Key.FromMe = proto.Bool(true)
		broken.Message.OriginalSelfAuthorUserJIDString = proto.String("a:b:c@s.whatsapp.net")
		return batchOf(conversationOf("501@lid", broken, textMessage("fine", "501@lid", capturedAt, "hi")))
	}
	h, n := startHistoryLife(t, bigBuffer)
	h.admit(t, "old", capturedAt, unreadableAt(capturedAt-61*day))
	if got := idsOf(t, n); got != "fine" {
		t.Fatalf("kept %q", got)
	}
	// the same message inside the cut refuses its batch
	inside, stored := startHistoryLife(t, bigBuffer)
	inside.admit(t, "recent", capturedAt, unreadableAt(capturedAt))
	if messages, _ := stored.historyEntries(); messages != 0 || len(inside.rejected) != 1 {
		t.Fatalf("%d entries, %d rejections", messages, len(inside.rejected))
	}
}

func TestABatchWithEveryMessageDroppedStillPublishesItsMappingsAndProfiles(t *testing.T) {
	h, n := startHistoryLife(t, bigBuffer)
	batch := batchOf(conversationOf("501@lid", textMessage("old", "501@lid", windowStart-1, "x")))
	batch.Conversations[0].Username = proto.String("carla.rios")
	batch.PhoneNumberToLidMappings = []*waHistorySync.PhoneNumberToLIDMapping{lidMapping("51999999999@s.whatsapp.net", "501@lid")}
	h.admit(t, "batch", capturedAt, batch)
	all := strings.Join(n.payloads(), "\n")
	if len(messageEntries(t, n)) != 0 || !strings.Contains(all, "identityMappings") || !strings.Contains(all, "contactProfiles") {
		t.Fatalf("payloads %s", all)
	}
}

func TestHistoryEntriesCarryTheMarkResolvedOrNotAndLiveEntriesDoNot(t *testing.T) {
	h, n := startHistoryLife(t, bigBuffer)
	unmapped := types.JID{User: "51988888888", Server: types.DefaultUserServer}.String()
	h.admit(t, "batch", capturedAt, batchOf(
		conversationOf("501@lid", textMessage("resolved", "501@lid", capturedAt, "hi")),
		conversationOf(unmapped, textMessage("unresolved", unmapped, capturedAt, "hi"))))
	h.receiveAt("live-late", "hi", time.Unix(capturedAt-2*day, 0)).ack(t)
	entries := messageEntries(t, n)
	if e := entries["resolved"]; e.Kind != "message" || !e.History {
		t.Fatalf("resolved %+v", e)
	}
	if e := entries["unresolved"]; e.Kind != "unresolvedMessage" || !e.History {
		t.Fatalf("unresolved %+v", e)
	}
	if e, found := entries["live-late"]; !found || e.History {
		t.Fatalf("live %+v", e)
	}
}
