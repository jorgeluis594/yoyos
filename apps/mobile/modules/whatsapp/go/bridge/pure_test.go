package bridge

import (
	"encoding/json"
	"testing"

	"yoyos-whatsapp/internal/normalization"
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
