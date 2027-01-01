package connection

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"go.mau.fi/libsignal/ecc"
	"go.mau.fi/libsignal/keys/identity"
	"go.mau.fi/libsignal/keys/prekey"
	"go.mau.fi/libsignal/session"
	"go.mau.fi/libsignal/util/optional"
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"go.mau.fi/whatsmeow/util/keys"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/protocolstate"
	"yoyos-whatsapp/internal/protocolstore"
)

const (
	sendAccount = "999@lid"
	buyerChat   = "555@lid"
)

var buyer = types.NewJID("555", types.HiddenUserServer)

// memoryNative is the durable container of a linked session, in memory.
type memoryNative struct {
	mu       sync.Mutex
	revision uint64
	records  map[string]protocolstate.Record
	session  uint64
}

func nativeAnswer(data any) string {
	raw, _ := json.Marshal(map[string]any{"contractVersion": 2, "success": true, "data": data})
	return string(raw)
}

func (n *memoryNative) ReadState(string) (string, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	records := []protocolstate.Record{}
	for _, record := range n.records {
		records = append(records, record)
	}
	return nativeAnswer(map[string]any{"revision": fmt.Sprint(n.revision), "sessionRevision": fmt.Sprint(n.session), "inboxBytes": 0,
		"session": map[string]any{"accountId": sendAccount, "protocolSchemaVersion": 1, "records": records}}), nil
}
func (n *memoryNative) ApplyChanges(request string) (string, error) {
	var in protocolstore.ApplyRequest
	if err := json.Unmarshal([]byte(request), &in); err != nil {
		return "", err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, change := range in.ProtocolChanges {
		key := change.RecordType + "\x00" + change.RecordKey
		if change.Operation == "put" {
			n.records[key] = protocolstate.Record{RecordType: change.RecordType, RecordKey: change.RecordKey, ValueBase64: change.ValueBase64}
		} else {
			delete(n.records, key)
		}
	}
	n.revision++
	if len(in.ProtocolChanges) > 0 {
		n.session = n.revision
	}
	return nativeAnswer(map[string]any{"revision": fmt.Sprint(n.revision), "sessionRevision": fmt.Sprint(n.session), "inboxBytes": 0}), nil
}
func (n *memoryNative) ReadHistoryCaptures(string) (string, error) {
	return nativeAnswer(map[string]any{"captures": []any{}}), nil
}
func (n *memoryNative) BeginFreshSession(request string) (string, error) {
	var in struct {
		Device protocolstate.Record `json:"device"`
	}
	if err := json.Unmarshal([]byte(request), &in); err != nil {
		return "", err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	n.records = map[string]protocolstate.Record{in.Device.RecordType + "\x00" + in.Device.RecordKey: in.Device}
	n.revision, n.session = 1, 1
	raw, _ := json.Marshal(map[string]any{"contractVersion": 1, "success": true, "data": map[string]any{"revision": "1", "sessionRevision": "1"}})
	return string(raw), nil
}

// linkedDevice is a paired device over the real protocol store.
func linkedDevice(t *testing.T) (*store.Device, *protocolstore.Store) {
	t.Helper()
	device, err := protocolstore.NewFirstLinkDevice(&memoryNative{}, "gen", 10<<20, 10<<20)
	if err != nil {
		t.Fatal(err)
	}
	id := types.JID{User: "999", Device: 1, Server: types.DefaultUserServer}
	device.ID, device.LID = &id, types.JID{User: "999", Device: 1, Server: types.HiddenUserServer}
	details, _ := proto.Marshal(&waAdv.ADVDeviceIdentity{RawID: proto.Uint32(1)})
	device.Account = &waAdv.ADVSignedDeviceIdentity{Details: details, AccountSignatureKey: bytes.Repeat([]byte{1}, 32), AccountSignature: bytes.Repeat([]byte{1}, 64), DeviceSignature: bytes.Repeat([]byte{1}, 64)}
	if err := device.Save(context.Background()); err != nil {
		t.Fatal(err)
	}
	return device, device.Sessions.(*protocolstore.Store)
}

// buyerKeys is the buyer's phone as the server describes it.
type buyerKeys struct {
	identity *keys.KeyPair
	signed   *keys.PreKey
	one      *keys.PreKey
}

func newBuyerKeys() buyerKeys {
	pair := keys.NewKeyPair()
	return buyerKeys{identity: pair, signed: pair.CreateSignedPreKey(1), one: keys.NewPreKey(2)}
}

func (b buyerKeys) node(jid types.JID) waBinary.Node {
	number := func(value uint32) []byte { return binary.BigEndian.AppendUint32(nil, value)[1:] }
	return waBinary.Node{Tag: "user", Attrs: waBinary.Attrs{"jid": jid}, Content: []waBinary.Node{
		{Tag: "registration", Content: binary.BigEndian.AppendUint32(nil, 7)},
		{Tag: "identity", Content: b.identity.Pub[:]},
		{Tag: "skey", Content: []waBinary.Node{{Tag: "id", Content: number(b.signed.KeyID)}, {Tag: "value", Content: b.signed.Pub[:]}, {Tag: "signature", Content: b.signed.Signature[:]}}},
		{Tag: "key", Content: []waBinary.Node{{Tag: "id", Content: number(b.one.KeyID)}, {Tag: "value", Content: b.one.Pub[:]}}},
	}}
}

// sendHarness is the controller and the pinned client, logged in against the local server.
type sendHarness struct {
	t          *testing.T
	wa         *fakeWA
	controller *Controller
	device     *store.Device
	protocol   *protocolstore.Store
	messages   chan *waBinary.Node
	keys       buyerKeys

	mu         sync.Mutex
	transport  *whatsmeowTransport
	ackError   string
	ackTime    string
	silentAck  bool
	silentKeys bool
	keyError   string // "query": the key query fails; "buyer": only the buyer's entry does
	dropOnSend bool
	onKeys     func()
	devicesLag time.Duration
}

func (h *sendHarness) answer(conn *fakeConn, node *waBinary.Node) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	id, _ := node.Attrs["id"].(string)
	reply := func(children ...waBinary.Node) {
		_ = conn.sendNode(context.Background(), waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{"id": id, "type": "result"}, Content: children})
	}
	switch {
	case node.Tag == "message":
		select {
		case h.messages <- node:
		default:
		}
		if h.dropOnSend {
			conn.drop()
			return true
		}
		if h.silentAck {
			return true
		}
		attrs := waBinary.Attrs{"id": id, "class": "message", "from": node.Attrs["to"]}
		if h.ackTime != "" {
			attrs["t"] = h.ackTime
		}
		if h.ackError != "" {
			attrs["error"] = h.ackError
		}
		_ = conn.sendNode(context.Background(), waBinary.Node{Tag: "ack", Attrs: attrs})
		return true
	case node.Tag == "iq" && node.GetChildByTag("usync").Tag == "usync":
		var users []waBinary.Node
		query := node.GetChildByTag("usync")
		list := query.GetChildByTag("list")
		for _, user := range list.GetChildren() {
			users = append(users, waBinary.Node{Tag: "user", Attrs: waBinary.Attrs{"jid": user.Attrs["jid"]}, Content: []waBinary.Node{{Tag: "devices", Content: []waBinary.Node{{Tag: "device-list", Content: []waBinary.Node{{Tag: "device", Attrs: waBinary.Attrs{"id": "0"}}}}}}}})
		}
		lag := h.devicesLag
		answer := func() {
			reply(waBinary.Node{Tag: "usync", Content: []waBinary.Node{{Tag: "list", Content: users}}})
		}
		if lag > 0 {
			time.AfterFunc(lag, answer)
		} else {
			answer()
		}
		return true
	case node.Tag == "iq" && node.Attrs["xmlns"] == "encrypt" && node.GetChildByTag("key").Tag == "key":
		if h.onKeys != nil {
			h.onKeys()
		}
		if h.silentKeys {
			return true
		}
		failure := waBinary.Node{Tag: "error", Attrs: waBinary.Attrs{"code": "500", "text": "internal-server-error"}}
		if h.keyError == "query" {
			_ = conn.sendNode(context.Background(), waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{"id": id, "type": "error"}, Content: []waBinary.Node{failure}})
			return true
		}
		var users []waBinary.Node
		query := node.GetChildByTag("key")
		for _, user := range query.GetChildren() {
			jid := user.Attrs["jid"].(types.JID)
			if h.keyError == "buyer" && strings.HasPrefix(buyerChat, jid.User+"@") {
				users = append(users, waBinary.Node{Tag: "user", Attrs: waBinary.Attrs{"jid": jid}, Content: []waBinary.Node{failure}})
				continue
			}
			users = append(users, h.keys.node(jid))
		}
		reply(waBinary.Node{Tag: "list", Content: users})
		return true
	}
	return false
}

