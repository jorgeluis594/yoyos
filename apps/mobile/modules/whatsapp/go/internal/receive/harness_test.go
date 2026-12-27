package receive

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/protocolstate"
	"yoyos-whatsapp/internal/protocolstore"
)

// native is the durable container shared by every simulated process life. It implements the
// storage contract (ReadState, ApplyChanges, ReadHistoryCaptures) and records the order of durable steps.
type native struct {
	mu         sync.Mutex
	revision   uint64
	sessionRev uint64
	records    map[string]protocolstate.Record
	inbox      []inboxRow
	nextSeq    int
	inboxSize  int64 // meta.inbox_bytes, kept incrementally so a large inbox costs nothing to read
	captures   []protocolstore.Capture
	log        *eventLog
	failApply  error                        // returned by ApplyChanges before anything is published
	applyGate  func()                       // runs inside ApplyChanges, before publication
	requests   []protocolstore.ApplyRequest // every publication that was accepted, in order
	calls      map[string]int               // native calls by name
}

type inboxRow struct {
	sequence int
	payload  string
}

type eventLog struct {
	mu    sync.Mutex
	steps []string
}

func (l *eventLog) add(step string) { l.mu.Lock(); l.steps = append(l.steps, step); l.mu.Unlock() }
func (l *eventLog) snapshot() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.steps...)
}

func newNative() *native {
	return &native{records: map[string]protocolstate.Record{}, log: &eventLog{}, calls: map[string]int{}}
}

const account = "123@lid"

func ok(data any) string {
	raw, _ := json.Marshal(map[string]any{"contractVersion": 2, "success": true, "data": data})
	return string(raw)
}
func rejected(code string) string {
	raw, _ := json.Marshal(map[string]any{"contractVersion": 2, "success": false, "error": map[string]string{"code": code, "message": "rejected"}})
	return string(raw)
}

func (n *native) ReadState(string) (string, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.calls["ReadState"]++
	var session any
	if n.sessionRev != 0 {
		records := []protocolstate.Record{}
		for _, r := range n.records {
			records = append(records, r)
		}
		session = map[string]any{"accountId": account, "protocolSchemaVersion": 1, "records": records}
	}
	return ok(map[string]any{"revision": fmt.Sprint(n.revision), "sessionRevision": fmt.Sprint(n.sessionRev), "session": session, "inboxBytes": n.inboxSize}), nil
}

func (n *native) ReadHistoryCaptures(string) (string, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.calls["ReadHistoryCaptures"]++
	captures := append([]protocolstore.Capture{}, n.captures...)
	if len(captures) > protocolstore.CaptureLimit {
		captures = captures[:protocolstore.CaptureLimit]
	}
	return ok(map[string]any{"captures": captures}), nil
}

func (n *native) ApplyChanges(request string) (string, error) {
	var a protocolstore.ApplyRequest
	if err := json.Unmarshal([]byte(request), &a); err != nil {
		return "", err
	}
	n.mu.Lock()
	gate := n.applyGate
	n.mu.Unlock()
	if gate != nil {
		gate()
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	n.calls["ApplyChanges"]++
	if n.failApply != nil {
		return "", n.failApply
	}
	for _, c := range a.ProtocolChanges {
		key := c.RecordType + "\x00" + c.RecordKey
		if c.Operation == "put" {
			n.records[key] = protocolstate.Record{RecordType: c.RecordType, RecordKey: c.RecordKey, ValueBase64: c.ValueBase64}
		} else {
			delete(n.records, key)
		}
	}
	n.requests = append(n.requests, a)
	n.revision++
	if len(a.ProtocolChanges) > 0 {
		n.sessionRev = n.revision
	}
	for _, insert := range a.InboxInserts {
		n.nextSeq++
		n.inbox = append(n.inbox, inboxRow{n.nextSeq, insert.Payload})
		n.inboxSize += protocolstore.EntrySize(insert.Payload)
	}
	if len(a.InboxInserts) > 0 {
		n.log.add("commit")
	}
	n.captures = append(n.captures, a.CaptureInserts...)
	if len(a.CaptureInserts) > 0 {
		n.log.add("capture")
	}
	for _, id := range a.CaptureDeletes {
		for i := range n.captures {
			if n.captures[i].CaptureID == id {
				n.captures = append(n.captures[:i:i], n.captures[i+1:]...)
				n.log.add("release")
				break
			}
		}
	}
	return ok(map[string]any{"revision": fmt.Sprint(n.revision), "sessionRevision": fmt.Sprint(n.sessionRev), "inboxBytes": n.inboxSize}), nil
}

// seed fills the inbox directly, like entries that were committed in earlier lives.
func (n *native) seed(count int, payload string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for range count {
		n.nextSeq++
		n.inbox = append(n.inbox, inboxRow{n.nextSeq, payload})
		n.inboxSize += protocolstore.EntrySize(payload)
	}
}

// deleteInbox is what deleteInboxEntries does for the oldest count entries: it returns the new size.
func (n *native) deleteInbox(count int) int64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, row := range n.inbox[:count] {
		n.inboxSize -= protocolstore.EntrySize(row.payload)
	}
	n.inbox = n.inbox[count:]
	return n.inboxSize
}

func (n *native) inboxCount() int { n.mu.Lock(); defer n.mu.Unlock(); return len(n.inbox) }
func (n *native) payloads() []string {
	n.mu.Lock()
	defer n.mu.Unlock()
	out := make([]string, len(n.inbox))
	for i, row := range n.inbox {
		out[i] = row.payload
	}
	return out
}
func (n *native) callCount(name string) int { n.mu.Lock(); defer n.mu.Unlock(); return n.calls[name] }

