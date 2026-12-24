package protocolstore

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"yoyos-whatsapp/internal/protocolstate"
)

type nativeEntry struct {
	sequence int
	payload  string
}

type controlledStorage struct {
	mu                        sync.Mutex
	revision, sessionRevision uint64
	records                   []protocolstate.Record
	inbox                     []nativeEntry
	nextSequence              int
	captures                  []Capture
	calls                     []ApplyRequest
	errCode                   Code
	loseReply                 bool
	malformedReply            bool
	onApply                   func()
}

// inboxBytes is what native keeps in meta.inbox_bytes: payload plus the sealing overhead.
func (n *controlledStorage) inboxBytes() int64 {
	var total int64
	for _, entry := range n.inbox {
		total += EntrySize(entry.payload)
	}
	return total
}

// payloads are the inbox entries in sequence order, as TypeScript would read them.
func (n *controlledStorage) payloads() []string {
	n.mu.Lock()
	defer n.mu.Unlock()
	out := make([]string, len(n.inbox))
	for i, entry := range n.inbox {
		out[i] = entry.payload
	}
	return out
}

// deleteInbox removes the first count entries, like deleteInboxEntries does.
func (n *controlledStorage) deleteInbox(count int) int64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.inbox = n.inbox[count:]
	return n.inboxBytes()
}