func (h *sendHarness) set(change func()) { h.mu.Lock(); defer h.mu.Unlock(); change() }

func newSendHarness(t *testing.T) *sendHarness {
	t.Helper()
	sentMessages.clear()
	h := &sendHarness{t: t, wa: newFakeWA(t), messages: make(chan *waBinary.Node, 16), keys: newBuyerKeys(), ackTime: "1700000000"}
	h.device, h.protocol = linkedDevice(t)
	h.wa.respond = h.answer
	h.controller = New(func() (Transport, error) {
		transport := NewWhatsmeowTransport(h.device, nil).(*whatsmeowTransport)
		h.wa.point(transport.client)
		h.set(func() { h.transport = transport })
		return transport, nil
	}, func(Event) {}, nil)
	t.Cleanup(func() { h.controller.Close() })
	h.controller.Prepare(true)
	h.connect()
	return h
}

func (h *sendHarness) connect() {
	h.t.Helper()
	if code := h.controller.Connect(); code != "" {
		h.t.Fatal(code)
	}
	h.wa.next().success(h.t)
	for deadline := time.Now().Add(5 * time.Second); h.controller.State() != Connected; time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			h.t.Fatalf("never connected: %s", h.controller.State())
		}
	}
}

func (h *sendHarness) client() *whatsmeow.Client {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.transport.client
}

