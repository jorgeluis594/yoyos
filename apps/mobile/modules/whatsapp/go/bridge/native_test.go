package bridge

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sync"

	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/protocolstate"
	"yoyos-whatsapp/internal/protocolstore"
)

// linkStorage is one native container serving protocol state, first link, inbox and captures.
type linkStorage struct {
	mu         sync.Mutex
	revision   uint64
	sessionRev uint64
	records    map[string]protocolstate.Record
	inbox      []string
	inboxSize  int64
	captures   []protocolstore.Capture
	applies    int
}

func okJSON(version int, data any) string {
	raw, _ := json.Marshal(map[string]any{"contractVersion": version, "success": true, "data": data})
	return string(raw)
}

func (s *linkStorage) ReadState(string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var session any
	if s.sessionRev != 0 {
		records := []protocolstate.Record{}
		for _, r := range s.records {
			records = append(records, r)
		}
		session = map[string]any{"accountId": "123@lid", "protocolSchemaVersion": 1, "records": records}
	}
	return okJSON(2, map[string]any{"revision": fmt.Sprint(s.revision), "sessionRevision": fmt.Sprint(s.sessionRev), "session": session, "inboxBytes": s.inboxSize}), nil
}
func (s *linkStorage) ReadHistoryCaptures(string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return okJSON(2, map[string]any{"captures": append([]protocolstore.Capture{}, s.captures...)}), nil
}
func (s *linkStorage) BeginFreshSession(request string) (string, error) {
	var in struct {
		Device protocolstate.Record `json:"device"`
	}
	if err := json.Unmarshal([]byte(request), &in); err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.revision++
	s.sessionRev = s.revision
	s.records = map[string]protocolstate.Record{in.Device.RecordType + "\x00" + in.Device.RecordKey: in.Device}
	return okJSON(1, map[string]string{"revision": fmt.Sprint(s.revision), "sessionRevision": fmt.Sprint(s.sessionRev)}), nil
}
func (s *linkStorage) ApplyChanges(request string) (string, error) {
	var a protocolstore.ApplyRequest
	if err := json.Unmarshal([]byte(request), &a); err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.applies++
	for _, c := range a.ProtocolChanges {
		key := c.RecordType + "\x00" + c.RecordKey
		if c.Operation == "put" {
			s.records[key] = protocolstate.Record{RecordType: c.RecordType, RecordKey: c.RecordKey, ValueBase64: c.ValueBase64}
		} else {
			delete(s.records, key)
		}
	}
	s.revision++
	if len(a.ProtocolChanges) > 0 {
		s.sessionRev = s.revision
	}
	for _, insert := range a.InboxInserts {
		s.inbox = append(s.inbox, insert.Payload)
		s.inboxSize += protocolstore.EntrySize(insert.Payload)
	}
	s.captures = append(s.captures, a.CaptureInserts...)
	return okJSON(2, map[string]any{"revision": fmt.Sprint(s.revision), "sessionRevision": fmt.Sprint(s.sessionRev), "inboxBytes": s.inboxSize}), nil
}
func (s *linkStorage) inboxCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.inbox)
}

func pairedDevice(fresh *store.Device) *store.Device {
	id := types.JID{User: "123", Device: 1, Server: types.DefaultUserServer}
	details, _ := proto.Marshal(&waAdv.ADVDeviceIdentity{RawID: proto.Uint32(1)})
	fresh.ID = &id
	fresh.LID = types.JID{User: "123", Device: 1, Server: types.HiddenUserServer}
	fresh.Account = &waAdv.ADVSignedDeviceIdentity{Details: details, AccountSignatureKey: bytes.Repeat([]byte{1}, 32), AccountSignature: bytes.Repeat([]byte{1}, 64), DeviceSignature: bytes.Repeat([]byte{1}, 64)}
	return fresh
}
