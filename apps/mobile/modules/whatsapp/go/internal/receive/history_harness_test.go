package receive

import (
	"bytes"
	"compress/zlib"
	"context"
	"crypto/sha256"
	"fmt"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"go.mau.fi/whatsmeow/util/keys"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/history"
)

// remoteStub is the server and the client network calls of a history sync: what the phone
// uploaded, and each step the processor takes against it, logged in the order of the
// native steps. The parser and the stores are the pinned dependency's own.
type remoteStub struct {
	mu        sync.Mutex
	log       *eventLog
	client    *whatsmeow.Client
	limits    history.Limits
	batches   map[string][]byte // direct path -> bytes as uploaded (compressed)
	gate      chan struct{}     // when set, Fetch waits for it
	fetchErr  error
	receiptEr error
	deleteErr error
	onReceipt func()
	onDelete  func()

	fetches, parses, stages, receipts, deletes int
	running, maxRunning                        int
}

func (r *remoteStub) Fetch(ctx context.Context, n *waE2E.HistorySyncNotification) ([]byte, error) {
	r.mu.Lock()
	r.fetches++
	r.running++
	if r.running > r.maxRunning {
		r.maxRunning = r.running
	}
	gate, err, data := r.gate, r.fetchErr, r.batches[n.GetDirectPath()]
	r.mu.Unlock()
	r.log.add("fetch")
	defer func() { r.mu.Lock(); r.running--; r.mu.Unlock() }()
	if gate != nil {
		select {
		case <-gate:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if err != nil {
		return nil, err
	}
	// The download honors the limit its context carries, as the patched dependency does.
	return history.Fetch(ctx, n.GetInitialHistBootstrapInlinePayload(), func(ctx context.Context) ([]byte, error) {
		if limit, ok := whatsmeow.MediaDownloadLimit(ctx); ok && int64(len(data)) > limit {
			return nil, whatsmeow.ErrMediaDownloadLimit
		}
		return data, nil
	}, r.limits)
}

func (r *remoteStub) Parse(chat types.JID, web *waWeb.WebMessageInfo) (*events.Message, error) {
	r.mu.Lock()
	r.parses++
	r.mu.Unlock()
	return r.client.ParseWebMessage(chat, web)
}

func (r *remoteStub) Stage(ctx context.Context, batch *waHistorySync.HistorySync) error {
	r.mu.Lock()
	r.stages++
	r.mu.Unlock()
	r.log.add("stage")
	return r.client.StageHistorySync(ctx, batch)
}

func (r *remoteStub) Receipt(_ context.Context, id types.MessageID) error {
	r.mu.Lock()
	r.receipts++
	err, hook := r.receiptEr, r.onReceipt
	r.mu.Unlock()
	if hook != nil {
		hook()
	}
	r.log.add("receipt")
	return err
}

func (r *remoteStub) Delete(context.Context, *waE2E.HistorySyncNotification) error {
	r.mu.Lock()
	r.deletes++
	err, hook := r.deleteErr, r.onDelete
	r.mu.Unlock()
	if hook != nil {
		hook()
	}
	r.log.add("delete")
	return err
}

func (r *remoteStub) counts() (fetches, parses, stages, receipts, deletes int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.fetches, r.parses, r.stages, r.receipts, r.deletes
}

// historyLife is a process life with the history processor attached.
type historyLife struct {
	*life
	remote   *remoteStub
	rejected chan history.Code
	failures chan error
}

const bigBuffer = 4 << 20

func defaultRemote(n *native) *remoteStub { return newRemote(n.log, history.DefaultLimits()) }

// newHistoryLife builds a life over a shared container; remote is shared too, like the server.
func newHistoryLife(t *testing.T, n *native, bufferLimit int64, remote *remoteStub) *historyLife {
	t.Helper()
	l := newLife(t, n, bufferLimit)
	h := &historyLife{life: l, remote: remote, rejected: make(chan history.Code, 8), failures: make(chan error, 8)}
	device := linkedDevice()
	l.store.AttachDevice(device)
	remote.mu.Lock()
	remote.client = whatsmeow.NewClient(device, nil)
	remote.mu.Unlock()
	l.recv.hooks.HistoryRejected = func(c history.Code) { h.rejected <- c }
	l.recv.hooks.LocalFailure = func(err error) { h.failures <- err }
	l.recv.EnableHistory(remote, l.store, remote.limits)
	return h
}

// linkedDevice has the credentials a restored device has, so saving it is accepted by the store.
func linkedDevice() *store.Device {
	var noise, identity, prekey [32]byte
	noise[0], identity[0], prekey[0] = 1, 2, 3
	var signature [64]byte
	signature[0] = 4
	details, _ := proto.Marshal(&waAdv.ADVDeviceIdentity{RawID: proto.Uint32(1)})
	id := *ownDevice.ID
	return &store.Device{NoiseKey: keys.NewKeyPairFromPrivateKey(noise), IdentityKey: keys.NewKeyPairFromPrivateKey(identity),
		SignedPreKey: &keys.PreKey{KeyPair: *keys.NewKeyPairFromPrivateKey(prekey), KeyID: 7, Signature: &signature},
		AdvSecretKey: bytes.Repeat([]byte{1}, 32), ID: &id, LID: ownDevice.LID,
		Account: &waAdv.ADVSignedDeviceIdentity{Details: details, AccountSignatureKey: bytes.Repeat([]byte{1}, 32), AccountSignature: bytes.Repeat([]byte{1}, 64), DeviceSignature: bytes.Repeat([]byte{1}, 64)}}
}

func newRemote(log *eventLog, limits history.Limits) *remoteStub {
	return &remoteStub{log: log, limits: limits, batches: map[string][]byte{}}
}

func compress(t testing.TB, raw []byte) []byte {
	t.Helper()
	var out bytes.Buffer
	w := zlib.NewWriter(&out)
	if _, err := w.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

// serve uploads a batch and returns the notification that announces it.
func (r *remoteStub) serve(t testing.TB, path string, batch *waHistorySync.HistorySync) *waE2E.HistorySyncNotification {
	t.Helper()
	raw, err := proto.Marshal(batch)
	if err != nil {
		t.Fatal(err)
	}
	return r.serveRaw(t, path, raw)
}

func (r *remoteStub) serveRaw(t testing.TB, path string, raw []byte) *waE2E.HistorySyncNotification {
	t.Helper()
	data := compress(t, raw)
	sum := sha256.Sum256(data)
	r.mu.Lock()
	r.batches[path] = data
	r.mu.Unlock()
	return &waE2E.HistorySyncNotification{
		DirectPath: proto.String(path), FileEncSHA256: sum[:], FileSHA256: sum[:], FileLength: proto.Uint64(uint64(len(data))),
		SyncType: waE2E.HistorySyncType_INITIAL_BOOTSTRAP.Enum(), ChunkOrder: proto.Uint32(1),
	}
}

// capture takes a history notification through the whole receive path up to and including
// the handler: it returns the handler's grant and the capture's ID.
func (l *life) capture(id string, n *waE2E.HistorySyncNotification) (*received, string) {
	l.t.Helper()
	return l.captureAt(id, n, time.Unix(capturedAt, 0))
}

// captureAt is capture for a notification with the given server time.
func (l *life) captureAt(id string, n *waE2E.HistorySyncNotification, at time.Time) (*received, string) {
	l.t.Helper()
	chat := types.JID{User: "123", Server: types.HiddenUserServer}
	info := &types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: types.JID{User: "123", Device: 1, Server: types.HiddenUserServer}, IsFromMe: true},
		ID: id, Category: "peer", Timestamp: at}
	node := &waBinary.Node{Content: []waBinary.Node{{Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": "msg"}, Content: []byte("cipher-" + id)}}}
	plain, err := proto.Marshal(&waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type: waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION.Enum(), HistorySyncNotification: n}})
	if err != nil {
		l.t.Fatal(err)
	}
	r := l.through(info, node, plain)
	return r, l.captureID()
}

// captureID is the ID of the newest captured notification in the container.
func (l *life) captureID() string {
	l.native.mu.Lock()
	defer l.native.mu.Unlock()
	if len(l.native.captures) == 0 {
		return ""
	}
	return l.native.captures[len(l.native.captures)-1].CaptureID
}

// historyEntries counts the inbox entries and the captures waiting in the container.
func (n *native) historyEntries() (messages, captures int) {
	n.mu.Lock()
	defer n.mu.Unlock()
	return len(n.inbox), len(n.captures)
}

func (n *native) hasRecord(recordType string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, r := range n.records {
		if r.RecordType == recordType {
			return true
		}
	}
	return false
}

func (l *historyLife) drain(ctx context.Context) error { return l.recv.history.Drain(ctx) }

func (l *historyLife) mustDrain() {
	l.t.Helper()
	if err := l.drain(context.Background()); err != nil {
		l.t.Fatalf("drain: %v", err)
	}
}

func textMessage(id, chat string, at uint64, body string) *waHistorySync.HistorySyncMsg {
	return &waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{RemoteJID: proto.String(chat), FromMe: proto.Bool(false), ID: proto.String(id)},
		MessageTimestamp: proto.Uint64(at),
		Message:          &waE2E.Message{Conversation: proto.String(body)},
	}}
}

func conversationOf(chat string, messages ...*waHistorySync.HistorySyncMsg) *waHistorySync.Conversation {
	return &waHistorySync.Conversation{ID: proto.String(chat), Messages: messages}
}

func batchOf(conversations ...*waHistorySync.Conversation) *waHistorySync.HistorySync {
	return &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_INITIAL_BOOTSTRAP.Enum(), Conversations: conversations}
}

func lidMapping(pn, lid string) *waHistorySync.PhoneNumberToLIDMapping {
	return &waHistorySync.PhoneNumberToLIDMapping{PnJID: proto.String(pn), LidJID: proto.String(lid)}
}

func numbered(prefix, chat string, n int, body string) []*waHistorySync.HistorySyncMsg {
	var out []*waHistorySync.HistorySyncMsg
	for i := 0; i < n; i++ {
		out = append(out, textMessage(fmt.Sprintf("%s%d", prefix, i), chat, uint64(1700000100+i), body))
	}
	return out
}

func indexOf(steps []string, step string, from int) int {
	for i := from; i < len(steps); i++ {
		if steps[i] == step {
			return i
		}
	}
	return -1
}
