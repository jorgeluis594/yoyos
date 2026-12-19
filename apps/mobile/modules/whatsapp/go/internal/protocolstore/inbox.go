package protocolstore

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"sync"

	"yoyos-whatsapp/internal/normalization"
)

// MaxMappingsPerEntry bounds one identityMappings inbox entry.
const MaxMappingsPerEntry = 500

// InboxContractVersion versions the JSON payloads Go writes into the inbox.
const InboxContractVersion = 2

// MappingPair is one verified PN-to-LID correspondence of the account.
type MappingPair struct {
	PhoneID string `json:"phoneId"`
	LID     string `json:"lid"`
}

var phoneIDPattern = regexp.MustCompile(`^[0-9]+@s\.whatsapp\.net$`)

type messageEnvelope struct {
	ContractVersion int             `json:"contractVersion"`
	Kind            string          `json:"kind"`
	Message         json.RawMessage `json:"message"`
}
type mappingsEnvelope struct {
	ContractVersion int           `json:"contractVersion"`
	Kind            string        `json:"kind"`
	AccountID       string        `json:"accountId"`
	Mappings        []MappingPair `json:"mappings"`
}

// MessagePayload wraps the JSON the identity classifier produced: a public message when the chat
// LID is known, an unresolved message otherwise.
func MessagePayload(resolved bool, message json.RawMessage) (string, error) {
	kind := "unresolvedMessage"
	if resolved {
		kind = "message"
	}
	if len(message) == 0 || !json.Valid(message) {
		return "", malformed("inbox message missing")
	}
	raw, err := json.Marshal(messageEnvelope{InboxContractVersion, kind, message})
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
