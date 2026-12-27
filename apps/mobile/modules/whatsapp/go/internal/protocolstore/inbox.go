package protocolstore

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"yoyos-whatsapp/internal/normalization"
)

// MaxMappingsPerEntry bounds one identityMappings inbox entry.
const MaxMappingsPerEntry = 500

// MaxProfilesPerEntry bounds one contactProfiles inbox entry.
const MaxProfilesPerEntry = 500

// MaxDeliveryIDsPerEntry bounds one messageDelivery inbox entry.
const MaxDeliveryIDsPerEntry = 500

// InboxContractVersion versions the JSON payloads Go writes into the inbox.
const InboxContractVersion = 2

// MappingPair is one verified PN-to-LID correspondence of the account.
type MappingPair struct {
	PhoneID string `json:"phoneId"`
	LID     string `json:"lid"`
}

// ContactProfile is the username WhatsApp's history reports for one chat, keyed by the chat's LID.
type ContactProfile struct {
	ChatID   string `json:"chatId"`
	Username string `json:"username"`
}

var phoneIDPattern = regexp.MustCompile(`^[0-9]+@s\.whatsapp\.net$`)

type messageEnvelope struct {
	ContractVersion int             `json:"contractVersion"`
	Kind            string          `json:"kind"`
	Message         json.RawMessage `json:"message"`
	// History marks a message WhatsApp delivered as history on linking; absent means new.
	History bool `json:"history,omitempty"`
}
type mappingsEnvelope struct {
	ContractVersion int           `json:"contractVersion"`
	Kind            string        `json:"kind"`
	AccountID       string        `json:"accountId"`
	Mappings        []MappingPair `json:"mappings"`
}
type profilesEnvelope struct {
	ContractVersion int              `json:"contractVersion"`
	Kind            string           `json:"kind"`
	AccountID       string           `json:"accountId"`
	Profiles        []ContactProfile `json:"profiles"`
}

type deliveryEnvelope struct {
	ContractVersion    int      `json:"contractVersion"`
	Kind               string   `json:"kind"`
	AccountID          string   `json:"accountId"`
	ChatID             string   `json:"chatId"`
	WhatsAppMessageIDs []string `json:"whatsappMessageIds"`
}

// DeliveryPayloads encodes the messages the other party received as messageDelivery entries of at
// most 500 ids each.
func DeliveryPayloads(accountID, chatID string, ids []string) ([]string, error) {
	var out []string
	for start := 0; start < len(ids); start += MaxDeliveryIDsPerEntry {
		end := min(start+MaxDeliveryIDsPerEntry, len(ids))
		raw, err := json.Marshal(deliveryEnvelope{InboxContractVersion, "messageDelivery", accountID, chatID, ids[start:end]})
		if err != nil {
			return nil, err
		}
		out = append(out, string(raw))
	}
	return out, nil
}

// MessagePayload wraps the JSON the identity classifier produced: a public message when the chat
// LID is known, an unresolved message otherwise. history marks the messages of a history batch.
func MessagePayload(resolved, history bool, message json.RawMessage) (string, error) {
	kind := "unresolvedMessage"
	if resolved {
		kind = "message"
	}
	if len(message) == 0 || !json.Valid(message) {
		return "", malformed("inbox message missing")
	}
	raw, err := json.Marshal(messageEnvelope{InboxContractVersion, kind, message, history})
	if err != nil {
		return "", malformed("inbox message cannot be encoded")
	}
	return string(raw), nil
}

// MappingPayloads encodes pairs as identityMappings entries of at most 500 pairs each.
func MappingPayloads(accountID string, pairs []MappingPair) ([]string, error) {
	return mappingPayloads(accountID, pairs)
}

func mappingPayloads(accountID string, pairs []MappingPair) ([]string, error) {
	var out []string
	for start := 0; start < len(pairs); start += MaxMappingsPerEntry {
		end := min(start+MaxMappingsPerEntry, len(pairs))
		raw, err := json.Marshal(mappingsEnvelope{InboxContractVersion, "identityMappings", accountID, pairs[start:end]})
		if err != nil {
			return nil, err
		}
		out = append(out, string(raw))
	}
	return out, nil
}

