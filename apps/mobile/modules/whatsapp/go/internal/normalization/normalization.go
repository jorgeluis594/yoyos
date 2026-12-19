// Package normalization converts whatsmeow events into stable public messages.
// Callers retain the original event and recovery data until admission commits.
package normalization

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/reflect/protoreflect"
)

var ErrInvalidIdentity = errors.New("invalid WhatsApp identity")
var ErrRawEditInspectionExhausted = errors.New("WhatsApp raw edit inspection exhausted")

// VerifiedLIDs contains only protocol/store-verified PN-to-LID correspondences.
type VerifiedLIDs map[types.JID]types.JID

type ImageReference struct {
	MessageID         string `json:"messageId"`
	DownloadReference string `json:"downloadReference"`
}
type Image struct {
	MIMEType  string         `json:"mimeType,omitempty"`
	Size      *uint64        `json:"size,omitempty"`
	Reference ImageReference `json:"reference"`
}
type ReceivedMessage struct {
	ID                string `json:"id"`
	AccountID         string `json:"accountId"`
	WhatsAppMessageID string `json:"whatsappMessageId"`
	ChatID            string `json:"chatId"`
	Direction         string `json:"direction"`
	// Timestamp is Unix milliseconds, or nil when WhatsApp's own time is missing or invalid (decision 2026-10-10:
	// the date is unknown, never 0 and never the reception time). Nil is omitted from the JSON.
	Timestamp *int64  `json:"timestamp,omitempty"`
	Text      *string `json:"text,omitempty"`
	Image     *Image  `json:"image,omitempty"`
}

// Result has exactly one of Message, Unresolved, or neither (excluded content).
type Result struct {
	Message    *ReceivedMessage
	Unresolved *UnresolvedIdentity
}
type UnresolvedIdentity struct {
	AccountJID        string
	ChatJID           string
	WhatsAppMessageID string
	// Draft is the opaque content a later Complete turns into the message once the chat LID is known.
	Draft string
}

type imageDescriptor struct {
	AccountID     string `json:"accountId"`
	MessageID     string `json:"messageId"`
	MIMEType      string `json:"mimeType,omitempty"`
	DirectPath    string `json:"directPath,omitempty"`
	MediaKey      string `json:"mediaKey,omitempty"`
	FileSHA256    string `json:"fileSha256,omitempty"`
	FileEncSHA256 string `json:"fileEncSha256,omitempty"`
	FileLength    string `json:"fileLength,omitempty"`
}

const maxSafeJSONInteger = 9007199254740991

// ValidTimestamp reports whether t can be a public timestamp: after the Unix epoch, within year 9999 and a safe
// JSON integer in milliseconds. Anything else is an unknown date (IT-MSG-07).
func ValidTimestamp(t time.Time) bool {
	return !t.IsZero() && t.Unix() > 0 && t.Year() <= 9999 && t.UnixMilli() <= maxSafeJSONInteger
}

