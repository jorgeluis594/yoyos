package bridge

import (
	"bytes"
	"encoding/json"
	"io"

	"yoyos-whatsapp/internal/normalization"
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