func (n *controlledStorage) ReadState(request string) (string, error) {
	if request != `{"contractVersion":2}` {
		return "", errors.New("wrong read request")
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	var sess *session
	if n.sessionRevision != 0 {
		sess = &session{AccountID: "123@lid", ProtocolSchemaVersion: 1, Records: append([]protocolstate.Record{}, n.records...)}
	}
	b, _ := json.Marshal(response[readData]{ContractVersion: 2, Success: true, Data: &readData{Revision: fmt.Sprint(n.revision), SessionRevision: fmt.Sprint(n.sessionRevision), Session: sess, InboxBytes: n.inboxBytes()}})
	return string(b), nil
}
func (n *controlledStorage) ReadHistoryCaptures(request string) (string, error) {
	var in struct {
		ContractVersion int `json:"contractVersion"`
		Limit           int `json:"limit"`
	}
	if err := json.Unmarshal([]byte(request), &in); err != nil || in.ContractVersion != 2 || in.Limit < 1 {
		return "", errors.New("wrong captures request")
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	captures := append([]Capture{}, n.captures...)
	if len(captures) > in.Limit {
		captures = captures[:in.Limit]
	}
	b, _ := json.Marshal(response[capturesData]{ContractVersion: 2, Success: true, Data: &capturesData{Captures: captures}})
	return string(b), nil
}
func (n *controlledStorage) ApplyChanges(request string) (string, error) {
	var a ApplyRequest
	if err := json.Unmarshal([]byte(request), &a); err != nil {
		return "", err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	n.calls = append(n.calls, a)
	if n.onApply != nil {
		n.onApply()
	}
	if n.errCode != "" {
		b, _ := json.Marshal(response[appliedInbox]{ContractVersion: 2, Error: &struct {
			Code    Code   `json:"code"`
			Message string `json:"message"`
		}{n.errCode, "rejected"}})
		return string(b), nil
	}
	if a.ContractVersion != 2 {
		return "", errors.New("wrong contract version")
	}
	if a.GenerationID != "gen" {
		return "", errors.New("wrong generation")
	}
	if a.AccountID != "123@lid" {
		return "", errors.New("wrong account")
	}
	if a.ExpectedSessionRevision != fmt.Sprint(n.sessionRevision) {
		return "", errors.New("wrong expected revision")
	}
	current := map[string]protocolstate.Record{}
	for _, r := range n.records {
		current[recordID(r.RecordType, r.RecordKey)] = r
	}
	for _, c := range a.ProtocolChanges {
		key := recordID(c.RecordType, c.RecordKey)
		switch c.Operation {
		case "put":
			current[key] = protocolstate.Record{RecordType: c.RecordType, RecordKey: c.RecordKey, ValueBase64: c.ValueBase64}
		case "delete":
			delete(current, key)
		default:
			return "", errors.New("unknown operation")
		}
	}
	next := make([]protocolstate.Record, 0, len(current))
	for _, r := range current {
		next = append(next, r)
	}
	if _, err := protocolstate.Encode(next); err != nil {
		return "", err
	}
	n.records = next
	n.revision++
	if len(a.ProtocolChanges) > 0 {
		n.sessionRevision = n.revision
	}
	for _, insert := range a.InboxInserts {
		n.nextSequence++
		n.inbox = append(n.inbox, nativeEntry{n.nextSequence, insert.Payload})
	}
	for _, capture := range a.CaptureInserts {
		n.captures = append(n.captures, capture)
	}
	for _, id := range a.CaptureDeletes {
		for i := range n.captures {
			if n.captures[i].CaptureID == id {
				n.captures = append(n.captures[:i], n.captures[i+1:]...)
				break
			}
		}
	}
	if n.loseReply {
		return "", errors.New("reply lost after commit")
	}
	if n.malformedReply {
		return `{"contractVersion":2,"success":true,"data":{}`, nil
	}
	b, _ := json.Marshal(response[appliedInbox]{ContractVersion: 2, Success: true, Data: &appliedInbox{fmt.Sprint(n.revision), fmt.Sprint(n.sessionRevision), n.inboxBytes()}})
	return string(b), nil
}
func openTest(t *testing.T, n *controlledStorage) *Store {
	t.Helper()
	s, e := Open(n, "gen", "123@lid", 10<<20, 10<<20)
	if e != nil {
		t.Fatal(e)
	}
	return s
}
func codeIs(t *testing.T, err error, code Code) {
	t.Helper()
	var typed *Error
	if !errors.As(err, &typed) || typed.Code != code {
		t.Fatalf("want %s, got %v", code, err)
	}
	if !errors.Is(err, store.ErrLocalStorage) {
		t.Fatalf("%s is not marked as a local storage failure", code)
	}
}
func TestEmptyReadAndReadFailure(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	if s.revision != 0 || s.sessionRevision != 0 || len(s.records) != 0 {
		t.Fatal("not empty")
	}
	if e := s.DeleteSession(context.Background(), "123:1"); e != nil || len(n.calls) != 0 {
		t.Fatal("absent delete published", e)
	}
	_, e := Open(readFailure{}, "gen", "123@lid", 1, 1)
	codeIs(t, e, StorageFailed)
	_, e = Open(&badRead{}, "gen", "123@lid", 1, 1)
	codeIs(t, e, StateInvalid)
}

func TestProtocolWriteAfterIndependentInboxDeletion(t *testing.T) {
	native := &controlledStorage{revision: 5, sessionRevision: 5}
	protocol := openTest(t, native)
	// Deleting inbox entries advances the global revision, not sessionRevision.
	native.revision = 6
	if err := protocol.PutNCTSalt(context.Background(), []byte{1}); err != nil {
		t.Fatal(err)
	}
	if native.revision != 7 || native.sessionRevision != 7 || protocol.StopReason() != nil {
		t.Fatal("confirmation caused false uncertain commit")
	}
	if native.calls[0].ExpectedSessionRevision != "5" {
		t.Fatal("wrong concurrency token")
	}
}

type readFailure struct{}

func (readFailure) ReadState(string) (string, error)           { return "", errors.New("disk") }
func (readFailure) ApplyChanges(string) (string, error)        { panic("unused") }
func (readFailure) ReadHistoryCaptures(string) (string, error) { panic("unused") }

type badRead struct{}

func (*badRead) ReadState(string) (string, error) {
	return `{"contractVersion":2,"success":true,"data":{"revision":"0","sessionRevision":"0","session":null,"inboxBytes":-1}}`, nil
}
func (*badRead) ApplyChanges(string) (string, error)        { panic("unused") }
func (*badRead) ReadHistoryCaptures(string) (string, error) { panic("unused") }
func TestTransactionStagesAndOrderedDelta(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	ctx := context.Background()
	a := "alice.0:0"
	id := [32]byte{1}
	err := s.DoDecryptionTxn(ctx, func(tx context.Context) error {
		if err := s.PutIdentity(tx, a, id); err != nil {
			return err
		}
		ok, e := s.IsTrustedIdentity(tx, a, id)
		if e != nil || !ok {
			t.Fatalf("staged identity %v %v", ok, e)
		}
		if e := s.PutSession(tx, a, []byte("session")); e != nil {
			return e
		}
		got, e := s.GetSession(tx, a)
		if e != nil || string(got) != "session" {
			t.Fatalf("staged session %q %v", got, e)
		}
		if e := s.DeleteSession(tx, a); e != nil {
			return e
		}
		if got, e = s.GetSession(tx, a); e != nil || got != nil {
			t.Fatalf("staged delete %q %v", got, e)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(n.calls) != 1 || len(n.calls[0].ProtocolChanges) != 3 {
		t.Fatalf("delta: %+v", n.calls)
	}
	want := []string{"put", "put", "delete"}
	for i, c := range n.calls[0].ProtocolChanges {
		if c.Operation != want[i] {
			t.Fatal("wrong order")
		}
	}
	if n.calls[0].ExpectedSessionRevision != "0" || n.sessionRevision != 1 {
		t.Fatal("session revision")
	}
	if got, e := s.GetSession(ctx, a); e != nil || got != nil {
		t.Fatal("delete not durable")
	}
}
func TestRollbackAndStickyMutationError(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	ctx := context.Background()
	e := s.DoDecryptionTxn(ctx, func(tx context.Context) error {
		_ = s.PutNCTSalt(tx, []byte("valid"))
		return errors.New("decrypt rejected")
	})
	if e == nil || len(n.calls) != 0 {
		t.Fatal("rollback failed")
	}
	codeIs(t, e, StorageFailed)
	n = &controlledStorage{}
	s = openTest(t, n)
	e = s.DoDecryptionTxn(ctx, func(tx context.Context) error {
		_ = s.PutNCTSalt(tx, []byte("valid"))
		_ = s.PutNCTSalt(tx, nil)
		return nil
	})
	if e == nil || len(n.calls) != 0 {
		t.Fatal("ignored mutation error committed")
	}
	n = &controlledStorage{}
	s = openTest(t, n)
	protocolErr := errors.New("bad ciphertext")
	if got := s.DoDecryptionTxn(ctx, func(context.Context) error { return protocolErr }); !errors.Is(got, protocolErr) || s.StopReason() != nil {
		t.Fatal("pure protocol error was reclassified", got)
	}
}
func TestDurableCallbackAndUncertainCommit(t *testing.T) {
	for _, mode := range []string{"lost", "malformed"} {
		t.Run(mode, func(t *testing.T) {
			n := &controlledStorage{loseReply: mode == "lost", malformedReply: mode == "malformed"}
			s := openTest(t, n)
			e := s.PutNCTSalt(context.Background(), []byte("salt"))
			codeIs(t, e, UncertainCommit)
			if n.revision != 1 || s.revision != 1 {
				t.Fatal("readback did not observe published state")
			}
			e = s.PutNCTSalt(context.Background(), []byte("again"))
			codeIs(t, e, UncertainCommit)
			if len(n.calls) != 1 {
				t.Fatal("blind retry")
			}
		})
	}
	n := &controlledStorage{errCode: BufferFull}
	s := openTest(t, n)
	e := s.PutNCTSalt(context.Background(), []byte("salt"))
	codeIs(t, e, BufferFull)
	if n.revision != 0 || len(s.records) != 0 {
		t.Fatal("rejected commit mutated view")
	}
}
func TestExternalWriteWaitsAndConfirmDoesNotConflict(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	n := &controlledStorage{}
	n.onApply = func() { n.revision++; close(entered); <-release }
	s := openTest(t, n)
	done := make(chan error, 1)
	go func() { done <- s.PutNCTSalt(context.Background(), []byte("x")) }()
	<-entered
	select {
	case <-done:
		t.Fatal("returned before durable callback")
	default:
	}
	// A native confirmation may advance global revision while preserving session revision.
	close(release)
	if e := <-done; e != nil {
		t.Fatal(e)
	}
	if s.revision != n.revision || s.sessionRevision != n.sessionRevision {
		t.Fatal("revision mismatch")
	}
}
func TestLIDMappingAccountScopeAndUnexpectedRecovery(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	pn, _ := types.ParseJID("123@s.whatsapp.net")
	lid, _ := types.ParseJID("456@lid")
	if e := s.PutLIDMapping(context.Background(), lid, pn); e != nil {
		t.Fatal(e)
	}
	got, e := s.GetLIDForPN(context.Background(), pn)
	if e != nil || got != lid {
		t.Fatal(got, e)
	}
	got, e = s.GetPNForLID(context.Background(), lid)
	if e != nil || got != pn {
		t.Fatal(got, e)
	}
	other, _ := types.ParseJID("789@s.whatsapp.net")
	e = s.PutLIDMapping(context.Background(), lid, other)
	codeIs(t, e, InvalidRequest)
	codeIs(t, s.StopReason(), InvalidRequest)
	s = openTest(t, n)
	third, _ := types.ParseJID("999@lid")
	e = s.PutManyLIDMappings(context.Background(), []store.LIDMapping{{LID: third, PN: other}, {LID: lid, PN: other}})
	codeIs(t, e, InvalidRequest)
	s = openTest(t, n)
	if got, e = s.GetLIDForPN(context.Background(), other); e != nil || !got.IsEmpty() {
		t.Fatal("bulk mapping partly committed", got, e)
	}
	codeIs(t, s.PutBufferedEvent(context.Background(), [32]byte{}, []byte("body"), time.Now()), RecoveryContextMissing)
	buffered, e := s.GetBufferedEvent(context.Background(), [32]byte{})
	if e != nil || buffered != nil {
		t.Fatal("absent retry marker is not empty", buffered, e)
	}
	codeIs(t, s.ClearBufferedEventPlaintext(context.Background(), [32]byte{}), StateInvalid)
	if e := s.DeleteOldBufferedHashes(context.Background()); e != nil {
		t.Fatal(e)
	}
	_, _, e = s.GetOutgoingEvent(context.Background(), pn, lid, "id")
	codeIs(t, e, OutgoingUnsupported)
	codeIs(t, s.AddOutgoingEvent(context.Background(), pn, "id", "v2", []byte{1}), OutgoingUnsupported)
	codeIs(t, s.DeleteOldOutgoingEvents(context.Background()), OutgoingUnsupported)
	if len(n.records) != len(snapshotRecords(s)) {
		t.Fatal("local view differs from durable state")
	}
}
func snapshotRecords(s *Store) []protocolstate.Record {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]protocolstate.Record, 0, len(s.records))
	for _, r := range s.records {
		out = append(out, r)
	}
	return out
}
func TestTxnPanicStopsWithoutPublishing(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	e := s.DoDecryptionTxn(context.Background(), func(tx context.Context) error { _ = s.PutNCTSalt(tx, []byte{1}); panic("sensitive") })
	codeIs(t, e, StorageFailed)
	if len(n.calls) != 0 {
		t.Fatal("panic published staged writes")
	}
	codeIs(t, s.PutNCTSalt(context.Background(), []byte{2}), StorageFailed)
}
func TestGenerationRetiredWhileWaitingOnNative(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	n := &controlledStorage{}
	n.onApply = func() { close(entered); <-release; n.errCode = StaleGeneration }
	s := openTest(t, n)
	done := make(chan error, 1)
	go func() { done <- s.PutNCTSalt(context.Background(), []byte{1}) }()
	<-entered
	close(release)
	codeIs(t, <-done, StaleGeneration)
	if n.revision != 0 {
		t.Fatal("retired generation committed")
	}
	codeIs(t, s.PutNCTSalt(context.Background(), []byte{2}), StaleGeneration)
	if len(n.calls) != 1 {
		t.Fatal("late second write reached native")
	}
}
func TestNativeApplyPanicStopsAndReadsBack(t *testing.T) {
	n := &controlledStorage{}
	n.onApply = func() { panic("native panic") }
	s := openTest(t, n)
	codeIs(t, s.PutNCTSalt(context.Background(), []byte{1}), UncertainCommit)
	if s.ReadbackError() != nil || s.revision != 0 {
		t.Fatal("panic readback failed")
	}
	if len(n.calls) != 1 {
		t.Fatal("unexpected retry")
	}
}

func TestLIDDeviceMappingUsesAccountScopedKey(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	pn := types.NewADJID("123", 0, 7)
	lid := types.JID{User: "456", Server: types.HiddenUserServer, Device: 8}
	if err := s.PutLIDMapping(context.Background(), lid, pn); err != nil {
		t.Fatal(err)
	}
	got, err := s.GetLIDForPN(context.Background(), pn)
	if err != nil || got.User != lid.User || got.Device != pn.Device {
		t.Fatalf("LID device: %v %v", got, err)
	}
	got, err = s.GetPNForLID(context.Background(), lid)
	if err != nil || got.User != pn.User || got.Device != lid.Device {
		t.Fatalf("PN device: %v %v", got, err)
	}
	if len(n.records) != 1 {
		t.Fatalf("mapping records: %d", len(n.records))
	}
}

func TestAppStateVersionAndMACsCommitAsOneTransaction(t *testing.T) {
	native := &controlledStorage{}
	s := openTest(t, native)
	ctx := context.Background()
	var oldIndex, newIndex [32]byte
	oldIndex[0], newIndex[0] = 1, 2
	if err := s.PutAppStateVersion(ctx, "regular", 1, [128]byte{1}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutAppStateMutationMACs(ctx, "regular", 1, []store.AppStateMutationMAC{{IndexMAC: oldIndex[:], ValueMAC: make([]byte, 32)}}); err != nil {
		t.Fatal(err)
	}
	before := len(native.calls)
	err := s.DoDecryptionTxn(ctx, func(tx context.Context) error {
		if err := s.PutAppStateVersion(tx, "regular", 2, [128]byte{2}); err != nil {
			return err
		}
		if err := s.DeleteAppStateMutationMACs(tx, "regular", [][]byte{oldIndex[:]}); err != nil {
			return err
		}
		if err := s.PutAppStateMutationMACs(tx, "regular", 2, []store.AppStateMutationMAC{{IndexMAC: newIndex[:], ValueMAC: make([]byte, 32)}}); err != nil {
			return err
		}
		version, hash, err := s.GetAppStateVersion(tx, "regular")
		if err != nil || version != 2 || hash[0] != 2 {
			t.Fatal("transaction did not read staged version", err)
		}
		return nil
	})
	if err != nil || len(native.calls) != before+1 || len(native.calls[before].ProtocolChanges) != 3 {
		t.Fatal("app-state update split into multiple publications", err)
	}
	reopened := openTest(t, native)
	version, hash, err := reopened.GetAppStateVersion(ctx, "regular")
	if err != nil || version != 2 || hash[0] != 2 {
		t.Fatal("version absent on readback", err)
	}
	if mac, err := reopened.GetAppStateMutationMAC(ctx, "regular", newIndex[:]); err != nil || mac == nil {
		t.Fatal("new MAC absent on readback", err)
	}
	if mac, err := reopened.GetAppStateMutationMAC(ctx, "regular", oldIndex[:]); err != nil || mac != nil {
		t.Fatal("old MAC survived readback", err)
	}
}

func TestDeleteAppStateVersionAlsoDeletesMACs(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	ctx := context.Background()
	index := make([]byte, 32)
	if err := s.PutAppStateVersion(ctx, "regular", 1, [128]byte{1}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutAppStateMutationMACs(ctx, "regular", 1, []store.AppStateMutationMAC{{IndexMAC: index, ValueMAC: make([]byte, 32)}}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutAppStateVersion(ctx, "other", 1, [128]byte{1}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutAppStateMutationMACs(ctx, "other", 1, []store.AppStateMutationMAC{{IndexMAC: index, ValueMAC: make([]byte, 32)}}); err != nil {
		t.Fatal(err)
	}
	before := len(n.calls)
	if err := s.DeleteAppStateVersion(ctx, "regular"); err != nil {
		t.Fatal(err)
	}
	if len(n.calls) != before+1 || len(n.calls[before].ProtocolChanges) != 2 {
		t.Fatal("version and MAC were not one commit")
	}
	if value, err := s.GetAppStateMutationMAC(ctx, "regular", index); err != nil || value != nil {
		t.Fatalf("stale MAC: %v %v", value, err)
	}
	if value, err := s.GetAppStateMutationMAC(ctx, "other", index); err != nil || value == nil {
		t.Fatalf("unrelated MAC lost: %v %v", value, err)
	}
}

func TestCapacityRejectionStopsGeneration(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	ctx := context.Background()
	if err := s.PutNCTSalt(ctx, make([]byte, 5<<20)); err != nil {
		t.Fatal(err)
	}
	err := s.PutSession(ctx, "alice.0:0", make([]byte, 5<<20))
	codeIs(t, err, SessionFull)
	codeIs(t, s.StopReason(), SessionFull)
	codeIs(t, s.PutNCTSalt(ctx, []byte{1}), SessionFull)
	if len(n.calls) != 1 {
		t.Fatal("write followed capacity rejection")
	}
}

// The inbox entry, the Signal change and the new byte count are one native publication.
func TestInboxEntryCommitsWithProtocolChangesAndReportsBytes(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	ctx := context.Background()
	e := s.DoDecryptionTxn(ctx, func(tx context.Context) error {
		if e := s.PutIdentity(tx, "123:1", [32]byte{1}); e != nil {
			return e
		}
		return s.StageInbox(tx, `{"contractVersion":2,"kind":"message","message":{}}`)
	})
	if e != nil {
		t.Fatal(e)
	}
	if len(n.calls) != 1 || len(n.calls[0].ProtocolChanges) != 1 || len(n.calls[0].InboxInserts) != 1 || n.calls[0].ContractVersion != 2 {
		t.Fatalf("protocol and inbox were not one native publication: %+v", n.calls)
	}
	if s.InboxBytes() != n.inboxBytes() || s.InboxBytes() == 0 {
		t.Fatalf("Go does not know the inbox size: %d vs %d", s.InboxBytes(), n.inboxBytes())
	}
	if _, e = Open(n, "gen", "123@lid", 10<<20, 10<<20); e != nil {
		t.Fatal("readback rejected the inbox", e)
	}
}

func TestEmptyInboxPayloadNeverReachesNative(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	codeIs(t, s.StageInbox(context.Background(), ""), InvalidRequest)
	if len(n.calls) != 0 {
		t.Fatal("malformed entry reached native callback")
	}
}

func TestReadRejectsNegativeInboxBytes(t *testing.T) {
	_, err := Open(&badRead{}, "gen", "123@lid", 1024, 1024)
	codeIs(t, err, StateInvalid)
}

// A stored mapping adds an identityMappings entry in the commit that stored it, and only a new pair does.
func TestMappingCommitAddsAnIdentityMappingsEntry(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	pn, _ := types.ParseJID("123@s.whatsapp.net")
	lid, _ := types.ParseJID("456@lid")
	if e := s.PutNCTSalt(context.Background(), []byte{1}); e != nil || len(n.inbox) != 0 {
		t.Fatalf("an unrelated write added an entry: %v %d", e, len(n.inbox))
	}
	if e := s.PutLIDMapping(context.Background(), lid, pn); e != nil {
		t.Fatal(e)
	}
	if got := n.payloads(); len(got) != 1 || got[0] != `{"contractVersion":2,"kind":"identityMappings","accountId":"123@lid","mappings":[{"phoneId":"123@s.whatsapp.net","lid":"456@lid"}]}` {
		t.Fatalf("mapping entry: %v", got)
	}
	if e := s.PutLIDMapping(context.Background(), lid, pn); e != nil || len(n.inbox) != 1 {
		t.Fatalf("the same pair again added an entry: %v %d", e, len(n.inbox))
	}
	if e := s.PutManyLIDMappings(context.Background(), nil); e != nil || len(n.inbox) != 1 {
		t.Fatalf("an empty batch added an entry: %v %d", e, len(n.inbox))
	}
	other, _ := types.ParseJID("789@lid")
	if e := s.PutLIDMapping(context.Background(), other, pn); e != nil || len(n.inbox) != 2 {
		t.Fatalf("a replaced mapping is a new pair: %v %d", e, len(n.inbox))
	}
	n.errCode = StorageFailed // a failed commit never reports a mapping
	third, _ := types.ParseJID("321@lid")
	if e := s.PutLIDMapping(context.Background(), third, pn); e == nil || len(n.inbox) != 2 {
		t.Fatalf("a failed commit stored an entry: %v %d", e, len(n.inbox))
	}
}

func TestMoreThan500MappingsAreSplitIntoSeveralEntries(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	var mappings []store.LIDMapping
	for i := 1; i <= 1201; i++ {
		mappings = append(mappings, store.LIDMapping{PN: types.NewJID(fmt.Sprint(51900000000+i), types.DefaultUserServer), LID: types.NewJID(fmt.Sprint(7000+i), types.HiddenUserServer)})
	}
	if e := s.PutManyLIDMappings(context.Background(), mappings); e != nil {
		t.Fatal(e)
	}
	if len(n.calls) != 1 || len(n.calls[0].InboxInserts) != 3 {
		t.Fatalf("expected one commit with 3 entries: %+v", n.calls)
	}
	counts := []int{}
	for _, payload := range n.payloads() {
		var entry struct {
			Mappings []MappingPair `json:"mappings"`
		}
		if err := json.Unmarshal([]byte(payload), &entry); err != nil {
			t.Fatal(err)
		}
		counts = append(counts, len(entry.Mappings))
	}
	if counts[0] != 500 || counts[1] != 500 || counts[2] != 201 {
		t.Fatalf("entry sizes %v", counts)
	}
}

// An inbox that cannot take the entry pauses reception without publishing anything; the same
// admission goes through once the app deleted entries and Go was told.
func TestFullInboxRefusesAdmissionUntilInboxBytesChanged(t *testing.T) {
	n := &controlledStorage{}
	s, e := Open(n, "gen", "123@lid", 600, 600)
	if e != nil {
		t.Fatal(e)
	}
	ctx := context.Background()
	payload := `{"contractVersion":2,"kind":"message","message":{"id":"` + strings.Repeat("a", 300) + `"}}`
	if e := s.StageInbox(ctx, payload); e != nil {
		t.Fatal(e)
	}
	e = s.StageInbox(ctx, payload)
	var typed *Error
	if !errors.As(e, &typed) || typed.Code != BufferFull || typed.Oversize || typed.Needed != EntrySize(payload) {
		t.Fatalf("a full inbox is a waiting BufferFull: %v", e)
	}
	waiting := make(chan error, 1)
	go func() { waiting <- s.AwaitCapacity(ctx, typed.Needed) }()
	select {
	case <-waiting:
		t.Fatal("capacity wait returned before any deletion")
	case <-time.After(20 * time.Millisecond):
	}
	s.InboxBytesChanged(n.deleteInbox(1))
	select {
	case err := <-waiting:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("deleting entries did not wake the capacity wait")
	}
}

func TestEntryLargerThanTheWholeInboxIsOversize(t *testing.T) {
	n := &controlledStorage{}
	s, _ := Open(n, "gen", "123@lid", 100, 100)
	e := s.StageInbox(context.Background(), `{"contractVersion":2,"kind":"message","message":{"id":"`+strings.Repeat("a", 200)+`"}}`)
	var typed *Error
	if !errors.As(e, &typed) || typed.Code != BufferFull || !typed.Oversize {
		t.Fatalf("want oversize: %v", e)
	}
	if len(n.calls) != 0 {
		t.Fatal("an oversize entry reached native")
	}
}

func TestInboxBytesChangedNeverBlocks(t *testing.T) {
	s := openTest(t, &controlledStorage{})
	s.mu.Lock() // a commit in flight holds the store lock
	done := make(chan struct{})
	go func() { s.InboxBytesChanged(0); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("InboxBytesChanged waited for the store lock")
	}
	s.mu.Unlock()
}

func TestProfilePayloadsSplitAt500(t *testing.T) {
	var profiles []ContactProfile
	for i := 1; i <= 1001; i++ {
		profiles = append(profiles, ContactProfile{ChatID: fmt.Sprintf("%d@lid", 7000+i), Username: "user"})
	}
	payloads, err := profilePayloads("123@lid", profiles)
	if err != nil {
		t.Fatal(err)
	}
	counts := []int{}
	for _, payload := range payloads {
		var entry struct {
			Kind     string           `json:"kind"`
			Profiles []ContactProfile `json:"profiles"`
		}
		if err := json.Unmarshal([]byte(payload), &entry); err != nil || entry.Kind != "contactProfiles" {
			t.Fatalf("entry %v %+v", err, entry)
		}
		counts = append(counts, len(entry.Profiles))
	}
	if len(counts) != 3 || counts[0] != 500 || counts[1] != 500 || counts[2] != 1 {
		t.Fatalf("entry sizes %v", counts)
	}
}

// A send holds the session lock while it reads, advances and stores; a decryption must wait for it,
// and the other way around, or one of the two updates is lost.
func TestAMessageDecryptedWhileAnotherIsEncryptedForTheSameBuyerKeepsBothSessionUpdates(t *testing.T) {
	n := &controlledStorage{}
	s := openTest(t, n)
	ctx := context.Background()
	const address = "555_1:0"
	appendTo := func(ctx context.Context, mark byte) error {
		current, err := s.GetSession(ctx, address)
		if err != nil {
			return err
		}
		return s.PutSession(ctx, address, append(current, mark))
	}
	if err := s.PutSession(ctx, address, []byte{'0'}); err != nil {
		t.Fatal(err)
	}
	unlock := s.LockSessions() // the send: it has read the session and not yet stored it
	current, err := s.GetSession(ctx, address)
	if err != nil {
		t.Fatal(err)
	}
	decrypted := make(chan error, 1)
	go func() {
		decrypted <- s.DoDecryptionTxn(ctx, func(ctx context.Context) error { return appendTo(ctx, 'd') })
	}()
	select {
	case err := <-decrypted:
		t.Fatalf("decryption ran while a send held the sessions: %v", err)
	case <-time.After(200 * time.Millisecond):
	}
	if err := s.PutSession(ctx, address, append(current, 's')); err != nil {
		t.Fatal(err)
	}
	unlock()
	if err := <-decrypted; err != nil {
		t.Fatal(err)
	}
	if got, _ := s.GetSession(ctx, address); string(got) != "0sd" {
		t.Fatalf("session updates lost: %q", got)
	}
}
