package bridge

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/identity"
	"yoyos-whatsapp/internal/protocolstore"
)

// The golden fixtures are the payloads Go writes to the native inbox and the CompleteMessages
// exchange. TypeScript parses the same files, so a change in Go that is not regenerated here
// (go test ./bridge -run Fixtures -update) fails this test, and a change in TypeScript fails on
// the files. WA_CONTRACT_FIXTURES points at the directory when the module was copied elsewhere.
var updateFixtures = flag.Bool("update", false, "rewrite the inbox-v2 contract fixtures")

const (
	fixtureAccount = "9007199254740993@lid"
	fixtureChat    = "9007199254740995@lid"
	fixturePhone   = "51987654321@s.whatsapp.net"
)

func fixtureDir() string {
	if dir := os.Getenv("WA_CONTRACT_FIXTURES"); dir != "" {
		return dir
	}
	return filepath.Join("..", "..", "contract-fixtures", "inbox-v2")
}

func fixtureInfo(chat types.JID, id string, at time.Time) *types.MessageInfo {
	return &types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat}, ID: id, Timestamp: at}
}

func fixturePayload(t *testing.T, history bool, info *types.MessageInfo, body *waE2E.Message) string {
	t.Helper()
	plaintext, err := proto.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	own := types.NewJID("9007199254740993", types.HiddenUserServer)
	state, message, err := identity.Classify(info, "v2", plaintext, own, types.JID{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := protocolstore.MessagePayload(state == identity.Resolved, history, message)
	if err != nil {
		t.Fatal(err)
	}
	return payload
}

func fixtureFiles(t *testing.T) map[string]string {
	t.Helper()
	at := time.Unix(1_700_000_000, 0)
	lid := types.NewJID("9007199254740995", types.HiddenUserServer)
	phone := types.NewJID("51987654321", types.DefaultUserServer)
	image := &waE2E.ImageMessage{Caption: proto.String("Talla M"), Mimetype: proto.String("image/jpeg"), FileLength: proto.Uint64(2048), DirectPath: proto.String("/v/t62/fixture"), MediaKey: bytes.Repeat([]byte{1}, 32), FileSHA256: bytes.Repeat([]byte{2}, 32), FileEncSHA256: bytes.Repeat([]byte{3}, 32)}

	files := map[string]string{
		"message-text.json":         fixturePayload(t, false, fixtureInfo(lid, "FIXTURE-TEXT", at), &waE2E.Message{Conversation: proto.String("Hola, ¿tienen talla M?")}),
		"message-image.json":        fixturePayload(t, false, fixtureInfo(lid, "FIXTURE-IMAGE", at), &waE2E.Message{ImageMessage: image}),
		"message-history.json":      fixturePayload(t, true, fixtureInfo(lid, "FIXTURE-HISTORY", at), &waE2E.Message{Conversation: proto.String("Quiero el polo negro en M")}),
		"message-unknown-date.json": fixturePayload(t, false, fixtureInfo(lid, "FIXTURE-NODATE", time.Time{}), &waE2E.Message{Conversation: proto.String("Sin fecha")}),
		"unresolved-message.json":   fixturePayload(t, false, fixtureInfo(phone, "FIXTURE-UNRESOLVED", at), &waE2E.Message{Conversation: proto.String("Escribo desde mi número")}),
	}
	pairs := []protocolstore.MappingPair{{PhoneID: fixturePhone, LID: fixtureChat}, {PhoneID: "51912345678@s.whatsapp.net", LID: "9007199254740997@lid"}}
	mappings, err := protocolstore.MappingPayloads(fixtureAccount, pairs)
	if err != nil || len(mappings) != 1 {
		t.Fatalf("mappings: %v %d", err, len(mappings))
	}
	files["identity-mappings.json"] = mappings[0]

	profiles, err := protocolstore.ProfilePayloads(fixtureAccount, []protocolstore.ContactProfile{{ChatID: fixtureChat, Username: "carla.rios"}, {ChatID: "9007199254740997@lid", Username: "otro.cliente"}})
	if err != nil || len(profiles) != 1 {
		t.Fatalf("profiles: %v %d", err, len(profiles))
	}
	files["contact-profiles.json"] = profiles[0]

	deliveries, err := protocolstore.DeliveryPayloads(fixtureAccount, fixtureChat, []string{"3EB0AAAAAAAAAAAAAAAA01", "3EB0AAAAAAAAAAAAAAAA02"})
	if err != nil || len(deliveries) != 1 {
		t.Fatalf("deliveries: %v %d", err, len(deliveries))
	}
	files["message-delivery.json"] = deliveries[0]

	var unresolved struct {
		Message struct {
			Draft string `json:"draft"`
		} `json:"message"`
	}
	if err := json.Unmarshal([]byte(files["unresolved-message.json"]), &unresolved); err != nil || unresolved.Message.Draft == "" {
		t.Fatalf("unresolved payload: %v", err)
	}
	request := completeRequest{ContractVersion: 2}
	request.Items = append(request.Items, struct {
		Draft  string `json:"draft"`
		ChatID string `json:"chatId"`
	}{unresolved.Message.Draft, fixtureChat}, struct {
		Draft  string `json:"draft"`
		ChatID string `json:"chatId"`
	}{"wa-draft:v1:not-a-draft", fixtureChat})
	raw, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	files["complete-messages-request.json"] = string(raw)
	response := CompleteMessages(string(raw))
	if response == "" {
		t.Fatal("CompleteMessages refused the fixture request")
	}
	files["complete-messages-response.json"] = response
	return files
}

func TestContractFixturesMatchWhatGoProduces(t *testing.T) {
	dir := fixtureDir()
	for name, want := range fixtureFiles(t) {
		path := filepath.Join(dir, name)
		if *updateFixtures {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, []byte(want), 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("%s: %v (regenerate with -update)", name, err)
		}
		if string(got) != want {
			t.Fatalf("%s differs from what Go produces; regenerate with -update.\nfile: %s\ngo:   %s", name, got, want)
		}
	}
}
