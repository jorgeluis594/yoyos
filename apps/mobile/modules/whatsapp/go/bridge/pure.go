package bridge

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"sort"

	"go.mau.fi/whatsmeow/types"
	"yoyos-whatsapp/internal/identity"
	"yoyos-whatsapp/internal/normalization"
	"yoyos-whatsapp/internal/protocolstate"
	"yoyos-whatsapp/internal/protocolstore"
)

// The functions of this file are pure: no session, no store, no clock, no randomness. Native calls
// them with a JSON string and gets a JSON string back; an empty string is a request they refuse.

const pureContractVersion = protocolstore.InboxContractVersion

// MaxCompleteItems bounds one CompleteMessages call.
const MaxCompleteItems = 100

func strictJSON(raw string, into any, strict bool) bool {
	decoder := json.NewDecoder(bytes.NewReader([]byte(raw)))
	if strict {
		decoder.DisallowUnknownFields()
	}
	if decoder.Decode(into) != nil {
		return false
	}
	_, err := decoder.Token()
	return err == io.EOF
}

type completeRequest struct {
	ContractVersion int `json:"contractVersion"`
	Items           []struct {
		Draft  string `json:"draft"`
		ChatID string `json:"chatId"`
	} `json:"items"`
}
type completeResponse struct {
	ContractVersion int                              `json:"contractVersion"`
	Messages        []*normalization.ReceivedMessage `json:"messages"`
}

// CompleteMessages turns drafts plus a chat LID into public messages, with the same message ID and
// image reference live normalization builds. A malformed draft or a chat that is not a LID gives
// null at its position; a malformed request gives "".
func CompleteMessages(request string) string {
	var in completeRequest
	if !strictJSON(request, &in, true) || in.ContractVersion != pureContractVersion || len(in.Items) < 1 || len(in.Items) > MaxCompleteItems {
		return ""
	}
	out := completeResponse{ContractVersion: pureContractVersion, Messages: make([]*normalization.ReceivedMessage, len(in.Items))}
	for i, item := range in.Items {
		draft, err := normalization.DecodeDraft(item.Draft)
		if err != nil || !normalization.ValidLID(item.ChatID) {
			continue
		}
		if message, err := normalization.Complete(draft, item.ChatID); err == nil {
			out.Messages[i] = message
		}
	}
	raw, err := json.Marshal(out)
	if err != nil {
		return ""
	}
	return string(raw)
}

type legacyEntry struct {
	DeliveryID    string          `json:"deliveryId"`
	AccountID     string          `json:"accountId"`
	Source        string          `json:"source"`
	IdentityState string          `json:"identityState"`
	Message       json.RawMessage `json:"message"`
	Recovery      struct {
		MessageInfoJSON string `json:"messageInfoJson"`
		Items           []struct {
			Format          string `json:"format"`
			PlaintextBase64 string `json:"plaintextBase64"`
		} `json:"items"`
	} `json:"recovery"`
}
type upgradeRequest struct {
	ContractVersion int           `json:"contractVersion"`
	Entries         []legacyEntry `json:"entries"`
}
type upgradeResult struct {
	DeliveryID string                        `json:"deliveryId"`
	Inbox      []string                      `json:"inbox"`
	Captures   []protocolstore.CaptureInsert `json:"captures"`
}
type upgradeResponse struct {
	ContractVersion int             `json:"contractVersion"`
	Results         []upgradeResult `json:"results"`
	DroppedCount    int             `json:"droppedCount"`
}

// UpgradeLegacyEntries converts legacy pending rows (schema v1) into inbox payloads and captures.
// Every row gets a result in the same order; a row that cannot be read gives empty lists and is
// counted in droppedCount. The conversion is a pure function of the row, so repeating it after a
// crash writes the same payloads and capture IDs.
func UpgradeLegacyEntries(request string) string {
	var in upgradeRequest
	if !strictJSON(request, &in, false) || in.ContractVersion != pureContractVersion || len(in.Entries) > 100 {
		return ""
	}
	out := upgradeResponse{ContractVersion: pureContractVersion, Results: make([]upgradeResult, len(in.Entries))}
	for i, entry := range in.Entries {
		result := upgradeResult{DeliveryID: entry.DeliveryID, Inbox: []string{}, Captures: []protocolstore.CaptureInsert{}}
		payload, capture, ok := upgradeOne(entry)
		switch {
		case !ok:
			out.DroppedCount++
		case capture != nil:
			result.Captures = append(result.Captures, *capture)
		default:
			result.Inbox = append(result.Inbox, payload)
		}
		out.Results[i] = result
	}
	raw, err := json.Marshal(out)
	if err != nil {
		return ""
	}
	return string(raw)
}

