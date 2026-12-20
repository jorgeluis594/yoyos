package protocolstore

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/protocolstate"
)

func historyInsert(body string) InboxInsert {
	return InboxInsert{Payload: `{"contractVersion":2,"kind":"message","message":{"id":"` + body + `","accountId":"123@lid"}}`}
}

func captureOf(n int, account, path string) Capture {
	payload, _ := EncodeCapturePayload(`{"version":1,"id":"n`+fmt.Sprint(n)+`","messageType":"history-notification"}`, notificationFor(path))
	return Capture{CaptureID: fmt.Sprintf("wa-capture:v1:%032x", n), AccountID: account, Payload: payload}
}

func openLimited(t *testing.T, n *controlledStorage, limit int64) *Store {
	t.Helper()
	s, err := Open(n, "gen", "123@lid", limit, limit)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// IT-HIS-01: protocol changes, every insert and the batch marker are one publication.
func TestAdmitHistoryBatchPublishesChangesInsertsAndMarkerTogether(t *testing.T) {
	native := &controlledStorage{}
	s := openTest(t, native)
	marker := [32]byte{7}
	batch := HistoryBatch{Marker: marker, Inserts: []InboxInsert{historyInsert("a"), historyInsert("b")},
		Stage: func(ctx context.Context) error { return s.PutNCTSalt(ctx, []byte("salt")) }}
	if err := s.AdmitHistoryBatch(context.Background(), batch); err != nil {
		t.Fatal(err)
	}
	if len(native.calls) != 1 || len(native.calls[0].InboxInserts) != 2 || len(native.calls[0].ProtocolChanges) != 2 {
		t.Fatalf("one publication carries the salt, the marker and both inserts: %+v", native.calls)
	}
	kinds := map[string]bool{}
	for _, change := range native.calls[0].ProtocolChanges {
		kinds[change.RecordType] = true
	}
	if !kinds["nct-salt"] || !kinds["retry-hash"] {
		t.Fatalf("changes %v", kinds)
	}
	if done, err := s.HistoryAdmitted(marker); err != nil || !done {
		t.Fatalf("the marker is durable: %v %v", done, err)
	}
	reopened := openTest(t, native)
	if done, _ := reopened.HistoryAdmitted(marker); !done {
		t.Fatal("the marker survives a restart")
	}
	if err := reopened.AdmitHistoryBatch(context.Background(), batch); !errors.Is(err, ErrHistoryAdmitted) {
		t.Fatalf("a repeated admission is recognized: %v", err)
	}
	if len(native.calls) != 1 {
		t.Fatal("and writes nothing")
	}
}

// IT-HIS-02: a failing stage publishes nothing, not even the inserts that were valid.
func TestAdmitHistoryBatchStageFailureIsAllOrNothing(t *testing.T) {
	native := &controlledStorage{}
	s := openTest(t, native)
	boom := errors.New("staging failed")
	err := s.AdmitHistoryBatch(context.Background(), HistoryBatch{Marker: [32]byte{1}, Inserts: []InboxInsert{historyInsert("a")},
		Stage: func(ctx context.Context) error {
			if e := s.PutNCTSalt(ctx, []byte("salt")); e != nil {
				return e
			}
			return boom
		}})
	if err == nil || len(native.calls) != 0 || len(native.inbox) != 0 {
		t.Fatalf("nothing is published after a failed stage: %v %d %d", err, len(native.calls), len(native.inbox))
	}
	if done, _ := s.HistoryAdmitted([32]byte{1}); done {
		t.Fatal("no marker without a publication")
	}
}

func TestAdmitHistoryBatchRefusesAnEmptyEntry(t *testing.T) {
	native := &controlledStorage{}
	s := openTest(t, native)
	err := s.AdmitHistoryBatch(context.Background(), HistoryBatch{Marker: [32]byte{9}, Inserts: []InboxInsert{{}}})
	codeIs(t, err, InvalidRequest)
	if len(native.calls) != 0 {
		t.Fatal("rejected before any publication")
	}
}

// IT-HIS-03 / IT-HIS-06: the whole batch is decided together beside the entries already in the inbox.
func TestAdmitHistoryBatchCapacityRules(t *testing.T) {
	live := historyInsert(strings.Repeat("l", 500))
	batch := []InboxInsert{historyInsert("a"), historyInsert("b"), historyInsert("c")}
	var total int64
	for _, p := range batch {
		total += EntrySize(p.Payload)
	}
	capture := captureOf(1, "123@lid", "/v/live")
	seed := func(native *controlledStorage, entries ...InboxInsert) {
		for _, entry := range entries {
			native.nextSequence++
			native.inbox = append(native.inbox, nativeEntry{native.nextSequence, entry.Payload})
		}
		native.captures = []Capture{capture}
		native.revision = 1
	}
	admit := func(s *Store) error {
		return s.AdmitHistoryBatch(context.Background(), HistoryBatch{Marker: [32]byte{3}, Capture: capture.CaptureID, Inserts: batch})
	}
	t.Run("exactly the limit is admitted and its capture goes in the same commit", func(t *testing.T) {
		native := &controlledStorage{}
		seed(native)
		if err := admit(openLimited(t, native, total)); err != nil {
			t.Fatal(err)
		}
		if len(native.calls) != 1 || len(native.calls[0].CaptureDeletes) != 1 || len(native.captures) != 0 || len(native.inbox) != 3 {
			t.Fatalf("batch, marker and capture deletion are one commit: %+v captures=%d", native.calls, len(native.captures))
		}
	})
	t.Run("one byte more can never fit an empty inbox", func(t *testing.T) {
		native := &controlledStorage{}
		seed(native)
		err := admit(openLimited(t, native, total-1))
		var typed *Error
		if !errors.As(err, &typed) || typed.Code != BufferFull || !typed.Oversize || typed.Needed != total {
			t.Fatalf("want an oversize refusal, got %v", err)
		}
		if len(native.calls) != 0 || len(native.captures) != 1 {
			t.Fatal("no partial admission and the capture stays")
		}
	})
	t.Run("entries already in the inbox make it wait until InboxBytesChanged", func(t *testing.T) {
		native := &controlledStorage{}
		seed(native, live)
		s := openLimited(t, native, total+EntrySize(live.Payload)/2)
		err := admit(s)
		var typed *Error
		if !errors.As(err, &typed) || typed.Code != BufferFull || typed.Oversize || typed.Needed != total {
			t.Fatalf("want a waiting refusal, got %v", err)
		}
		if s.StopReason() != nil || len(native.calls) != 0 {
			t.Fatal("waiting must not stop the store nor write")
		}
		waiting := make(chan error, 1)
		go func() { waiting <- s.AwaitCapacity(context.Background(), typed.Needed) }()
		select {
		case <-waiting:
			t.Fatal("it must wait for the app to drain the inbox")
		case <-time.After(20 * time.Millisecond):
		}
		s.InboxBytesChanged(native.deleteInbox(1))
		if err := <-waiting; err != nil {
			t.Fatal(err)
		}
		if err := admit(s); err != nil {
			t.Fatalf("the freed space admits the batch: %v", err)
		}
		if len(native.calls) != 1 || len(native.calls[0].InboxInserts) != 3 || len(native.captures) != 0 {
			t.Fatal("admitted whole, capture gone")
		}
	})
	t.Run("the mappings its stage adds count too", func(t *testing.T) {
		native := &controlledStorage{}
		seed(native)
		pn, lid := types.NewJID("51999", types.DefaultUserServer), types.NewJID("777", types.HiddenUserServer)
		s := openLimited(t, native, total+10)
		err := s.AdmitHistoryBatch(context.Background(), HistoryBatch{Marker: [32]byte{4}, Capture: capture.CaptureID, Inserts: batch,
			Stage: func(ctx context.Context) error { return s.PutLIDMapping(ctx, lid, pn) }})
		var typed *Error
		if !errors.As(err, &typed) || typed.Code != BufferFull || !typed.Oversize {
			t.Fatalf("the mapping entry does not fit: %v", err)
		}
		if s.StopReason() != nil || len(native.calls) != 0 {
			t.Fatal("a refusal neither latches nor writes")
		}
	})
}

func captureThrough(t *testing.T, s *Store, builder ReceiveBuilder) {
	t.Helper()
	info := &types.MessageInfo{MessageSource: types.MessageSource{Chat: types.NewJID("123", types.HiddenUserServer), Sender: types.NewJID("123", types.HiddenUserServer), IsFromMe: true}, ID: "message", Timestamp: time.Unix(123, 0)}
	node := &waBinary.Node{Content: []waBinary.Node{{Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": "msg"}, Content: []byte{1, 2, 3}}}}
	ctx, err := CaptureReceive(context.Background(), "123@lid", info, node, builder, stagingProcessor{store: s})
	if err != nil {
		t.Fatal(err)
	}
	err = s.DoDecryptionTxn(store.WithBufferedEventChild(ctx, 0), func(tx context.Context) error {
		return s.PutBufferedEvent(tx, [32]byte{5}, []byte("plain"), time.Unix(124, 0))
	})
	if err != nil {
		t.Fatal(err)
	}
}

// A history notification is captured with the Signal state that consumed it, in the capture table and not in the inbox.
func TestHistoryNotificationIsCapturedAndNeverEntersTheInbox(t *testing.T) {
	native := &controlledStorage{}
	s := openTest(t, native)
	captureThrough(t, s, func(CapturedReceive, CapturedChild, []byte) (string, json.RawMessage, error) {
		return HistoryNotificationState, nil, nil
	})
	if len(native.calls) != 1 || len(native.captures) != 1 || len(native.inbox) != 0 {
		t.Fatalf("captured in the decryption transaction: %d calls, %d captures, %d inbox", len(native.calls), len(native.captures), len(native.inbox))
	}
	capture := native.captures[0]
	if capture.AccountID != "123@lid" || !strings.HasPrefix(capture.CaptureID, "wa-capture:v1:") {
		t.Fatalf("capture row: %+v", capture)
	}
	infoJSON, plaintext, err := DecodeCapture(capture)
	if err != nil || string(plaintext) != "plain" {
		t.Fatalf("capture payload: %v %q", err, plaintext)
	}
	info, err := ParseReceiveInfo(CapturedReceive{AccountID: "123@lid", MessageInfoJSON: infoJSON})
	if err != nil || info.ID != "message" || !info.IsFromMe {
		t.Fatalf("the capture keeps the replay metadata: %v %+v", err, info)
	}
	if buffered, err := s.GetBufferedEvent(context.Background(), [32]byte{5}); err != nil || buffered == nil || buffered.Pending || buffered.Plaintext != nil {
		t.Fatalf("a redelivery is recognized as already processed: %v %v", buffered, err)
	}
}

// The captures a store reads back are the ones it wrote, oldest first, and deleting is one commit.
func TestReadAndDeleteHistoryCaptures(t *testing.T) {
	native := &controlledStorage{captures: []Capture{captureOf(1, "123@lid", "/a"), captureOf(2, "999@lid", "/b")}}
	s := openTest(t, native)
	got, err := s.ReadHistoryCaptures(CaptureLimit)
	if err != nil || len(got) != 2 || got[0].CaptureID != native.captures[0].CaptureID {
		t.Fatalf("%v %v", got, err)
	}
	if _, err := s.ReadHistoryCaptures(CaptureLimit + 1); err == nil {
		t.Fatal("a limit above 16 is refused")
	}
	if err := s.DeleteCaptures(context.Background(), []string{got[1].CaptureID}); err != nil {
		t.Fatal(err)
	}
	if len(native.calls) != 1 || len(native.calls[0].CaptureDeletes) != 1 || len(native.captures) != 1 {
		t.Fatalf("one commit removes it: %+v", native.calls)
	}
}

func TestCheckLIDMappingsRefusesWhatPutWouldRefuse(t *testing.T) {
	native := &controlledStorage{}
	s := openTest(t, native)
	pn := func(n string) types.JID { return types.NewJID(n, types.DefaultUserServer) }
	lid := func(n string) types.JID { return types.NewJID(n, types.HiddenUserServer) }
	if err := s.PutManyLIDMappings(context.Background(), []store.LIDMapping{{LID: lid("1"), PN: pn("10")}}); err != nil {
		t.Fatal(err)
	}
	if err := s.CheckLIDMappings(context.Background(), []store.LIDMapping{{LID: lid("2"), PN: pn("20")}, {LID: lid("3"), PN: pn("10")}}); err != nil {
		t.Fatalf("a new LID and a remapped PN are valid: %v", err)
	}
	conflict := []store.LIDMapping{{LID: lid("1"), PN: pn("11")}}
	err := s.CheckLIDMappings(context.Background(), conflict)
	codeIs(t, err, InvalidRequest)
	if s.StopReason() != nil {
		t.Fatal("checking never latches the store")
	}
	inBatch := []store.LIDMapping{{LID: lid("5"), PN: pn("50")}, {LID: lid("5"), PN: pn("51")}}
	codeIs(t, s.CheckLIDMappings(context.Background(), inBatch), InvalidRequest)
	codeIs(t, s.PutManyLIDMappings(context.Background(), conflict), InvalidRequest)
}

func notificationFor(path string) []byte {
	raw, _ := proto.Marshal(&waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type:                    waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION.Enum(),
		HistorySyncNotification: &waE2E.HistorySyncNotification{DirectPath: proto.String(path)},
	}})
	return raw
}

func markerKey(account, path string) string {
	m := HistoryMarker(account, &waE2E.HistorySyncNotification{DirectPath: proto.String(path)})
	return base64.StdEncoding.EncodeToString(m[:])
}

// The purge is scoped by capture and account: only the markers that live captures of the current
// account reference are kept past the retention, so session growth stays bounded however many captures
// of other accounts, or stuck ones, exist.
func TestPurgeKeepsOnlyTheMarkersOfLiveCapturesOfTheCurrentAccount(t *testing.T) {
	native := &controlledStorage{}
	s := openTest(t, native)
	old := time.Now().Add(-30 * 24 * time.Hour).UnixMilli()
	put := func(key string) {
		if err := s.put(context.Background(), "retry-hash", protocolstate.RetryHash{Version: 1, InsertTimeMS: old, ServerTimeSeconds: 1}, key); err != nil {
			t.Fatal(err)
		}
	}
	// a long-lived session accumulates one retry hash per decrypted message
	for i := 0; i < 200; i++ {
		put(base64.StdEncoding.EncodeToString(append([]byte{byte(i), byte(i >> 8)}, make([]byte, 30)...)))
	}
	put(markerKey("123@lid", "/v/live"))
	put(markerKey("123@lid", "/v/other-batch"))
	put(markerKey("999@lid", "/v/live")) // the marker an unreleased capture of another account would have had
	native.mu.Lock()
	native.captures = []Capture{captureOf(1, "123@lid", "/v/live"), captureOf(2, "999@lid", "/v/live")}
	native.mu.Unlock()
	if err := s.DeleteOldBufferedHashes(context.Background()); err != nil {
		t.Fatal(err)
	}
	kept := scanMap(s.records, "retry-hash")
	if len(kept) != 1 {
		t.Fatalf("only the live capture's marker survives, %d records remain", len(kept))
	}
	want, _ := protocolstate.EncodeKey("retry-hash", markerKey("123@lid", "/v/live"))
	if kept[0].RecordKey != want {
		t.Fatal("the surviving record is not the marker of the live capture")
	}
}

// Rollback runs when a batch whose Stage ran does not publish, whatever the reason, and never otherwise.
func TestRollbackRunsWheneverAStagedBatchIsNotPublished(t *testing.T) {
	native := &controlledStorage{}
	s := openTest(t, native)
	rolled := 0
	batch := func(stage func(context.Context) error) HistoryBatch {
		return HistoryBatch{Marker: [32]byte{byte(rolled + 1)}, Inserts: []InboxInsert{historyInsert("a")}, Stage: stage, Rollback: func() { rolled++ }}
	}
	if err := s.AdmitHistoryBatch(context.Background(), batch(func(context.Context) error { return errors.New("refused") })); !errors.Is(err, ErrHistoryContent) || rolled != 1 {
		t.Fatalf("a refused stage rolls back: %v %d", err, rolled)
	}
	oversize := func(ctx context.Context) error { return s.PutNCTSalt(ctx, make([]byte, 1)) }
	large := batch(oversize)
	large.Inserts[0].Payload = `{"id":"` + strings.Repeat("x", 11<<20) + `"}`
	if err := s.AdmitHistoryBatch(context.Background(), large); err == nil || rolled != 1 {
		t.Fatalf("a batch refused before Stage never ran it, so nothing to roll back: %v %d", err, rolled)
	}
	ok := batch(oversize)
	ok.Marker = [32]byte{42}
	if err := s.AdmitHistoryBatch(context.Background(), ok); err != nil || rolled != 1 {
		t.Fatalf("a published batch is not rolled back: %v %d", err, rolled)
	}
}
