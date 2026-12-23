package bridge

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"

	"go.mau.fi/whatsmeow"
	"yoyos-whatsapp/internal/connection"
	"yoyos-whatsapp/internal/normalization"
)

// The send requests and answers have their own version; an empty answer is a request Go refuses.
const sendContractVersion = 1

const (
	maxTextBytes = 65536
	maxTimeoutMs = 60000
	// The library's own message id format: its prefix and 18 uppercase hexadecimal characters.
	messageIDRandomBytes = 9
)

type outgoingRequest struct {
	ContractVersion int    `json:"contractVersion"`
	AccountID       string `json:"accountId"`
	ChatID          string `json:"chatId"`
}

type outgoingResponse struct {
	ContractVersion   int    `json:"contractVersion"`
	ID                string `json:"id"`
	WhatsAppMessageID string `json:"whatsappMessageId"`
}

// CreateOutgoingMessage creates the identity of a message before its first attempt. It needs no
// connection.
func CreateOutgoingMessage(request string) string {
	var in outgoingRequest
	if !strictJSON(request, &in, true) || in.ContractVersion != sendContractVersion {
		return ""
	}
	random := make([]byte, messageIDRandomBytes)
	if _, err := rand.Read(random); err != nil {
		return ""
	}
	whatsappID := whatsmeow.WebMessageIDPrefix + strings.ToUpper(hex.EncodeToString(random))
	id, err := normalization.MessageID(in.AccountID, in.ChatID, whatsappID)
	if err != nil {
		return ""
	}
	return marshal(outgoingResponse{sendContractVersion, id, whatsappID})
}

type sendRequest struct {
	ContractVersion   int    `json:"contractVersion"`
	AccountID         string `json:"accountId"`
	ChatID            string `json:"chatId"`
	WhatsAppMessageID string `json:"whatsappMessageId"`
	Text              string `json:"text"`
	TimeoutMs         int64  `json:"timeoutMs"`
}

type sendResponse struct {
	ContractVersion int                 `json:"contractVersion"`
	Outcome         connection.SendKind `json:"outcome"`
	Timestamp       int64               `json:"timestamp,omitempty"`
	Code            *int                `json:"code,omitempty"`
}

func validMessageID(id string) bool {
	random, found := strings.CutPrefix(id, whatsmeow.WebMessageIDPrefix)
	if !found || len(random) != 2*messageIDRandomBytes {
		return false
	}
	return strings.Trim(random, "0123456789ABCDEF") == ""
}

// parseSendRequest accepts only a plain text to one individual chat: a group, a status, a
// newsletter, a bot, a device or a phone number is refused before anything reaches the network.
func parseSendRequest(request string) (sendRequest, bool) {
	var in sendRequest
	// encoding/json would silently replace invalid UTF-8, so the raw request is checked.
	ok := utf8.ValidString(request) && strictJSON(request, &in, true) && in.ContractVersion == sendContractVersion &&
		normalization.ValidLID(in.AccountID) && normalization.ValidLID(in.ChatID) && validMessageID(in.WhatsAppMessageID) &&
		len(in.Text) >= 1 && len(in.Text) <= maxTextBytes && in.TimeoutMs >= 1000 && in.TimeoutMs <= maxTimeoutMs
	return in, ok
}

// SendText hands one text to the linked session and answers what is known about it. It blocks for
// up to the time limit.
func (s *ConnectionSession) SendText(request string) string {
	in, ok := parseSendRequest(request)
	if !ok {
		return ""
	}
	outcome := connection.SendOutcome{Kind: connection.NotSent}
	if s != nil && s.controller != nil {
		outcome = s.controller.SendText(connection.TextMessage{AccountID: in.AccountID, ChatID: in.ChatID, MessageID: in.WhatsAppMessageID, Text: in.Text},
			time.Duration(in.TimeoutMs)*time.Millisecond)
	}
	response := sendResponse{ContractVersion: sendContractVersion, Outcome: outcome.Kind, Timestamp: outcome.Timestamp}
	if outcome.Kind == connection.Refused {
		response.Code = &outcome.Code
	}
	return marshal(response)
}

func marshal(value any) string {
	raw, err := json.Marshal(value)
	if err != nil {
		return ""
	}
	return string(raw)
}
