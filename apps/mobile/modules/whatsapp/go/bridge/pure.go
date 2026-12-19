package bridge

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"sort"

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