// Normalize accepts an already unwrapped live event or ParseWebMessage result.
// A missing chat LID is returned explicitly; its source event must be retained by the caller.
func Normalize(evt *events.Message, own, ownAlt types.JID, mappings VerifiedLIDs) (Result, error) {
	if evt == nil || evt.Message == nil || evt.Info.IsGroup || evt.Info.Chat.Server == types.GroupServer || evt.Info.Chat.Server == types.BroadcastServer || evt.Info.Chat.Server == types.NewsletterServer || evt.IsViewOnce || evt.IsViewOnceV2 || evt.IsViewOnceV2Extension || evt.IsEdit || evt.Info.Edit != types.EditAttributeEmpty {
		return Result{}, nil
	}
	msg := evt.Message
	if msg.GetProtocolMessage() != nil || evt.RawMessage.GetProtocolMessage() != nil {
		return Result{}, nil
	}
	edit, err := rawEdit(evt.RawMessage)
	if err != nil {
		return Result{}, err
	}
	if edit || msg.GetReactionMessage() != nil || msg.GetEncReactionMessage() != nil || msg.GetEditedMessage() != nil || msg.GetViewOnceMessage() != nil || msg.GetViewOnceMessageV2() != nil || msg.GetViewOnceMessageV2Extension() != nil {
		return Result{}, nil
	}
	contentFields := 0
	supported := true
	msg.ProtoReflect().Range(func(field protoreflect.FieldDescriptor, _ protoreflect.Value) bool {
		switch field.Name() {
		case "conversation", "imageMessage", "extendedTextMessage":
			contentFields++
		case "messageContextInfo", "senderKeyDistributionMessage":
		default:
			supported = false
		}
		return supported
	})
	if !supported || contentFields != 1 {
		return Result{}, nil
	}
	var content string
	var image *waE2E.ImageMessage
	switch {
	case msg.GetImageMessage() != nil:
		image = msg.GetImageMessage()
		if image.GetViewOnce() {
			return Result{}, nil
		}
		content = image.GetCaption()
	case msg.Conversation != nil:
		content = msg.GetConversation()
	case msg.GetExtendedTextMessage() != nil:
		content = msg.GetExtendedTextMessage().GetText()
	default:
		return Result{}, nil
	}
	if image == nil && content == "" {
		return Result{}, nil
	}
	if evt.Info.ID == "" || !utf8.ValidString(evt.Info.ID) {
		return Result{}, fmt.Errorf("%w: invalid protocol message ID", ErrInvalidIdentity)
	}
	ts := evt.Info.Timestamp
	account, err := canonicalLID(own, ownAlt, mappings)
	if err != nil {
		return Result{}, err
	}
	if account == "" {
		return Result{}, fmt.Errorf("%w: own LID unavailable for message %q", ErrInvalidIdentity, evt.Info.ID)
	}
	chatAlt := evt.Info.SenderAlt
	if evt.Info.IsFromMe {
		chatAlt = evt.Info.RecipientAlt
	}
	chat, err := canonicalLID(evt.Info.Chat, chatAlt, mappings)
	if err != nil {
		return Result{}, err
	}
	direction := "incoming"
	if evt.Info.IsFromMe {
		direction = "outgoing"
	}
	draft := Draft{AccountID: account, WhatsAppMessageID: evt.Info.ID, Direction: direction}
	if ValidTimestamp(ts) {
		millis := ts.UnixMilli()
		draft.Timestamp = &millis
	}
	if content != "" {
		draft.Text = &content
	}
	if image != nil {
		draft.Image = &DraftImage{MIMEType: image.GetMimetype(), DirectPath: image.GetDirectPath(), MediaKey: encodeBytes(image.GetMediaKey()), FileSHA256: encodeBytes(image.GetFileSHA256()), FileEncSHA256: encodeBytes(image.GetFileEncSHA256())}
		if image.FileLength != nil {
			length := image.GetFileLength()
			draft.Image.FileLength = &length
		}
	}
	if chat == "" {
		encoded, err := EncodeDraft(draft)
		if err != nil {
			return Result{}, fmt.Errorf("%w: draft: %v", ErrInvalidIdentity, err)
		}
		return Result{Unresolved: &UnresolvedIdentity{AccountJID: account, ChatJID: evt.Info.Chat.String(), WhatsAppMessageID: evt.Info.ID, Draft: encoded}}, nil
	}
	out, err := Complete(draft, chat)
	if err != nil {
		return Result{}, err
	}
	return Result{Message: out}, nil
}

// Draft is everything of a received message except the chat LID and what depends on it (the
// message ID and the image reference, which embeds the ID). It is Go's private content: native
// and TypeScript carry it opaque.
type Draft struct {
	AccountID         string      `json:"accountId"`
	WhatsAppMessageID string      `json:"whatsappMessageId"`
	Direction         string      `json:"direction"`
	Timestamp         *int64      `json:"timestamp,omitempty"`
	Text              *string     `json:"text,omitempty"`
	Image             *DraftImage `json:"image,omitempty"`
}
type DraftImage struct {
	MIMEType      string  `json:"mimeType,omitempty"`
	DirectPath    string  `json:"directPath,omitempty"`
	MediaKey      string  `json:"mediaKey,omitempty"`
	FileSHA256    string  `json:"fileSha256,omitempty"`
	FileEncSHA256 string  `json:"fileEncSha256,omitempty"`
	FileLength    *uint64 `json:"fileLength,omitempty"`
}

