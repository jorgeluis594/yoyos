package receive

import (
	"context"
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
	"yoyos-whatsapp/internal/protocolstore"
)

var phone = types.JID{User: "51999000111", Server: types.DefaultUserServer}

// IT-REC-01: the Signal changes and the inbox entry are one native commit, and the handler grants
// the ACK without any other native call.
func TestALiveMessageCommitsItsSignalChangesAndItsInboxEntryInOneApplyChangesAndIsAcknowledgedRightAfter(t *testing.T) {
	n := newNative()
	l := newLife(t, n, 1<<20)
	reads := n.callCount("ReadState") + n.callCount("ReadHistoryCaptures")
	r := l.receive("m1", "hola")
	if r.err != nil || !r.ack(t) {
		t.Fatalf("err=%v", r.err)
	}
	if n.callCount("ApplyChanges") != 1 || len(n.requests) != 1 {
		t.Fatalf("one commit expected, got %d", n.callCount("ApplyChanges"))
	}
	request := n.requests[0]
	if len(request.InboxInserts) != 1 || len(request.CaptureInserts) != 0 || len(request.CaptureDeletes) != 0 || request.ContractVersion != 2 {
		t.Fatalf("one message payload expected: %+v", request)
	}
	payload := request.InboxInserts[0].Payload
	if !strings.HasPrefix(payload, `{"contractVersion":2,"kind":"message","message":{"id":"wa-message:v1:`) || !strings.Contains(payload, `"text":"hola"`) {
		t.Fatalf("payload %s", payload)
	}
	if got := n.callCount("ReadState") + n.callCount("ReadHistoryCaptures"); got != reads {
		t.Fatalf("the ACK path called native %d more times", got-reads)
	}
	if steps := n.log.snapshot(); len(steps) != 2 || steps[0] != "commit" || steps[1] != "ack" {
		t.Fatalf("the ACK follows the commit: %v", steps)
	}
}

func TestAFailedApplyChangesWithholdsTheAcknowledgementAndStoresNothing(t *testing.T) {
	n := newNative()
	l := newLife(t, n, 1<<20)
	n.set(func() { n.failApply = errBoom })
	r := l.receive("m1", "hola")
	var typed *protocolstore.Error
	if !errors.As(r.err, &typed) || typed.Code != protocolstore.UncertainCommit {
		t.Fatalf("the failure is typed and the handler never runs: %v", r.err)
	}
	select {
	case <-r.acked:
		t.Fatal("a message that was not committed must not be acknowledged")
	case <-time.After(50 * time.Millisecond):
	}
	if n.inboxCount() != 0 || len(n.records) != 0 {
		t.Fatal("nothing is stored")
	}
}

func TestContentWithoutAChatLIDBecomesAnUnresolvedMessageEntryAndIsAcknowledged(t *testing.T) {
	n := newNative()
	l := newLife(t, n, 1<<20)
	r := l.receiveFrom("m1", "hola", phone)
	if r.err != nil || !r.ack(t) {
		t.Fatalf("an unresolved message is acknowledged: %v", r.err)
	}
	payloads := n.payloads()
	if len(payloads) != 1 || !strings.Contains(payloads[0], `"kind":"unresolvedMessage"`) || !strings.Contains(payloads[0], `"phoneId":"51999000111@s.whatsapp.net"`) ||
		!strings.Contains(payloads[0], `"draft":"wa-draft:v1:`) || strings.Contains(payloads[0], "hola") {
		t.Fatalf("the draft stays opaque and nothing reads as text: %v", payloads)
	}
}