func textMessage(id, text string) TextMessage {
	return TextMessage{AccountID: sendAccount, ChatID: buyerChat, MessageID: id, Text: text}
}

func (h *sendHarness) send(id string, timeout time.Duration) SendOutcome {
	return h.controller.SendText(textMessage(id, "hola "+id), timeout)
}

func (h *sendHarness) expectFrame(id string) *waBinary.Node {
	h.t.Helper()
	select {
	case node := <-h.messages:
		if node.Attrs["id"] != id {
			h.t.Fatalf("frame for %v, wanted %s", node.Attrs["id"], id)
		}
		return node
	case <-time.After(5 * time.Second):
		h.t.Fatal("no message frame")
		return nil
	}
}

func (h *sendHarness) expectNoFrame() {
	h.t.Helper()
	select {
	case node := <-h.messages:
		h.t.Fatalf("a message frame was written: %v", node.Attrs["id"])
	case <-time.After(300 * time.Millisecond):
	}
}

const (
	firstID  = "3EB0AAAAAAAAAAAAAAAA01"
	secondID = "3EB0AAAAAAAAAAAAAAAA02"
)

func TestATextToAnIndividualChatIsAcceptedWithTheServersTime(t *testing.T) {
	h := newSendHarness(t)
	got := h.send(firstID, 10*time.Second)
	if got != (SendOutcome{Kind: Accepted, Timestamp: 1_700_000_000_000}) {
		t.Fatalf("%+v", got)
	}
	node := h.expectFrame(firstID)
	if to := node.Attrs["to"].(types.JID); to != buyer {
		t.Fatalf("sent to %s", to)
	}
	h.set(func() { h.ackTime = "" })
	if got := h.send(secondID, 10*time.Second); got != (SendOutcome{Kind: Accepted}) {
		t.Fatalf("an answer without a time: %+v", got)
	}
}

func TestAnErrorAnswerIsRefusedWithItsCode(t *testing.T) {
	h := newSendHarness(t)
	h.set(func() { h.ackError = "463" })
	if got := h.send(firstID, 10*time.Second); got != (SendOutcome{Kind: Refused, Code: 463}) {
		t.Fatalf("%+v", got)
	}
}