const draftPrefix = "wa-draft:v1:"

// MaxDraftBytes bounds an encoded draft.
const MaxDraftBytes = 64 * 1024

// EncodeDraft is deterministic: JSON from a struct, then unpadded base64url.
func EncodeDraft(draft Draft) (string, error) {
	raw, err := json.Marshal(draft)
	if err != nil {
		return "", err
	}
	encoded := draftPrefix + base64.RawURLEncoding.EncodeToString(raw)
	if len(encoded) > MaxDraftBytes {
		return "", errors.New("draft exceeds 64 KiB")
	}
	return encoded, nil
}

// DecodeDraft reads a draft strictly; anything else is ErrInvalidIdentity.
func DecodeDraft(encoded string) (Draft, error) {
	var draft Draft
	if !strings.HasPrefix(encoded, draftPrefix) || len(encoded) > MaxDraftBytes {
		return draft, ErrInvalidIdentity
	}
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(encoded, draftPrefix))
	if err != nil {
		return draft, ErrInvalidIdentity
	}
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&draft) != nil {
		return Draft{}, ErrInvalidIdentity
	}
	if _, err := decoder.Token(); err != io.EOF {
		return Draft{}, ErrInvalidIdentity
	}
	if !validLID(draft.AccountID) || draft.WhatsAppMessageID == "" || !utf8.ValidString(draft.WhatsAppMessageID) || (draft.Direction != "incoming" && draft.Direction != "outgoing") {
		return Draft{}, ErrInvalidIdentity
	}
	if draft.Text == nil && draft.Image == nil {
		return Draft{}, ErrInvalidIdentity
	}
	return draft, nil
}

// Complete builds the public message of a draft and a chat LID. Live normalization uses it too, so
// the message ID and the image reference have a single encoder.
func Complete(draft Draft, chatID string) (*ReceivedMessage, error) {
	id, err := MessageID(draft.AccountID, chatID, draft.WhatsAppMessageID)
	if err != nil {
		return nil, err
	}
	out := &ReceivedMessage{ID: id, AccountID: draft.AccountID, ChatID: chatID, WhatsAppMessageID: draft.WhatsAppMessageID, Direction: draft.Direction, Timestamp: draft.Timestamp, Text: draft.Text}
	if draft.Image == nil {
		return out, nil
	}
	image := draft.Image
	descriptor := imageDescriptor{AccountID: draft.AccountID, MessageID: id, MIMEType: image.MIMEType, DirectPath: image.DirectPath, MediaKey: image.MediaKey, FileSHA256: image.FileSHA256, FileEncSHA256: image.FileEncSHA256}
	if image.FileLength != nil {
		descriptor.FileLength = strconv.FormatUint(*image.FileLength, 10)
	}
	raw, err := json.Marshal(descriptor)
	if err != nil {
		return nil, err
	}
	ref := "wa-image:v1:" + base64.RawURLEncoding.EncodeToString(raw)
	if len(ref) > 16*1024 {
		return nil, errors.New("image descriptor exceeds 16 KiB")
	}
	if err := ValidateImageReference(ImageReference{MessageID: id, DownloadReference: ref}); err != nil {
		return nil, fmt.Errorf("invalid image metadata: %w", err)
	}
	out.Image = &Image{MIMEType: image.MIMEType, Reference: ImageReference{MessageID: id, DownloadReference: ref}}
	if image.FileLength != nil && *image.FileLength <= maxSafeJSONInteger {
		size := *image.FileLength
		out.Image.Size = &size
	}
	return out, nil
}