// set changes failure-injection fields under the container lock: the receive goroutines read
// them while a test arms or disarms a failure.
func (n *native) set(change func()) { n.mu.Lock(); change(); n.mu.Unlock() }

// life is one process life: a store and a receiver over the same container.
type life struct {
	t        *testing.T
	native   *native
	store    *protocolstore.Store
	recv     *Receiver
	replayed int
	capacity chan int64
	oversize atomic.Int32
	resumed  chan struct{}
	ctx      context.Context
}

var ownDevice = &store.Device{ID: &types.JID{User: "123", Device: 1, Server: types.DefaultUserServer}, LID: types.JID{User: "123", Device: 1, Server: types.HiddenUserServer}}

func (l *life) ReplayRecoveredProtocol(context.Context, *types.MessageInfo, string, []byte) error {
	l.replayed++
	return nil
}

// newLife opens a store with the given inbox limit. Like the bridge, a capacity pause waits for
// the app to free room and then resumes.
func newLife(t *testing.T, n *native, limit int64) *life {
	t.Helper()
	l := &life{t: t, native: n, capacity: make(chan int64, 8), resumed: make(chan struct{}, 8)}
	var ctxCancel context.CancelFunc
	l.ctx, ctxCancel = context.WithCancel(context.Background())
	t.Cleanup(ctxCancel)
	var err error
	if l.store, err = protocolstore.Open(n, "gen", account, limit, limit); err != nil {
		t.Fatal(err)
	}
	l.recv = New(ownDevice, Hooks{
		Capacity: func(needed int64) {
			l.capacity <- needed
			if l.store.AwaitCapacity(l.ctx, needed) == nil {
				l.resumed <- struct{}{}
			}
		},
		Oversize:     func() { l.oversize.Add(1) },
		LocalFailure: func(error) {},
	})
	l.recv.SetProcessor(l)
	return l
}

type received struct {
	ctx   context.Context
	info  *types.MessageInfo
	err   error
	acked chan bool
}

// receive mirrors whatsmeow's order: capture, buffered decryption transaction, then the handler.
func (l *life) receive(id, text string) *received {
	l.t.Helper()
	return l.receiveFrom(id, text, types.JID{User: "555", Server: types.HiddenUserServer})
}

// receiveFrom is receive for a chat addressed by the given JID, such as a phone number.
func (l *life) receiveFrom(id, text string, chat types.JID) *received {
	l.t.Helper()
	return l.receiveFromAt(id, text, chat, time.Unix(1700000000, 0))
}

// receiveAt is receive for a message stamped with the given time, valid or not.
func (l *life) receiveAt(id, text string, at time.Time) *received {
	l.t.Helper()
	return l.receiveFromAt(id, text, types.JID{User: "555", Server: types.HiddenUserServer}, at)
}

func (l *life) receiveFromAt(id, text string, chat types.JID, at time.Time) *received {
	l.t.Helper()
	info := &types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat}, ID: id, Timestamp: at}
	node := &waBinary.Node{Content: []waBinary.Node{{Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": "msg"}, Content: []byte("cipher-" + id)}}}
	plain, err := proto.Marshal(&waE2E.Message{Conversation: proto.String(text)})
	if err != nil {
		l.t.Fatal(err)
	}
	return l.through(info, node, plain)
}

// through takes decrypted content through the receive path up to and including the handler.
func (l *life) through(info *types.MessageInfo, node *waBinary.Node, plain []byte) *received {
	l.t.Helper()
	ctx, err := l.recv.PreDecrypt(context.Background(), info, node)
	if err != nil {
		l.t.Fatal(err)
	}
	r := &received{ctx: ctx, info: info, acked: make(chan bool, 1)}
	hash := [32]byte{}
	copy(hash[:], info.ID)
	if _, err := l.store.GetBufferedEvent(ctx, hash); err != nil { // whatsmeow rereads the buffer before decrypting
		l.t.Fatal(err)
	}
	r.err = l.store.DoDecryptionTxn(store.WithBufferedEventChild(ctx, 0), func(tx context.Context) error {
		serverTime := time.Unix(1700000001, 0)
		if info.Category == "peer" { // a history notification: its own time is the server's
			serverTime = info.Timestamp
		}
		return l.store.PutBufferedEvent(tx, hash, plain, serverTime)
	})
	if r.err != nil {
		l.recv.Finished(ctx, info, r.err)
		return r
	}
	go func() {
		granted := l.recv.Handle(ctx, &events.Message{Info: *info, RawMessage: protoOf(plain)})
		if granted {
			l.native.log.add("ack")
		}
		r.acked <- granted
		l.recv.Finished(ctx, info, nil)
	}()
	return r
}

func protoOf(plain []byte) *waE2E.Message {
	var message waE2E.Message
	_ = proto.Unmarshal(plain, &message)
	return &message
}

func (r *received) ack(t *testing.T) bool {
	t.Helper()
	select {
	case granted := <-r.acked:
		return granted
	case <-time.After(2 * time.Second):
		t.Fatal("handler did not finish")
		return false
	}
}

var errBoom = errors.New("injected native failure")

func hasPayload(n *native, kind string) int {
	count := 0
	for _, payload := range n.payloads() {
		if strings.Contains(payload, `"kind":"`+kind+`"`) {
			count++
		}
	}
	return count
}

func jsonMarshal(v any) ([]byte, error) { return json.Marshal(v) }