func upgradeOne(entry legacyEntry) (payload string, capture *protocolstore.CaptureInsert, ok bool) {
	account, err := types.ParseJID(entry.AccountID)
	if err != nil || !normalization.ValidLID(entry.AccountID) || entry.DeliveryID == "" || len(entry.Recovery.Items) != 1 {
		return "", nil, false
	}
	item := entry.Recovery.Items[0]
	plaintext, err := base64.StdEncoding.DecodeString(item.PlaintextBase64)
	if err != nil || len(plaintext) == 0 {
		return "", nil, false
	}
	if entry.IdentityState == "resolved" && len(entry.Message) > 0 && string(entry.Message) != "null" {
		var head struct {
			AccountID string `json:"accountId"`
		}
		if json.Unmarshal(entry.Message, &head) != nil || head.AccountID != entry.AccountID {
			return "", nil, false
		}
		payload, err = protocolstore.MessagePayload(true, entry.Message)
		return payload, nil, err == nil
	}
	if entry.IdentityState != "pendingLid" {
		return "", nil, false
	}
	// A pendingLid row is evaluated again from its durable plaintext without any mapping: the
	// ones that stay unresolved wait in TypeScript, and the mappings come from the session.
	info, err := protocolstore.ParseReceiveInfo(protocolstore.CapturedReceive{AccountID: entry.AccountID, MessageInfoJSON: entry.Recovery.MessageInfoJSON})
	if err != nil {
		return "", nil, false
	}
	state, message, err := identity.Classify(info, item.Format, plaintext, account, account, nil)
	if err != nil {
		return "", nil, false
	}
	switch state {
	case identity.HistoryNotification, identity.PendingLID, identity.Resolved:
	default:
		return "", nil, false
	}
	if entry.Source == "history" && isCaptureInfo(entry.Recovery.MessageInfoJSON) {
		body, err := protocolstore.EncodeCapturePayload(entry.Recovery.MessageInfoJSON, plaintext)
		if err != nil {
			return "", nil, false
		}
		return "", &protocolstore.CaptureInsert{CaptureID: protocolstore.CaptureIDFor(entry.DeliveryID), AccountID: entry.AccountID, Payload: body}, true
	}
	if state == identity.HistoryNotification {
		return "", nil, false
	}
	payload, err = protocolstore.MessagePayload(state == identity.Resolved, message)
	return payload, nil, err == nil
}

func isCaptureInfo(infoJSON string) bool {
	var head struct {
		MessageType string `json:"messageType"`
	}
	return json.Unmarshal([]byte(infoJSON), &head) == nil && head.MessageType == protocolstore.HistoryNotificationType
}

type sessionMappingsRequest struct {
	ContractVersion int                    `json:"contractVersion"`
	AccountID       string                 `json:"accountId"`
	Records         []protocolstate.Record `json:"records"`
}
type sessionMappingsResponse struct {
	ContractVersion int      `json:"contractVersion"`
	Payloads        []string `json:"payloads"`
}

// MappingsFromSession reads the PN-to-LID records of a session and returns them as identityMappings
// payloads of at most 500 pairs, in key order.
func MappingsFromSession(request string) string {
	var in sessionMappingsRequest
	if !strictJSON(request, &in, true) || in.ContractVersion != pureContractVersion || !normalization.ValidLID(in.AccountID) {
		return ""
	}
	var pairs []protocolstore.MappingPair
	sort.Slice(in.Records, func(i, j int) bool { return in.Records[i].RecordKey < in.Records[j].RecordKey })
	for _, record := range in.Records {
		if record.RecordType != "lid-mapping" {
			continue
		}
		parts, err := protocolstate.DecodeKey("lid-mapping", record.RecordKey)
		raw, decodeErr := base64.StdEncoding.DecodeString(record.ValueBase64)
		if err != nil || decodeErr != nil || len(parts) != 1 {
			continue
		}
		value, err := protocolstate.DecodeValue("lid-mapping", raw)
		if err != nil {
			continue
		}
		pairs = append(pairs, protocolstore.MappingPair{PhoneID: parts[0], LID: value.(*protocolstate.LIDMapping).LID})
	}
	payloads, err := protocolstore.MappingPayloads(in.AccountID, validPairs(pairs))
	if err != nil {
		return ""
	}
	if payloads == nil {
		payloads = []string{}
	}
	raw, err := json.Marshal(sessionMappingsResponse{pureContractVersion, payloads})
	if err != nil {
		return ""
	}
	return string(raw)
}

func validPairs(pairs []protocolstore.MappingPair) []protocolstore.MappingPair {
	out := pairs[:0]
	for _, pair := range pairs {
		if protocolstore.ValidPair(pair.PhoneID, pair.LID) {
			out = append(out, pair)
		}
	}
	return out
}