func TestASendWithoutAConnectedGenerationDidNotLeave(t *testing.T) {
	h := newSendHarness(t)
	h.controller.Disconnect()
	if got := h.send(firstID, time.Second); got.Kind != NotSent {
		t.Fatalf("%+v", got)
	}
	h.expectNoFrame()
}

func TestASendFromAnAccountOtherThanTheConnectedOneDidNotLeave(t *testing.T) {
	h := newSendHarness(t)
	message := textMessage(firstID, "hola")
	message.AccountID = "111@lid"
	if got := h.controller.SendText(message, time.Second); got.Kind != NotSent {
		t.Fatalf("%+v", got)
	}
	h.expectNoFrame()
	if _, remembered := sentMessages.find("111@lid", buyerChat, firstID); remembered {
		t.Fatal("remembered a message that was never attempted")
	}
}

func TestAFailureBeforeTheFrameIsWrittenDidNotLeave(t *testing.T) {
	h := newSendHarness(t)
	h.set(func() { h.devicesLag = time.Hour })
	if got := h.send(firstID, time.Second); got.Kind != NotSent {
		t.Fatalf("%+v", got)
	}
	h.expectNoFrame()
}

func TestAFrameIsNotWrittenAfterTheTimeLimit(t *testing.T) {
	h := newSendHarness(t)
	h.set(func() { h.devicesLag = 1500 * time.Millisecond })
	if got := h.send(firstID, time.Second); got.Kind != NotSent {
		t.Fatalf("%+v", got)
	}
	time.Sleep(time.Second) // the late device list arrives after the send gave up
	h.expectNoFrame()
}

func TestAFailedKeyFetchDoesNotMarkTheMessageAsLeft(t *testing.T) {
	// An unanswered query ends by the time limit; an answered failure has to be noticed well before it.
	for name, test := range map[string]struct {
		limit  time.Duration
		broken func(*sendHarness)
	}{
		"unanswered query":           {time.Second, func(h *sendHarness) { h.silentKeys = true }},
		"the query answers an error": {10 * time.Second, func(h *sendHarness) { h.keyError = "query" }},
		"only the buyer has no keys": {10 * time.Second, func(h *sendHarness) { h.keyError = "buyer" }},
	} {
		t.Run(name, func(t *testing.T) {
			h := newSendHarness(t)
			h.set(func() { test.broken(h) })
			if got := h.send(firstID, test.limit); got.Kind != NotSent {
				t.Fatalf("%+v", got)
			}
			h.expectNoFrame()

			h.set(func() { h.silentKeys, h.keyError = false, "" })
			if got := h.send(firstID, 10*time.Second); got.Kind != Accepted {
				t.Fatalf("resend: %+v", got)
			}
			h.expectFrame(firstID)
		})
	}
}