// ParseWebMessage replaces an unwrapped edit protocol message with its content.
func rawEdit(raw *waE2E.Message) (bool, error) {
	// ponytail: Eight inspections bound raw wrapper checks; deeper chains need a validated parser contract.
	for range 8 {
		if raw == nil {
			return false, nil
		}
		if raw.GetProtocolMessage().GetType() == waE2E.ProtocolMessage_MESSAGE_EDIT {
			return true, nil
		}
		switch {
		case raw.GetDeviceSentMessage().GetMessage() != nil:
			raw = raw.GetDeviceSentMessage().GetMessage()
		case raw.GetBotInvokeMessage().GetMessage() != nil:
			raw = raw.GetBotInvokeMessage().GetMessage()
		case raw.GetEphemeralMessage().GetMessage() != nil:
			raw = raw.GetEphemeralMessage().GetMessage()
		default:
			return false, nil
		}
	}
	return false, ErrRawEditInspectionExhausted
}

func canonicalLID(jid, alternate types.JID, mappings VerifiedLIDs) (string, error) {
	jid = jid.ToNonAD()
	alternate = alternate.ToNonAD()
	if !utf8.ValidString(jid.String()) || !utf8.ValidString(alternate.String()) {
		return "", ErrInvalidIdentity
	}
	if jid.Server == types.HiddenUserServer && jid.User != "" && jid.Integrator == 0 {
		return jid.String(), nil
	}
	if alternate.Server == types.HiddenUserServer && alternate.User != "" && alternate.Integrator == 0 {
		return alternate.String(), nil
	}
	if jid.Server != types.DefaultUserServer || jid.User == "" {
		return "", nil
	}
	lid, ok := mappings[jid]
	if !ok {
		return "", nil
	}
	lid = lid.ToNonAD()
	if lid.Server != types.HiddenUserServer || lid.User == "" || lid.Integrator != 0 || !utf8.ValidString(lid.String()) {
		return "", fmt.Errorf("%w: invalid verified LID for %s", ErrInvalidIdentity, jid)
	}
	return lid.String(), nil
}

func MessageID(accountID, chatID, whatsappMessageID string) (string, error) {
	if !validLID(accountID) || !validLID(chatID) || whatsappMessageID == "" || !utf8.ValidString(whatsappMessageID) {
		return "", ErrInvalidIdentity
	}
	raw, err := json.Marshal([3]string{accountID, chatID, whatsappMessageID})
	if err != nil {
		return "", err
	}
	return "wa-message:v1:" + base64.RawURLEncoding.EncodeToString(raw), nil
}

// ValidLID reports whether value is a canonical non-device LID.
func ValidLID(value string) bool { return validLID(value) }

func validLID(value string) bool {
	if !utf8.ValidString(value) {
		return false
	}
	jid, err := types.ParseJID(value)
	return err == nil && jid.Server == types.HiddenUserServer && jid.User != "" && jid.ToNonAD().String() == value && jid.Integrator == 0 && !strings.ContainsAny(jid.User, "@.:/")
}
func encodeBytes(value []byte) string {
	if len(value) == 0 {
		return ""
	}
	return base64.StdEncoding.EncodeToString(value)
}

// ValidateMessageID accepts only a canonical public message ID.
func ValidateMessageID(id string) error {
	const prefix = "wa-message:v1:"
	if !strings.HasPrefix(id, prefix) {
		return ErrInvalidIdentity
	}
	tuple, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(id, prefix))
	var parts [3]string
	if err != nil || json.Unmarshal(tuple, &parts) != nil || !validLID(parts[0]) {
		return ErrInvalidIdentity
	}
	if canonical, err := MessageID(parts[0], parts[1], parts[2]); err != nil || canonical != id {
		return ErrInvalidIdentity
	}
	return nil
}

