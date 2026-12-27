// Package identity decides the public identity of received content and completes
// it later: content kept with a pendingLid identity becomes deliverable once the
// account's own store holds the verifiable PN-to-LID correspondence it lacked.
package identity

import (
	"encoding/json"
	"errors"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/normalization"
	"yoyos-whatsapp/internal/protocolstore"
)

// State is the identity decision for one received encrypted child.
type State string

const (
	Excluded   State = "excluded"
	PendingLID State = "pendingLid"
	Resolved   State = "resolved"
	// HistoryNotification is a decrypted history sync notification of the own account: it
	// is kept for the history processor and never becomes a public message.
	HistoryNotification State = protocolstore.HistoryNotificationState
)

// UnresolvedMessage is the payload of an inbox entry of content with no chat LID yet.
type UnresolvedMessage struct {
	AccountID         string `json:"accountId"`
	PhoneID           string `json:"phoneId"`
	WhatsAppMessageID string `json:"whatsappMessageId"`
	Draft             string `json:"draft"`
}

// Classify turns decrypted content into its identity state and its JSON: the public message
// when resolved, the UnresolvedMessage when the chat LID is still unknown. Mappings must be
// verified correspondences of the receiving account.
func Classify(info *types.MessageInfo, format string, plaintext []byte, own, ownAlt types.JID, mappings normalization.VerifiedLIDs) (State, json.RawMessage, error) {
	switch format {
	case "v2":
		var message waE2E.Message
		if err := proto.Unmarshal(plaintext, &message); err != nil {
			return Excluded, nil, nil
		}
		if isHistoryNotification(info, &message) {
			return HistoryNotification, nil, nil
		}
		event := (&events.Message{Info: *info, RawMessage: &message}).UnwrapRaw()
		return classifyEvent(event, own, ownAlt, mappings)
	case "history":
		var web waWeb.WebMessageInfo
		if err := proto.Unmarshal(plaintext, &web); err != nil {
			return Excluded, nil, nil
		}
		return ClassifyWeb(info, &web, own, ownAlt, mappings)
	default:
		return Excluded, nil, nil
	}
}

// ClassifyWeb is Classify for one historical message whose MessageInfo was already derived,
// by the same rules as a live message: it is the one definition both admission and the
// later identity resolution use.
func ClassifyWeb(info *types.MessageInfo, web *waWeb.WebMessageInfo, own, ownAlt types.JID, mappings normalization.VerifiedLIDs) (State, json.RawMessage, error) {
	event := (&events.Message{Info: *info, RawMessage: web.GetMessage(), SourceWebMsg: web}).UnwrapRaw()
	return classifyEvent(event, own, ownAlt, mappings)
}

// isHistoryNotification recognizes the notification the phone sends to this companion; one
// from anyone else is ordinary protocol content and is excluded like any other.
func isHistoryNotification(info *types.MessageInfo, message *waE2E.Message) bool {
	return info.IsFromMe && message.GetProtocolMessage().GetHistorySyncNotification() != nil
}

// classifyEvent applies IT-MSG-07 (decision 2026-10-10): a message whose own timestamp is missing or invalid is
// still normalized, persisted, delivered and confirmed like any other; its public timestamp is simply absent
// (unknown), never 0 and never the reception time. It neither stops reception nor affects another message.
// History without a valid date never gets here: history.Decode drops it.
func classifyEvent(event *events.Message, own, ownAlt types.JID, mappings normalization.VerifiedLIDs) (State, json.RawMessage, error) {
	result, err := normalization.Normalize(event, own, ownAlt, mappings)
	switch {
	case errors.Is(err, normalization.ErrInvalidIdentity), errors.Is(err, normalization.ErrRawEditInspectionExhausted):
		// Content that cannot be given a valid public identity is never deliverable.
		return Excluded, nil, nil
	case err != nil:
		return "", nil, err
	case result.Unresolved != nil:
		phone, err := types.ParseJID(result.Unresolved.ChatJID)
		if err != nil || phone.Server != types.DefaultUserServer || !digits(phone.User) {
			// Without a phone number there is nothing a mapping could ever resolve.
			return Excluded, nil, nil
		}
		raw, err := json.Marshal(UnresolvedMessage{AccountID: result.Unresolved.AccountJID, PhoneID: phone.ToNonAD().String(), WhatsAppMessageID: result.Unresolved.WhatsAppMessageID, Draft: result.Unresolved.Draft})
		if err != nil {
			return "", nil, err
		}
		return PendingLID, raw, nil
	case result.Message == nil:
		return Excluded, nil, nil
	}
	raw, err := json.Marshal(result.Message)
	if err != nil {
		return "", nil, err
	}
	return Resolved, raw, nil
}

func digits(value string) bool {
	for _, r := range value {
		if r < '0' || r > '9' {
			return false
		}
	}
	return value != ""
}