func TestAStoredPNToLIDMappingAddsAnIdentityMappingsEntryInTheSameTransaction(t *testing.T) {
	n := newNative()
	l := newLife(t, n, 1<<20)
	lid := types.JID{User: "777", Server: types.HiddenUserServer}
	if err := l.store.PutLIDMapping(context.Background(), lid, phone); err != nil {
		t.Fatal(err)
	}
	payloads := n.payloads()
	if len(payloads) != 1 || payloads[0] != `{"contractVersion":2,"kind":"identityMappings","accountId":"123@lid","mappings":[{"phoneId":"51999000111@s.whatsapp.net","lid":"777@lid"}]}` {
		t.Fatalf("%v", payloads)
	}
	// and with a message in the same decryption transaction both entries commit together
	info := &types.MessageInfo{MessageSource: types.MessageSource{Chat: phone, Sender: phone}, ID: "m2", Timestamp: time.Unix(1700000000, 0)}
	node := &waBinary.Node{Content: []waBinary.Node{{Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": "msg"}, Content: []byte("c")}}}
	plain, _ := proto.Marshal(&waE2E.Message{Conversation: proto.String("hola")})
	ctx, err := l.recv.PreDecrypt(context.Background(), info, node)
	if err != nil {
		t.Fatal(err)
	}
	other := types.JID{User: "888", Server: types.HiddenUserServer}
	otherPhone := types.JID{User: "51999000222", Server: types.DefaultUserServer}
	calls := len(n.requests)
	err = l.store.DoDecryptionTxn(store.WithBufferedEventChild(ctx, 0), func(tx context.Context) error {
		if err := l.store.PutLIDMapping(tx, other, otherPhone); err != nil {
			return err
		}
		return l.store.PutBufferedEvent(tx, [32]byte{9}, plain, time.Unix(1, 0))
	})
	if err != nil || len(n.requests) != calls+1 || len(n.requests[calls].InboxInserts) != 2 {
		t.Fatalf("mapping and message commit together: %v %d", err, len(n.requests)-calls)
	}
}

func TestAnAdmissionThatDoesNotFitBesideTheInboxBytesPausesReceptionAndResumesAfterInboxBytesChanged(t *testing.T) {
	probe := newNative()
	if r := newLife(t, probe, 1<<20).receive("m1", "hola"); r.err != nil {
		t.Fatal(r.err)
	}
	size := protocolstore.EntrySize(probe.payloads()[0])

	n := newNative()
	l := newLife(t, n, size+size/2)
	if r := l.receive("m1", "hola"); r.err != nil || !r.ack(t) {
		t.Fatal(r.err)
	}
	r := l.receive("m2", "hola")
	var typed *protocolstore.Error
	if !errors.As(r.err, &typed) || typed.Code != protocolstore.BufferFull || typed.Oversize || typed.Needed != size {
		t.Fatalf("want a waiting refusal: %v", r.err)
	}
	if got := <-l.capacity; got != size {
		t.Fatalf("the pause carries the needed size: %d", got)
	}
	select {
	case <-l.resumed:
		t.Fatal("reception must stay paused while the inbox is full")
	case <-time.After(50 * time.Millisecond):
	}
	if n.inboxCount() != 1 {
		t.Fatal("the refused message is not stored")
	}
	l.store.InboxBytesChanged(n.deleteInbox(1))
	select {
	case <-l.resumed:
	case <-time.After(2 * time.Second):
		t.Fatal("deleting inbox entries did not resume reception")
	}
	// the connection rebuilds the store from native state, and the redelivered message now fits
	next := newLife(t, n, size+size/2)
	if r := next.receive("m2", "hola"); r.err != nil || !r.ack(t) {
		t.Fatal(r.err)
	}
}

func TestAnEntryLargerThanTheWholeInboxLimitStopsReception(t *testing.T) {
	n := newNative()
	l := newLife(t, n, 200)
	r := l.receive("m1", strings.Repeat("x", 500))
	var typed *protocolstore.Error
	if !errors.As(r.err, &typed) || !typed.Oversize {
		t.Fatalf("want an oversize refusal: %v", r.err)
	}
	deadline := time.Now().Add(time.Second)
	for l.oversize.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if l.oversize.Load() != 1 || len(l.capacity) != 0 || n.inboxCount() != 0 {
		t.Fatal("an oversize entry stops reception without a pause or a partial commit")
	}
}

func TestAHistoryNotificationIsCapturedInHistoryCaptureAndNeverInTheInbox(t *testing.T) {
	n := newNative()
	remote := defaultRemote(n)
	h := newHistoryLife(t, n, bigBuffer, remote)
	grant, id := h.capture("notif-1", remote.serve(t, "/v/b", batchOf(conversationOf("501@lid", numbered("a", "501@lid", 2, "hi")...))))
	if !grant.ack(t) || id == "" {
		t.Fatal("the capture is durable and acknowledged")
	}
	if messages, captures := n.historyEntries(); messages != 0 || captures != 1 {
		t.Fatalf("inbox %d captures %d", messages, captures)
	}
}

func TestARedeliveredCiphertextWhoseEntryWasAlreadyCommittedIsAcknowledgedWithoutASecondEntry(t *testing.T) {
	n := newNative()
	l := newLife(t, n, 1<<20)
	if r := l.receive("m1", "hola"); r.err != nil || !r.ack(t) {
		t.Fatal(r.err)
	}
	hash := [32]byte{}
	copy(hash[:], "m1")
	// whatsmeow asks before decrypting again: a found marker without plaintext that is not pending
	// is «already processed», and the message is acknowledged without entering the inbox again
	buffered, err := l.store.GetBufferedEvent(context.Background(), hash)
	if err != nil || buffered == nil || buffered.Plaintext != nil || buffered.Pending {
		t.Fatalf("%v %v", buffered, err)
	}
	if n.inboxCount() != 1 {
		t.Fatal("one entry")
	}
	// after a restart the marker is still there
	next := newLife(t, n, 1<<20)
	if buffered, err := next.store.GetBufferedEvent(context.Background(), hash); err != nil || buffered == nil || buffered.Pending {
		t.Fatalf("%v %v", buffered, err)
	}
}

// A decrypted message of an unknown format or unsupported content leaves only the retry marker.
func TestUnsupportedContentLeavesOnlyTheRetryMarker(t *testing.T) {
	n := newNative()
	l := newLife(t, n, 1<<20)
	plain, _ := proto.Marshal(&waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Text: proto.String("👍")}})
	info := &types.MessageInfo{MessageSource: types.MessageSource{Chat: types.JID{User: "555", Server: types.HiddenUserServer}, Sender: types.JID{User: "555", Server: types.HiddenUserServer}}, ID: "r1", Timestamp: time.Unix(1700000000, 0)}
	node := &waBinary.Node{Content: []waBinary.Node{{Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": "msg"}, Content: []byte("c")}}}
	if r := l.through(info, node, plain); r.err != nil || !r.ack(t) {
		t.Fatal(r.err)
	}
	if n.inboxCount() != 0 || len(n.requests) != 1 {
		t.Fatal("a marker only")
	}
}

// The cost of a commit does not depend on how many entries wait in the inbox: it is one native call
// with the same request, whether 100 or 10,000 entries are stored.
func TestACommitCostsTheSameWithOneHundredAndTenThousandEntriesWaiting(t *testing.T) {
	var sizes []int
	for _, waiting := range []int{100, 10000} {
		n := newNative()
		n.seed(waiting, `{"contractVersion":2,"kind":"message","message":{"id":"seed"}}`)
		l := newLife(t, n, 64<<20)
		before := n.callCount("ReadState") + n.callCount("ReadHistoryCaptures")
		if r := l.receive(fmt.Sprintf("m-%d", waiting), "hola"); r.err != nil || !r.ack(t) {
			t.Fatal(r.err)
		}
		if n.callCount("ApplyChanges") != 1 || n.callCount("ReadState")+n.callCount("ReadHistoryCaptures") != before {
			t.Fatalf("with %d entries: %v", waiting, n.calls)
		}
		raw, _ := jsonMarshal(n.requests[0])
		sizes = append(sizes, len(raw))
	}
	if d := sizes[0] - sizes[1]; d < -8 || d > 8 { // ids differ by a few digits
		t.Fatalf("the request grew with the inbox: %v", sizes)
	}
}

// BenchmarkReceiveCommit: same ns/op and allocations with 100 and 10,000 entries in the fake native inbox.
func BenchmarkReceiveCommit(b *testing.B) {
	for _, waiting := range []int{100, 10000} {
		b.Run(fmt.Sprintf("entries=%d", waiting), func(b *testing.B) {
			n := newNative()
			n.seed(waiting, `{"contractVersion":2,"kind":"message","message":{"id":"seed"}}`)
			l := &life{native: n}
			s, err := protocolstore.Open(n, "gen", account, 1<<40, 1<<40)
			if err != nil {
				b.Fatal(err)
			}
			l.store = s
			l.recv = New(ownDevice, Hooks{})
			l.recv.SetProcessor(l)
			plain, _ := proto.Marshal(&waE2E.Message{Conversation: proto.String("hola")})
			chat := types.JID{User: "555", Server: types.HiddenUserServer}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				// the inbox size the benchmark keeps constant: native deletes what it just stored
				info := &types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat}, ID: fmt.Sprint("m", i), Timestamp: time.Unix(1700000000, 0)}
				node := &waBinary.Node{Content: []waBinary.Node{{Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": "msg"}, Content: []byte("c")}}}
				ctx, err := l.recv.PreDecrypt(context.Background(), info, node)
				if err != nil {
					b.Fatal(err)
				}
				hash := [32]byte{}
				copy(hash[:], info.ID)
				if _, err := s.GetBufferedEvent(ctx, hash); err != nil {
					b.Fatal(err)
				}
				err = s.DoDecryptionTxn(store.WithBufferedEventChild(ctx, 0), func(tx context.Context) error {
					return s.PutBufferedEvent(tx, hash, plain, time.Unix(1700000001, 0))
				})
				if err != nil {
					b.Fatal(err)
				}
				s.InboxBytesChanged(n.deleteInbox(1))
			}
		})
	}
}
