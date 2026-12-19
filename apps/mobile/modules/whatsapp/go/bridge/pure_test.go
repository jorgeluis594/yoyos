package bridge

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"yoyos-whatsapp/internal/normalization"
	"yoyos-whatsapp/internal/protocolstate"
)

func TestCompleteMessagesEqualsLiveNormalization(t *testing.T) {
	text := "hola"
	ts := int64(1_700_000_000_000)
	draft := normalization.Draft{AccountID: fixtureAccount, WhatsAppMessageID: "m1", Direction: "incoming", Timestamp: &ts, Text: &text}
	encoded, err := normalization.EncodeDraft(draft)
	if err != nil {
		t.Fatal(err)
	}
	want, err := normalization.Complete(draft, fixtureChat)
	if err != nil {
		t.Fatal(err)
	}
	wantJSON, _ := json.Marshal(want)
	request := `{"contractVersion":2,"items":[{"draft":"` + encoded + `","chatId":"` + fixtureChat + `"},{"draft":"` + encoded + `","chatId":"51987@s.whatsapp.net"},{"draft":"bad","chatId":"` + fixtureChat + `"}]}`
	var out struct {
		Messages []json.RawMessage `json:"messages"`
	}
	if err := json.Unmarshal([]byte(CompleteMessages(request)), &out); err != nil || len(out.Messages) != 3 {
		t.Fatalf("%v %d", err, len(out.Messages))
	}
	if string(out.Messages[0]) != string(wantJSON) || string(out.Messages[1]) != "null" || string(out.Messages[2]) != "null" {
		t.Fatalf("%s", out.Messages)
	}
	for _, bad := range []string{"", "{}", `{"contractVersion":1,"items":[]}`, `{"contractVersion":2,"items":[]}`, `{"contractVersion":2,"items":[{"draft":"x","chatId":"y","extra":1}]}`} {
		if got := CompleteMessages(bad); got != "" {
			t.Fatalf("%q accepted: %s", bad, got)
		}
	}
}

func legacyJSON(id, state, message, info, format, plaintext string) string {
	return `{"deliveryId":"` + id + `","accountId":"` + fixtureAccount + `","source":"live","identityState":"` + state + `","message":` + message + `,"recovery":{"messageInfoJson":` + info + `,"items":[{"format":"` + format + `","plaintextBase64":"` + plaintext + `"}]}}`
}

func TestUpgradeLegacyEntries(t *testing.T) {
	resolved := `{"id":"wa-message:v1:x","accountId":"` + fixtureAccount + `","whatsappMessageId":"m1","chatId":"` + fixtureChat + `","direction":"incoming","timestamp":1,"text":"hola"}`
	plaintext := base64.StdEncoding.EncodeToString([]byte{0x0a, 0x04, 'h', 'o', 'l', 'a'}) // Conversation: "hola"
	info := `"{\"version\":1,\"accountId\":\"` + fixtureAccount + `\",\"id\":\"p1\",\"chat\":\"51987654321@s.whatsapp.net\",\"sender\":\"51987654321@s.whatsapp.net\",\"timestampSeconds\":1700000000}"`
	entries := []string{
		legacyJSON("d1", "resolved", resolved, info, "v2", plaintext),
		legacyJSON("d2", "pendingLid", "null", info, "v2", plaintext),
		legacyJSON("d3", "pendingLid", "null", info, "v2", "!!not base64"),
	}
	request := `{"contractVersion":2,"entries":[` + strings.Join(entries, ",") + `]}`
	var out upgradeResponse
	if err := json.Unmarshal([]byte(UpgradeLegacyEntries(request)), &out); err != nil || len(out.Results) != 3 {
		t.Fatalf("%v %d", err, len(out.Results))
	}
	if len(out.Results[0].Inbox) != 1 || !strings.Contains(out.Results[0].Inbox[0], `"kind":"message"`) || !strings.Contains(out.Results[0].Inbox[0], resolved) {
		t.Fatalf("resolved: %v", out.Results[0])
	}
	if len(out.Results[1].Inbox) != 1 || !strings.Contains(out.Results[1].Inbox[0], `"kind":"unresolvedMessage"`) {
		t.Fatalf("pendingLid: %v", out.Results[1])
	}
	if len(out.Results[2].Inbox) != 0 || out.DroppedCount != 1 || out.Results[2].DeliveryID != "d3" {
		t.Fatalf("unreadable: %+v dropped %d", out.Results[2], out.DroppedCount)
	}
	if again := UpgradeLegacyEntries(request); again != UpgradeLegacyEntries(request) {
		t.Fatal("the upgrade is not deterministic")
	}
	if UpgradeLegacyEntries("nope") != "" {
		t.Fatal("malformed request accepted")
	}
}

func TestMappingsFromSessionChunksAtFiveHundredInKeyOrder(t *testing.T) {
	var records []protocolstate.Record
	for i := 0; i < 501; i++ {
		phone := fmt.Sprintf("519%08d@s.whatsapp.net", i)
		key, err := protocolstate.EncodeKey("lid-mapping", phone)
		if err != nil {
			t.Fatal(err)
		}
		value, err := protocolstate.EncodeValue("lid-mapping", &protocolstate.LIDMapping{Version: 1, LID: "9007199254740995@lid"})
		if err != nil {
			t.Fatal(err)
		}
		records = append(records, protocolstate.Record{RecordType: "lid-mapping", RecordKey: key, ValueBase64: base64.StdEncoding.EncodeToString(value)})
	}
	raw, _ := json.Marshal(map[string]any{"contractVersion": 2, "accountId": fixtureAccount, "records": records})
	var out sessionMappingsResponse
	if err := json.Unmarshal([]byte(MappingsFromSession(string(raw))), &out); err != nil || len(out.Payloads) != 2 {
		t.Fatalf("%v %d", err, len(out.Payloads))
	}
	if MappingsFromSession(`{"contractVersion":2,"accountId":"x","records":[]}`) != "" {
		t.Fatal("invalid account accepted")
	}
}