// ValidateImageReference enforces the descriptor contract before download.
func ValidateImageReference(ref ImageReference) error {
	const prefix = "wa-image:v1:"
	if !strings.HasPrefix(ref.DownloadReference, prefix) || len(ref.DownloadReference) > 16*1024 {
		return ErrInvalidIdentity
	}
	encoded := strings.TrimPrefix(ref.DownloadReference, prefix)
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil || base64.RawURLEncoding.EncodeToString(raw) != encoded {
		return ErrInvalidIdentity
	}
	if !utf8.Valid(raw) {
		return ErrInvalidIdentity
	}
	fields := map[string]string{}
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	start, err := decoder.Token()
	if err != nil || start != json.Delim('{') {
		return ErrInvalidIdentity
	}
	for decoder.More() {
		keyToken, err := decoder.Token()
		if err != nil {
			return err
		}
		key, ok := keyToken.(string)
		if !ok {
			return ErrInvalidIdentity
		}
		switch key {
		case "accountId", "messageId", "mimeType", "directPath", "mediaKey", "fileSha256", "fileEncSha256", "fileLength":
		default:
			return ErrInvalidIdentity
		}
		if _, exists := fields[key]; exists {
			return ErrInvalidIdentity
		}
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return err
		}
		if len(value) < 2 || value[0] != '"' {
			return ErrInvalidIdentity
		}
		var decoded string
		if err := json.Unmarshal(value, &decoded); err != nil || decoded == "" {
			return ErrInvalidIdentity
		}
		fields[key] = decoded
	}
	if end, err := decoder.Token(); err != nil || end != json.Delim('}') {
		return ErrInvalidIdentity
	}
	if _, err := decoder.Token(); err != io.EOF {
		return ErrInvalidIdentity
	}
	descriptor := imageDescriptor{
		AccountID: fields["accountId"], MessageID: fields["messageId"],
		MIMEType: fields["mimeType"], DirectPath: fields["directPath"],
		MediaKey: fields["mediaKey"], FileSHA256: fields["fileSha256"],
		FileEncSHA256: fields["fileEncSha256"], FileLength: fields["fileLength"],
	}
	if descriptor.MessageID != ref.MessageID || !validLID(descriptor.AccountID) {
		return ErrInvalidIdentity
	}
	tuple, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(ref.MessageID, "wa-message:v1:"))
	if err != nil || !strings.HasPrefix(ref.MessageID, "wa-message:v1:") {
		return ErrInvalidIdentity
	}
	var parts [3]string
	if json.Unmarshal(tuple, &parts) != nil || parts[0] != descriptor.AccountID {
		return ErrInvalidIdentity
	}
	if canonical, err := MessageID(parts[0], parts[1], parts[2]); err != nil || canonical != ref.MessageID {
		return ErrInvalidIdentity
	}
	for _, field := range []string{descriptor.MediaKey, descriptor.FileSHA256, descriptor.FileEncSHA256} {
		if field == "" {
			continue
		}
		value, err := base64.StdEncoding.DecodeString(field)
		if err != nil || len(value) != 32 || base64.StdEncoding.EncodeToString(value) != field {
			return ErrInvalidIdentity
		}
	}
	if descriptor.FileLength != "" {
		n, err := strconv.ParseUint(descriptor.FileLength, 10, 64)
		if err != nil || strconv.FormatUint(n, 10) != descriptor.FileLength {
			return ErrInvalidIdentity
		}
	}
	if descriptor.DirectPath != "" && !validDirectPath(descriptor.DirectPath) {
		return ErrInvalidIdentity
	}
	return nil
}

// validDirectPath accepts the media path as the protocol emits it: absolute, with the query
// (ccb, oh, oe…) the pinned client appends "&hash=" to. It never accepts a scheme, an authority,
// a fragment, a dot segment, a backslash or a control character.
func validDirectPath(path string) bool {
	if !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") || strings.Contains(path, "#") || strings.Contains(path, "://") || strings.Contains(path, "\\") {
		return false
	}
	for _, r := range path {
		if r < 0x20 || r == 0x7f || r == ' ' {
			return false
		}
	}
	location, _, _ := strings.Cut(path, "?")
	for _, segment := range strings.Split(location, "/") {
		if segment == ".." || segment == "." {
			return false
		}
	}
	return true
}