func TestADisconnectionATimeoutAndARetiredGenerationAfterTheFrameAreUnconfirmed(t *testing.T) {
	t.Run("timeout", func(t *testing.T) {
		h := newSendHarness(t)
		h.set(func() { h.silentAck = true })
		if got := h.send(firstID, 2*time.Second); got.Kind != Unconfirmed {
			t.Fatalf("%+v", got)
		}
		h.expectFrame(firstID)
	})
	t.Run("disconnection", func(t *testing.T) {
		h := newSendHarness(t)
		h.set(func() { h.dropOnSend = true })
		if got := h.send(firstID, 3*time.Second); got.Kind != Unconfirmed {
			t.Fatalf("%+v", got)
		}
	})
	t.Run("retired generation", func(t *testing.T) {
		h := newSendHarness(t)
		h.set(func() { h.silentAck = true })
		outcome := make(chan SendOutcome, 1)
		go func() { outcome <- h.send(firstID, 30*time.Second) }()
		h.expectFrame(firstID)
		h.controller.Disconnect()
		select {
		case got := <-outcome:
			if got.Kind != Unconfirmed {
				t.Fatalf("%+v", got)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("retiring the connection did not cancel the send")
		}
	})
}

func TestAResendUsesTheGivenIdentity(t *testing.T) {
	h := newSendHarness(t)
	for range 2 {
		if got := h.send(firstID, 10*time.Second); got.Kind != Accepted {
			t.Fatalf("%+v", got)
		}
		h.expectFrame(firstID)
	}
}

func identityOf(t *testing.T, protocol *protocolstore.Store, address string, pair *keys.KeyPair) bool {
	t.Helper()
	trusted, err := protocol.IsTrustedIdentity(context.Background(), address, *pair.Pub)
	if err != nil {
		t.Fatal(err)
	}
	return trusted
}

// establish gives the store a session with the buyer's device, as an earlier exchange would.
func establish(t *testing.T, device *store.Device, jid types.JID, other buyerKeys) {
	t.Helper()
	bundle := prekey.NewBundle(7, uint32(jid.Device), optional.NewOptionalUint32(other.one.KeyID), other.signed.KeyID,
		ecc.NewDjbECPublicKey(*other.one.Pub), ecc.NewDjbECPublicKey(*other.signed.Pub), *other.signed.Signature,
		identity.NewKey(ecc.NewDjbECPublicKey(*other.identity.Pub)))
	builder := session.NewBuilderFromSignal(device, jid.SignalAddress(), store.SignalProtobufSerializer)
	if err := builder.ProcessBundle(context.Background(), bundle); err != nil {
		t.Fatal(err)
	}
}

func TestASessionThatAppearsAfterTheKeyFetchIsKept(t *testing.T) {
	h := newSendHarness(t)
	appeared := newBuyerKeys()
	var once sync.Once
	h.set(func() {
		h.onKeys = func() { once.Do(func() { establish(t, h.device, buyer, appeared) }) }
	})
	if got := h.send(firstID, 10*time.Second); got.Kind != Accepted {
		t.Fatalf("%+v", got)
	}
	address := buyer.SignalAddress().String()
	if !identityOf(t, h.protocol, address, appeared.identity) || identityOf(t, h.protocol, address, h.keys.identity) {
		t.Fatal("the fetched key replaced the session that appeared")
	}
}

// Own-device messages, session moves and retry answers are written under the same lock as a send
// and a decryption.
func TestOwnDeviceMessagesSessionMovesAndRetryAnswersWaitForTheSessionLock(t *testing.T) {
	h := newSendHarness(t)
	if got := h.send(firstID, 10*time.Second); got.Kind != Accepted {
		t.Fatalf("%+v", got)
	}
	own := types.JID{User: "999", Server: types.HiddenUserServer}
	internals := h.client().DangerousInternals()
	retry := &waBinary.Node{Tag: "receipt", Content: []waBinary.Node{{Tag: "retry", Attrs: waBinary.Attrs{"id": firstID, "count": "1", "t": "1700000000"}}}}
	retry.Attrs = waBinary.Attrs{"from": buyer}
	writers := map[string]func() error{
		"own-device message": func() error {
			_, err := internals.PreparePeerMessageNode(context.Background(), own, firstID, &waE2E.Message{Conversation: proto.String("x")}, &whatsmeow.MessageDebugTimings{})
			return err
		},
		"session move": func() error {
			return internals.MigrateSessionStore(context.Background(), types.NewJID("51999", types.DefaultUserServer), types.NewJID("777", types.HiddenUserServer))
		},
		"retry answer": func() error {
			return internals.HandleRetryReceipt(context.Background(), &events.Receipt{MessageSource: types.MessageSource{Chat: buyer, Sender: buyer}, MessageIDs: []types.MessageID{firstID}}, retry)
		},
		"send": func() error {
			if got := h.send(secondID, 10*time.Second); got.Kind != Accepted {
				return errors.New(string(got.Kind))
			}
			return nil
		},
	}
	for name, write := range writers {
		unlock := h.protocol.LockSessions()
		done := make(chan error, 1)
		go func() { done <- write() }()
		select {
		case err := <-done:
			t.Errorf("%s did not wait for the session lock: %v", name, err)
		case <-time.After(300 * time.Millisecond):
		}
		unlock()
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("%s: %v", name, err)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("%s never finished", name)
		}
	}
}

