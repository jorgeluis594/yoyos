package receive

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

type deliveryEntry struct {
	ContractVersion    int      `json:"contractVersion"`
	Kind               string   `json:"kind"`
	AccountID          string   `json:"accountId"`
	ChatID             string   `json:"chatId"`
	WhatsAppMessageIDs []string `json:"whatsappMessageIds"`
}

func deliveryLife(t *testing.T) *life {
	t.Helper()
	storedDeliveries = &deliverySet{seen: map[deliveryKey]bool{}}
	l := newLife(t, newNative(), 10<<20)
	device := *ownDevice
	device.Sessions, device.LIDs = l.store, l.store
	l.recv.device = &device
	return l
}

func receipt(kind types.ReceiptType, chat types.JID, ids ...types.MessageID) *events.Receipt {
	return &events.Receipt{MessageSource: types.MessageSource{Chat: chat, Sender: chat}, Type: kind, MessageIDs: ids}
}

func entries(t *testing.T, n *native) []deliveryEntry {
	t.Helper()
	var out []deliveryEntry
	for _, payload := range n.payloads() {
		var entry deliveryEntry
		if err := json.Unmarshal([]byte(payload), &entry); err != nil {
			t.Fatal(err)
		}
		out = append(out, entry)
	}
	return out
}

func TestADeliveryReceiptFromTheBuyerIsStoredBeforeItIsAcknowledged(t *testing.T) {
	l := deliveryLife(t)
	chat := types.NewJID("555", types.HiddenUserServer)
	fails := errors.New("disk")
	l.native.set(func() { l.native.failApply = fails })
	if l.recv.Handle(context.Background(), receipt(types.ReceiptTypeDelivered, chat, "3EB0AA")) {
		t.Fatal("acknowledged a receipt that was not stored")
	}
	if l.native.inboxCount() != 0 {
		t.Fatal("stored despite the failure")
	}

	l = deliveryLife(t)
	if !l.recv.Handle(context.Background(), receipt(types.ReceiptTypeDelivered, chat, "3EB0AA", "OTHER", "3EB0BB")) {
		t.Fatal("not acknowledged")
	}
	got := entries(t, l.native)
	if len(got) != 1 || got[0].Kind != "messageDelivery" || got[0].ContractVersion != 2 || got[0].AccountID != account || got[0].ChatID != "555@lid" || len(got[0].WhatsAppMessageIDs) != 2 {
		t.Fatalf("%+v", got)
	}
	// Read and played receipts repeat the same ids.
	for _, kind := range []types.ReceiptType{types.ReceiptTypeRead, types.ReceiptTypePlayed, types.ReceiptTypeDelivered} {
		if !l.recv.Handle(context.Background(), receipt(kind, chat, "3EB0AA", "3EB0BB")) {
			t.Fatal("repeat not acknowledged")
		}
	}
	if l.native.inboxCount() != 1 {
		t.Fatalf("stored twice: %d", l.native.inboxCount())
	}
}

func TestOwnAndGroupAndRetryReceiptsAreNotStored(t *testing.T) {
	l := deliveryLife(t)
	chat := types.NewJID("555", types.HiddenUserServer)
	own := receipt(types.ReceiptTypeDelivered, chat, "3EB0AA")
	own.IsFromMe = true
	group := receipt(types.ReceiptTypeDelivered, types.NewJID("1", types.GroupServer), "3EB0AA")
	group.IsGroup = true
	for _, event := range []*events.Receipt{own, group, receipt(types.ReceiptTypeRetry, chat, "3EB0AA"), receipt(types.ReceiptTypeReadSelf, chat, "3EB0AA"), receipt(types.ReceiptTypeDelivered, chat, "AABB")} {
		if !l.recv.Handle(context.Background(), event) {
			t.Fatal("not acknowledged")
		}
	}
	if l.native.inboxCount() != 0 {
		t.Fatalf("stored: %v", l.native.payloads())
	}
}

func TestAReceiptAddressedByPhoneNumberIsResolvedByTheStoredMapping(t *testing.T) {
	l := deliveryLife(t)
	phone := types.NewJID("51987654321", types.DefaultUserServer)
	lid := types.NewJID("555", types.HiddenUserServer)
	if !l.recv.Handle(context.Background(), receipt(types.ReceiptTypeDelivered, phone, "3EB0AA")) || l.native.inboxCount() != 0 {
		t.Fatal("an unknown number must be acknowledged and ignored")
	}
	if err := l.store.PutLIDMapping(context.Background(), lid, phone); err != nil {
		t.Fatal(err)
	}
	before := l.native.inboxCount() // the mapping itself is announced to the app
	if !l.recv.Handle(context.Background(), receipt(types.ReceiptTypeDelivered, phone, "3EB0AA")) || l.native.inboxCount() != before+1 {
		t.Fatal("not stored")
	}
	got := entries(t, l.native)
	if got[len(got)-1].ChatID != "555@lid" {
		t.Fatalf("%+v", got)
	}
}