// profilePayloads encodes profiles as contactProfiles entries of at most 500 profiles each.
func profilePayloads(accountID string, profiles []ContactProfile) ([]string, error) {
	var out []string
	for start := 0; start < len(profiles); start += MaxProfilesPerEntry {
		end := min(start+MaxProfilesPerEntry, len(profiles))
		raw, err := json.Marshal(profilesEnvelope{InboxContractVersion, "contactProfiles", accountID, profiles[start:end]})
		if err != nil {
			return nil, err
		}
		out = append(out, string(raw))
	}
	return out, nil
}

// ProfilePayloads encodes profiles as contactProfiles entries of at most 500 profiles each.
func ProfilePayloads(accountID string, profiles []ContactProfile) ([]string, error) {
	return profilePayloads(accountID, profiles)
}

// ValidProfile reports whether a profile is one TypeScript can store: a canonical LID and a username of 1 to 64
// bytes without whitespace, control characters or a leading «@».
func ValidProfile(chatID, username string) bool {
	if !normalization.ValidLID(chatID) || len(username) < 1 || len(username) > 64 || !utf8.ValidString(username) || strings.HasPrefix(username, "@") {
		return false
	}
	return !strings.ContainsFunc(username, func(r rune) bool { return unicode.IsSpace(r) || r == 0 })
}

// addProfile records a profile committed by this transaction; a later one for the same chat wins.
func (t *txn) addProfile(chatID, username string) {
	if !ValidProfile(chatID, username) {
		return
	}
	if t.profileIndex == nil {
		t.profileIndex = map[string]int{}
	}
	if at, ok := t.profileIndex[chatID]; ok {
		t.profiles[at].Username = username
		return
	}
	t.profileIndex[chatID] = len(t.profiles)
	t.profiles = append(t.profiles, ContactProfile{ChatID: chatID, Username: username})
}

// ValidPair reports whether a pair is one TypeScript can store.
func ValidPair(phone, lid string) bool {
	return phoneIDPattern.MatchString(phone) && normalization.ValidLID(lid)
}

// addMapping records a mapping committed by this transaction; a later one for the same phone wins.
func (t *txn) addMapping(phone, lid string) {
	if !ValidPair(phone, lid) {
		return
	}
	if t.mappingIndex == nil {
		t.mappingIndex = map[string]int{}
	}
	if at, ok := t.mappingIndex[phone]; ok {
		t.mappings[at].LID = lid
		return
	}
	t.mappingIndex[phone] = len(t.mappings)
	t.mappings = append(t.mappings, MappingPair{PhoneID: phone, LID: lid})
}

// inboxMeter is Go's view of the native inbox size. It has its own lock so that native can report a
// deletion (InboxBytesChanged) without ever waiting for the store.
type inboxMeter struct {
	mu      sync.Mutex
	bytes   int64
	changed chan struct{}
}

func (m *inboxMeter) set(bytes int64) {
	m.mu.Lock()
	m.bytes = bytes
	if m.changed != nil {
		close(m.changed)
	}
	m.changed = make(chan struct{})
	m.mu.Unlock()
}

// get returns the bytes and a channel closed by the next change.
func (m *inboxMeter) get() (int64, <-chan struct{}) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.changed == nil {
		m.changed = make(chan struct{})
	}
	return m.bytes, m.changed
}

// InboxBytesChanged records the inbox size native reports after deleting entries and wakes
// whoever waits for room. It only records and signals: it never blocks and never calls native.
func (s *Store) InboxBytesChanged(bytes int64) {
	if s != nil && bytes >= 0 {
		s.inbox.set(bytes)
	}
}

// InboxBytes is the last known size of the native inbox.
func (s *Store) InboxBytes() int64 {
	bytes, _ := s.inbox.get()
	return bytes
}

// ErrTooLarge ends a capacity wait that no amount of freed space can satisfy.
var ErrTooLarge = errors.New("entry exceeds the whole inbox")

// AwaitCapacity blocks, holding no lock, until an admission of the given size fits beside the
// inbox entries. It wakes on InboxBytesChanged, never by polling, and ends with ctx.
func (s *Store) AwaitCapacity(ctx context.Context, needed int64) error {
	for {
		used, changed := s.inbox.get()
		switch Decide(s.newRecoveryBytes, used, needed) {
		case Admit:
			return nil
		case Reject:
			return ErrTooLarge
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// StageInbox adds one entry to the open transaction (or commits it alone outside one).
func (s *Store) StageInbox(ctx context.Context, payload string) error {
	if payload == "" {
		return malformed("empty inbox payload")
	}
	return s.stage(ctx, func(t *txn) error {
		t.inbox = append(t.inbox, InboxInsert{Payload: payload})
		return nil
	})
}