func TestARetryRequestAfterAReconnectionFindsTheSentMessage(t *testing.T) {
	h := newSendHarness(t)
	if got := h.send(firstID, 10*time.Second); got.Kind != Accepted {
		t.Fatalf("%+v", got)
	}
	h.controller.Disconnect()
	h.connect()
	found := h.client().GetMessageForRetry(buyer, buyer, firstID)
	if found.GetConversation() != "hola "+firstID {
		t.Fatalf("after a reconnection: %v", found)
	}
	if h.client().GetMessageForRetry(buyer, types.NewJID("556", types.HiddenUserServer), firstID) != nil {
		t.Fatal("found for another chat")
	}
	ForgetSentMessages() // what logout does
	if h.client().GetMessageForRetry(buyer, buyer, firstID) != nil {
		t.Fatal("kept after logout")
	}
}

func TestOnlyTheLastMessagesAreRememberedForRetries(t *testing.T) {
	sentMessages.clear()
	t.Cleanup(sentMessages.clear)
	for index := range RememberedSends + 1 {
		sentMessages.remember(textMessage(fmt.Sprintf("id-%d", index), "x"))
	}
	if _, found := sentMessages.find(sendAccount, buyerChat, "id-0"); found {
		t.Fatal("the oldest was kept")
	}
	if _, found := sentMessages.find(sendAccount, buyerChat, fmt.Sprintf("id-%d", RememberedSends)); !found {
		t.Fatal("the newest was lost")
	}
}

func TestNoSendOutcomeCarriesTheTextOrAnID(t *testing.T) {
	h := newSendHarness(t)
	h.set(func() { h.ackError = "400" })
	got := fmt.Sprintf("%+v", h.controller.SendText(textMessage(firstID, "canary-private-text"), 10*time.Second))
	for _, private := range []string{"canary", firstID, "555", "999", base64.StdEncoding.EncodeToString([]byte("canary"))} {
		if strings.Contains(got, private) {
			t.Fatalf("outcome leaked %q: %s", private, got)
		}
	}
}

type accountTransport struct{ *testTransport }

func (accountTransport) Account() string { return sendAccount }
func (accountTransport) SendText(context.Context, TextMessage) SendOutcome {
	return SendOutcome{Kind: NotSent}
}

func TestTheConnectedEventCarriesTheAccount(t *testing.T) {
	transport := accountTransport{newTransport()}
	published := make(chan Event, 16)
	c := New(func() (Transport, error) { return transport, nil }, func(e Event) { published <- e }, nil)
	defer c.Close()
	c.Prepare(true)
	if code := c.Connect(); code != "" {
		t.Fatal(code)
	}
	channel := started(t, transport.testTransport)
	if event := receive(t, published); event != (Event{State: Connecting}) || c.ConnectedAccount() != "" {
		t.Fatalf("an account before connecting: %+v", event)
	}
	channel <- TransportEvent{Kind: "connected"}
	if event := receive(t, published); event != (Event{State: Connected, AccountID: sendAccount}) {
		t.Fatalf("%+v", event)
	}
	if c.ConnectedAccount() != sendAccount {
		t.Fatal(c.ConnectedAccount())
	}
	c.Disconnect()
	if event := receive(t, published); event != (Event{State: Disconnected}) || c.ConnectedAccount() != "" {
		t.Fatalf("an account after disconnecting: %+v", event)
	}
}

type phoneTransport struct{ accountTransport }

func (phoneTransport) PhoneNumber() string { return "+51987654321" }

// connected event carries the own number of the linked device
func TestConnectedEventCarriesTheOwnNumberOfTheLinkedDevice(t *testing.T) {
	transport := phoneTransport{accountTransport{newTransport()}}
	published := make(chan Event, 16)
	c := New(func() (Transport, error) { return transport, nil }, func(e Event) { published <- e }, nil)
	defer c.Close()
	c.Prepare(true)
	if code := c.Connect(); code != "" {
		t.Fatal(code)
	}
	channel := started(t, transport.testTransport)
	if event := receive(t, published); event != (Event{State: Connecting}) || c.ConnectedPhoneNumber() != "" {
		t.Fatalf("a number before connecting: %+v", event)
	}
	channel <- TransportEvent{Kind: "connected"}
	if event := receive(t, published); event != (Event{State: Connected, AccountID: sendAccount, PhoneNumber: "+51987654321"}) {
		t.Fatalf("%+v", event)
	}
	if c.ConnectedPhoneNumber() != "+51987654321" {
		t.Fatal(c.ConnectedPhoneNumber())
	}
}
