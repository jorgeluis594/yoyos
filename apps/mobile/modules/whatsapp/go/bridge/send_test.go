package bridge

import (
	"encoding/base64"
	"encoding/json"
	"regexp"
	"strings"
	"testing"
)

func sendRequestJSON(change func(map[string]any)) string {
	request := map[string]any{"contractVersion": 1, "accountId": "999@lid", "chatId": "555@lid",
		"whatsappMessageId": "3EB0AAAAAAAAAAAAAAAA01", "text": "hola", "timeoutMs": 30000}
	if change != nil {
		change(request)
	}
	raw, _ := json.Marshal(request)
	return string(raw)
}

func TestCreateOutgoingMessageUsesTheLibrarysFormatAndTheOneEncoder(t *testing.T) {
	seen := map[string]bool{}
	for range 3 {
		raw := CreateOutgoingMessage(`{"contractVersion":1,"accountId":"999@lid","chatId":"555@lid"}`)
		var out outgoingResponse
		if err := json.Unmarshal([]byte(raw), &out); err != nil {
			t.Fatal(raw)
		}
		if !regexp.MustCompile(`^3EB0[0-9A-F]{18}$`).MatchString(out.WhatsAppMessageID) || seen[out.WhatsAppMessageID] {
			t.Fatalf("id %q", out.WhatsAppMessageID)
		}
		seen[out.WhatsAppMessageID] = true
		decoded, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(out.ID, "wa-message:v1:"))
		if err != nil || string(decoded) != `["999@lid","555@lid","`+out.WhatsAppMessageID+`"]` {
			t.Fatalf("id %q %s", out.ID, decoded)
		}
	}
	for _, request := range []string{``, `{}`, `{"contractVersion":1,"accountId":"999@lid","chatId":"123@g.us"}`, `{"contractVersion":2,"accountId":"999@lid","chatId":"555@lid"}`} {
		if CreateOutgoingMessage(request) != "" {
			t.Fatalf("accepted %s", request)
		}
	}
}

func TestGroupsStatusesDevicesBotsAndPhoneNumberChatsAreRefusedBeforeTheNetwork(t *testing.T) {
	var session *ConnectionSession // a refused request never reaches a session
	for _, chat := range []string{"123-456@g.us", "status@broadcast", "123@broadcast", "123@newsletter", "555:2@lid", "867051314767696@bot", "51987654321@s.whatsapp.net", "555", ""} {
		request := sendRequestJSON(func(r map[string]any) { r["chatId"] = chat })
		if got := session.SendText(request); got != "" {
			t.Fatalf("%q answered %s", chat, got)
		}
	}
	for name, change := range map[string]func(map[string]any){
		"empty text":     func(r map[string]any) { r["text"] = "" },
		"long text":      func(r map[string]any) { r["text"] = strings.Repeat("a", maxTextBytes+1) },
		"short timeout":  func(r map[string]any) { r["timeoutMs"] = 999 },
		"long timeout":   func(r map[string]any) { r["timeoutMs"] = 60001 },
		"other id":       func(r map[string]any) { r["whatsappMessageId"] = "3EB0aaaaaaaaaaaaaaaa01" },
		"unknown member": func(r map[string]any) { r["media"] = "x" },
		"other account":  func(r map[string]any) { r["accountId"] = "999@s.whatsapp.net" },
	} {
		if got := session.SendText(sendRequestJSON(change)); got != "" {
			t.Fatalf("%s answered %s", name, got)
		}
	}
	if got := session.SendText(strings.Replace(sendRequestJSON(nil), "hola", "\xff\xfe", 1)); got != "" {
		t.Fatalf("invalid UTF-8 answered %s", got)
	}
}

func TestSendWithoutAConnectionSaysItDidNotLeave(t *testing.T) {
	opened := OpenConnection(connectionStorage{}, connectionSink{}, "g", "", 10<<20, 10<<20)
	defer opened.Session.Close()
	got := opened.Session.SendText(sendRequestJSON(func(r map[string]any) { r["text"] = secret }))
	if got != `{"contractVersion":1,"outcome":"not_sent"}` {
		t.Fatal(got)
	}
}
