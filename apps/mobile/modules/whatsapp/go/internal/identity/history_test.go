package identity

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func notificationMessage(t *testing.T) []byte {
	t.Helper()
	raw, err := proto.Marshal(&waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Type:                    waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION.Enum(),
		HistorySyncNotification: &waE2E.HistorySyncNotification{DirectPath: proto.String("/v/batch")},
	}})
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// Only a notification from the account's own phone is a capture; anyone else's is ordinary excluded protocol content.
func TestClassifyRecognizesTheOwnHistoryNotification(t *testing.T) {
	info := &types.MessageInfo{MessageSource: types.MessageSource{Chat: lid, Sender: lid, IsFromMe: true}, ID: "n1"}
	if state, message, err := Classify(info, "v2", notificationMessage(t), *device.ID, device.LID, nil); err != nil || state != HistoryNotification || len(message) != 0 {
		t.Fatalf("own notification: %s %s %v", state, message, err)
	}
	info.IsFromMe = false
	if state, _, err := Classify(info, "v2", notificationMessage(t), *device.ID, device.LID, nil); err != nil || state != Excluded {
		t.Fatalf("a notification from someone else is excluded: %s %v", state, err)
	}
}

func webMessage(t *testing.T, id string) []byte {
	t.Helper()
	raw, err := proto.Marshal(&waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{RemoteJID: proto.String("34600@s.whatsapp.net"), FromMe: proto.Bool(false), ID: proto.String(id)},
		MessageTimestamp: proto.Uint64(1700000000),
		Message:          &waE2E.Message{Conversation: proto.String("hola")},
	})
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// A historical message is classified by the same rules as a live one, from the metadata and web message it was kept with.
func TestClassifyHistoryFormatMatchesLiveRules(t *testing.T) {
	live := &types.MessageInfo{MessageSource: types.MessageSource{Chat: phone, Sender: phone}, ID: "h1", Timestamp: time.Unix(1700000000, 0)}
	if state, _, err := Classify(live, "history", webMessage(t, "h1"), *device.ID, device.LID, nil); err != nil || state != PendingLID {
		t.Fatalf("an unmapped phone chat is pending: %s %v", state, err)
	}
	state, message, err := Classify(live, "history", webMessage(t, "h1"), *device.ID, device.LID, map[types.JID]types.JID{phone: lid})
	if err != nil || state != Resolved || !strings.Contains(string(message), `"accountId":"`+owner+`"`) {
		t.Fatalf("a verified mapping resolves it: %s %s %v", state, message, err)
	}
	if state, _, _ := Classify(live, "history", []byte("not a web message"), *device.ID, device.LID, nil); state != Excluded {
		t.Fatalf("garbage is excluded, not an error: %s", state)
	}
	if state, _, _ := Classify(live, "v3", webMessage(t, "h1"), *device.ID, device.LID, nil); state != Excluded {
		t.Fatalf("unknown formats are excluded: %s", state)
	}
}

const owner = "123@lid"

var (
	phone  = types.JID{User: "34600", Server: types.DefaultUserServer}
	lid    = types.JID{User: "9001", Server: types.HiddenUserServer}
	device = &store.Device{ID: &types.JID{User: "123", Device: 1, Server: types.DefaultUserServer}, LID: types.JID{User: "123", Device: 1, Server: types.HiddenUserServer}}
)

// An unmapped phone chat becomes the payload TypeScript stores: the account, the phone and an opaque draft.
func TestClassifyUnresolvedCarriesPhoneAndDraft(t *testing.T) {
	live := &types.MessageInfo{MessageSource: types.MessageSource{Chat: phone, Sender: phone}, ID: "h2", Timestamp: time.Unix(1700000000, 0)}
	state, raw, err := Classify(live, "history", webMessage(t, "h2"), *device.ID, device.LID, nil)
	if err != nil || state != PendingLID {
		t.Fatal(state, err)
	}
	var message UnresolvedMessage
	if err := json.Unmarshal(raw, &message); err != nil || message.AccountID != owner || message.PhoneID != "34600@s.whatsapp.net" || message.WhatsAppMessageID != "h2" || !strings.HasPrefix(message.Draft, "wa-draft:v1:") {
		t.Fatalf("%s %v", raw, err)
	}
}
