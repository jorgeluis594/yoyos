package protocolstore

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"sort"
	"strconv"
	"sync"

	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"yoyos-whatsapp/internal/protocolstate"
)

// Storage is the synchronous native writer boundary. Success means durable publication.
type Storage interface {
	ReadState(string) (string, error)
	ApplyChanges(string) (string, error)
	ReadHistoryCaptures(string) (string, error)
}

type Code string

const (
	InvalidRequest          Code = "INVALID_REQUEST"
	StaleGeneration         Code = "STALE_GENERATION"
	SessionRevisionMismatch Code = "SESSION_REVISION_MISMATCH"
	BufferFull              Code = "BUFFER_FULL"
	SessionFull             Code = "SESSION_FULL"
	StorageFailed           Code = "STORAGE_FAILED"
	StateInvalid            Code = "STATE_INVALID"
	UncertainCommit         Code = "UNCERTAIN_COMMIT"
	RecoveryContextMissing  Code = "RECOVERY_CONTEXT_MISSING"
	OutgoingUnsupported     Code = "OUTGOING_UNSUPPORTED"
	NativeLogoutRequired    Code = "NATIVE_LOGOUT_REQUIRED"
)

type Error struct {
	Code    Code
	Message string
	native  bool
	// Needed and Oversize qualify BufferFull: Oversize means the entry cannot fit even
	// in an empty buffer, so freeing other pending entries will not admit it.
	Needed   int64
	Oversize bool
}

func (e *Error) Error() string                { return string(e.Code) + ": " + e.Message }
func (e *Error) Unwrap() error                { return store.ErrLocalStorage }
func failure(code Code, message string) error { return &Error{Code: code, Message: message} }

// The binding's JSON shapes are fixed here; native must independently validate all inputs.
type Change struct {
	Operation   string `json:"operation"`
	RecordType  string `json:"recordType"`
	RecordKey   string `json:"recordKey"`
	ValueBase64 string `json:"valueBase64,omitempty"`
}

// ContractVersion is the version of the Go-to-native storage contract of reads and commits.
// BeginFreshSession keeps version 1: it does not change.
const ContractVersion = 2

// InboxInsert is one entry for the native inbox. Native stores the payload sealed and never parses it.
type InboxInsert struct {
	Payload string `json:"payload"`
}

// CaptureInsert is a decrypted history notification Go needs later; it never reaches TypeScript.
type CaptureInsert struct {
	CaptureID string `json:"captureId"`
	AccountID string `json:"accountId"`
	Payload   string `json:"payload"`
}

// Capture is a stored CaptureInsert read back.
type Capture = CaptureInsert

type ApplyRequest struct {
	ContractVersion         int             `json:"contractVersion"`
	GenerationID            string          `json:"generationId"`
	AccountID               string          `json:"accountId"`
	ExpectedSessionRevision string          `json:"expectedSessionRevision"`
	ProtocolChanges         []Change        `json:"protocolChanges"`
	InboxInserts            []InboxInsert   `json:"inboxInserts"`
	CaptureInserts          []CaptureInsert `json:"captureInserts"`
	CaptureDeletes          []string        `json:"captureDeletes"`
}
type readData struct {
	Revision        string   `json:"revision"`
	SessionRevision string   `json:"sessionRevision"`
	Session         *session `json:"session"`
	InboxBytes      int64    `json:"inboxBytes"`
}
type session struct {
	AccountID             string                 `json:"accountId"`
	ProtocolSchemaVersion int                    `json:"protocolSchemaVersion"`
	Records               []protocolstate.Record `json:"records"`
}

// applied is the answer of BeginFreshSession.
type applied struct {
	Revision        string `json:"revision"`
	SessionRevision string `json:"sessionRevision"`
}

// appliedInbox is the answer of ApplyChanges: Go's view of the inbox size comes from here.
type appliedInbox struct {
	Revision        string `json:"revision"`
	SessionRevision string `json:"sessionRevision"`
	InboxBytes      int64  `json:"inboxBytes"`
}
type capturesData struct {
	Captures []Capture `json:"captures"`
}
type response[T any] struct {
	ContractVersion int  `json:"contractVersion"`
	Success         bool `json:"success"`
	Data            *T   `json:"data,omitempty"`
	Error           *struct {
		Code    Code   `json:"code"`
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

// SessionBytes already includes value Base64; inbox payloads travel as JSON strings, which escaping
// can enlarge, so the allowance doubles the inbox limit. The remaining bytes cover binding metadata.
const bindingOverheadBytes = 8244 + 4096

func payloadLimit(recoveryBytes int64) uint64 {
	return uint64(protocolstate.MaxSessionBytes) + 2*uint64(recoveryBytes) + bindingOverheadBytes
}

func decodeResponse[T any](raw string, limit uint64, version int) (*T, error) {
	if uint64(len(raw)) > limit {
		return nil, failure(StateInvalid, "binding response too large")
	}
	if err := rejectDuplicateMembers([]byte(raw)); err != nil {
		return nil, failure(StateInvalid, "duplicate binding member")
	}
	var top map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &top); err != nil {
		return nil, failure(StateInvalid, "invalid binding response")
	}
	var out response[T]
	d := json.NewDecoder(bytes.NewReader([]byte(raw)))
	d.DisallowUnknownFields()
	if err := d.Decode(&out); err != nil {
		return nil, failure(StateInvalid, "invalid binding response")
	}
	if _, err := d.Token(); err != io.EOF {
		return nil, failure(StateInvalid, "trailing binding response")
	}
	if out.ContractVersion != version {
		return nil, failure(StateInvalid, "unexpected contract version")
	}
	if out.Success {
		if out.Data == nil || out.Error != nil {
			return nil, failure(StateInvalid, "incoherent success")
		}
		if err := requireKeyMap(top, "contractVersion", "success", "data"); err != nil {
			return nil, err
		}
		switch any(*out.Data).(type) {
		case readData:
			if err := requireKeys(top["data"], "revision", "sessionRevision", "session", "inboxBytes"); err != nil {
				return nil, err
			}
		case applied:
			if err := requireKeys(top["data"], "revision", "sessionRevision"); err != nil {
				return nil, err
			}
		case appliedInbox:
			if err := requireKeys(top["data"], "revision", "sessionRevision", "inboxBytes"); err != nil {
				return nil, err
			}
		case capturesData:
			if err := requireKeys(top["data"], "captures"); err != nil {
				return nil, err
			}
		}
		return out.Data, nil
	}
	if out.Data != nil || out.Error == nil || out.Error.Message == "" {
		return nil, failure(StateInvalid, "incoherent error")
	}
	if err := requireKeyMap(top, "contractVersion", "success", "error"); err != nil {
		return nil, err
	}
	if err := requireKeys(top["error"], "code", "message"); err != nil {
		return nil, err
	}
	switch out.Error.Code {
	case InvalidRequest, StaleGeneration, SessionRevisionMismatch, BufferFull, SessionFull, StorageFailed, StateInvalid:
		return nil, &Error{Code: out.Error.Code, Message: out.Error.Message, native: true}
	default:
		return nil, failure(StateInvalid, "unknown storage error code")
	}
}
func requireKeys(raw json.RawMessage, keys ...string) error {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		return failure(StateInvalid, "wrong binding members")
	}
	return requireKeyMap(m, keys...)
}
func requireKeyMap(m map[string]json.RawMessage, keys ...string) error {
	if len(m) != len(keys) {
		return failure(StateInvalid, "wrong binding members")
	}
	for _, key := range keys {
		if _, ok := m[key]; !ok {
			return failure(StateInvalid, "missing binding member")
		}
	}
	return nil
}
func rejectDuplicateMembers(raw []byte) error {
	d := json.NewDecoder(bytes.NewReader(raw))
	if err := walkMembers(d, 0); err != nil {
		return err
	}
	if _, err := d.Token(); err != io.EOF {
		return failure(StateInvalid, "trailing JSON")
	}
	return nil
}
func walkMembers(d *json.Decoder, depth int) error {
	if depth > 64 {
		return failure(StateInvalid, "JSON too deep")
	}
	tok, err := d.Token()
	if err != nil {
		return err
	}
	delim, ok := tok.(json.Delim)
	if !ok {
		return nil
	}
	switch delim {
	case '{':
		seen := map[string]bool{}
		for d.More() {
			key, err := d.Token()
			if err != nil {
				return err
			}
			name, ok := key.(string)
			if !ok || seen[name] {
				return failure(StateInvalid, "duplicate JSON member")
			}
			seen[name] = true
			if err = walkMembers(d, depth+1); err != nil {
				return err
			}
		}
		_, err = d.Token()
		return err
	case '[':
		for d.More() {
			if err = walkMembers(d, depth+1); err != nil {
				return err
			}
		}
		_, err = d.Token()
		return err
	default:
		return failure(StateInvalid, "invalid JSON delimiter")
	}
}
func decimal(s string) (uint64, error) {
	n, e := strconv.ParseUint(s, 10, 64)
	if e != nil || strconv.FormatUint(n, 10) != s {
		return 0, failure(StateInvalid, "invalid revision")
	}
	return n, nil
}
func invoke(fn func(string) (string, error), request string) (raw string, err error) {
	defer func() {
		if recover() != nil {
			err = failure(StorageFailed, "native callback panicked")
		}
	}()
	return fn(request)
}

type Store struct {
	storage                             Storage
	generationID, accountID             string
	readRecoveryBytes, newRecoveryBytes int64
	sessions                            sync.Mutex // taken before mu; see LockSessions
	mu                                  sync.Mutex
	revision, sessionRevision           uint64
	records                             map[string]protocolstate.Record
	stopped                             error
	readbackErr                         error
	inbox                               inboxMeter
}
type txn struct {
	owner          *Store
	active         bool
	err            error
	records        map[string]protocolstate.Record
	changes        []Change
	inbox          []InboxInsert
	mappings       []MappingPair
	mappingIndex   map[string]int
	profiles       []ContactProfile
	profileIndex   map[string]int
	captureInserts []CaptureInsert
	captureDeletes []string
	afterCommit    []func()
}
type txnKey struct{}

func Open(storage Storage, generationID, accountID string, readRecoveryBytes, newRecoveryBytes int64) (*Store, error) {
	if storage == nil || generationID == "" || accountID == "" || readRecoveryBytes < 1 || newRecoveryBytes < 1 || readRecoveryBytes > 9007199254740991 || newRecoveryBytes > 9007199254740991 || readRecoveryBytes < newRecoveryBytes {
		return nil, failure(InvalidRequest, "storage, generation and account required")
	}
	account, err := types.ParseJID(accountID)
	if err != nil || account.String() != accountID || account.Server != types.HiddenUserServer || account.Device != 0 || account.RawAgent != 0 || account.User == "" {
		return nil, failure(InvalidRequest, "account ID must be canonical non-device LID")
	}
	s := &Store{storage: storage, generationID: generationID, accountID: accountID, readRecoveryBytes: readRecoveryBytes, newRecoveryBytes: newRecoveryBytes}
	s.inbox.changed = make(chan struct{})
	if err := s.read(); err != nil {
		return nil, err
	}
	return s, nil
}
func (s *Store) read() error {
	raw, err := invoke(s.storage.ReadState, `{"contractVersion":2}`)
	if err != nil {
		return failure(StorageFailed, "ReadState invocation failed")
	}
	data, err := decodeResponse[readData](raw, payloadLimit(0)+uint64(s.readRecoveryBytes), ContractVersion)
	if err != nil {
		return err
	}
	rev, err := decimal(data.Revision)
	if err != nil {
		return err
	}
	sr, err := decimal(data.SessionRevision)
	if err != nil {
		return err
	}
	if sr > rev || data.InboxBytes < 0 {
		return failure(StateInvalid, "incoherent read state")
	}
	records := map[string]protocolstate.Record{}
	if data.Session != nil {
		if sr == 0 || data.Session.AccountID != s.accountID || data.Session.ProtocolSchemaVersion != 1 || data.Session.Records == nil {
			return failure(StateInvalid, "wrong session account or schema")
		}
		blob, e := protocolstate.Encode(data.Session.Records)
		if e != nil {
			return failure(StateInvalid, "invalid session records")
		}
		checked, e := protocolstate.Decode(blob)
		if e != nil {
			return failure(StateInvalid, "invalid session records")
		}
		for _, r := range checked {
			records[recordID(r.RecordType, r.RecordKey)] = r
		}
	} else if sr != 0 {
		return failure(StateInvalid, "missing session at nonzero revision")
	}
	if err := validatePrekeyRecords(records); err != nil {
		return err
	}
	deviceKey, _ := protocolstate.EncodeKey("device")
	if r, ok := records[recordID("device", deviceKey)]; ok {
		b, _ := base64.StdEncoding.DecodeString(r.ValueBase64)
		v, err := protocolstate.DecodeValue("device", b)
		if err != nil {
			return err
		}
		lid, err := types.ParseJID(v.(*protocolstate.Device).LID)
		if err != nil || lid.ToNonAD().String() != s.accountID {
			return failure(StateInvalid, "stored device account mismatch")
		}
	}
	s.revision, s.sessionRevision, s.records = rev, sr, records
	s.inbox.set(data.InboxBytes)
	return nil
}
func (s *Store) StopReason() error    { s.mu.Lock(); defer s.mu.Unlock(); return s.stopped }
func (s *Store) ReadbackError() error { s.mu.Lock(); defer s.mu.Unlock(); return s.readbackErr }
func (s *Store) RereadConfirmed() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped == nil {
		return failure(InvalidRequest, "readback requires stopped generation")
	}
	// A stopped generation remains stopped even if readback succeeds.
	s.readbackErr = s.read()
	return s.readbackErr
}
func recordID(t, k string) string { return t + "\x00" + k }
func clone(in map[string]protocolstate.Record) map[string]protocolstate.Record {
	out := make(map[string]protocolstate.Record, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}
func (s *Store) stage(ctx context.Context, mutate func(*txn) error) error {
	if t, ok := ctx.Value(txnKey{}).(*txn); ok {
		if t.owner != s || !t.active {
			return failure(InvalidRequest, "foreign transaction")
		}
		if t.err != nil {
			return t.err
		}
		t.err = storageError(mutate(t))
		return t.err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped != nil {
		return s.stopped
	}
	t := &txn{owner: s, active: true, records: clone(s.records)}
	if err := storageError(mutate(t)); err != nil {
		s.stopped = err
		return err
	}
	return s.commit(t)
}

// LockSessions serializes every writer of an encryption session: sends, retry answers, session
// moves and decryption. It is taken before the store's own lock, it is not reentrant, and nobody
// waits for the network while holding it.
func (s *Store) LockSessions() (unlock func()) {
	s.sessions.Lock()
	return s.sessions.Unlock
}

// AccountID is the canonical LID this store reads and writes.
func (s *Store) AccountID() string { return s.accountID }

func (t *txn) empty() bool {
	return len(t.changes) == 0 && len(t.inbox) == 0 && len(t.mappings) == 0 && len(t.profiles) == 0 && len(t.captureInserts) == 0 && len(t.captureDeletes) == 0
}

// inboxInserts is every entry the transaction adds to the inbox: the entries staged by the receive
// path and one identityMappings entry per 500 new mappings and one contactProfiles entry per 500 profiles.
func (t *txn) inboxInserts(accountID string) ([]InboxInsert, error) {
	mappings, err := mappingPayloads(accountID, t.mappings)
	if err != nil {
		return nil, err
	}
	profiles, err := profilePayloads(accountID, t.profiles)
	if err != nil {
		return nil, err
	}
	inserts := make([]InboxInsert, 0, len(mappings)+len(profiles)+len(t.inbox))
	for _, payload := range append(mappings, profiles...) {
		inserts = append(inserts, InboxInsert{Payload: payload})
	}
	return append(inserts, t.inbox...), nil
}

// checkCapacity decides the inbox byte budget for what this transaction adds. A full inbox is a
// BufferFull that pauses reception; an entry that cannot fit even an empty inbox is Oversize.
func (s *Store) checkCapacity(inserts []InboxInsert) error {
	if len(inserts) == 0 {
		return nil
	}
	sizes := make([]int64, len(inserts))
	var total int64
	for i, insert := range inserts {
		sizes[i] = EntrySize(insert.Payload)
		total += sizes[i]
	}
	used, _ := s.inbox.get()
	switch Decide(s.newRecoveryBytes, used, sizes...) {
	case Wait:
		return &Error{Code: BufferFull, Message: "inbox is full", Needed: total}
	case Reject:
		return &Error{Code: BufferFull, Message: "entries exceed the inbox", Needed: total, Oversize: true}
	}
	return nil
}

func (s *Store) commit(t *txn) error {
	if t.empty() {
		return nil
	}
	if s.revision == ^uint64(0) || (len(t.changes) > 0 && s.sessionRevision == ^uint64(0)) {
		return failure(SessionFull, "revision exhausted")
	}
	inserts, err := t.inboxInserts(s.accountID)
	if err != nil {
		s.stopped = failure(StateInvalid, "invalid inbox entry")
		return s.stopped
	}
	if err := s.checkCapacity(inserts); err != nil {
		return err
	}
	records := make([]protocolstate.Record, 0, len(t.records))
	for _, r := range t.records {
		records = append(records, r)
	}
	if _, err := protocolstate.Encode(records); err != nil {
		if errors.Is(err, protocolstate.ErrSessionTooLarge) {
			s.stopped = failure(SessionFull, "session record limit reached")
		} else {
			s.stopped = failure(StateInvalid, "invalid staged session records")
		}
		return s.stopped
	}
	if err := validatePrekeyRecords(t.records); err != nil {
		s.stopped = storageError(err)
		return s.stopped
	}
	request := s.applyRequest(t, inserts)
	body, err := json.Marshal(request)
	if err != nil {
		return err
	}
	if uint64(len(body)) > payloadLimit(s.newRecoveryBytes) {
		s.stopped = failure(SessionFull, "binding request too large")
		return s.stopped
	}
	raw, callErr := invoke(s.storage.ApplyChanges, string(body))
	if callErr != nil {
		s.stopped = failure(UncertainCommit, "ApplyChanges invocation failed; readback required")
		s.records = nil
		s.readbackErr = s.read()
		return s.stopped
	}
	result, err := decodeResponse[appliedInbox](raw, payloadLimit(s.newRecoveryBytes), ContractVersion)
	if err != nil {
		var e *Error
		if errors.As(err, &e) && e.native {
			s.stopped = err
			if e.Code == StorageFailed || e.Code == StateInvalid || e.Code == StaleGeneration || e.Code == SessionRevisionMismatch {
				s.records = nil
				s.readbackErr = s.read()
			}
			return err
		}
		s.stopped = failure(UncertainCommit, "invalid ApplyChanges response; readback required")
		s.records = nil
		s.readbackErr = s.read()
		return s.stopped
	}
	rev, e1 := decimal(result.Revision)
	sr, e2 := decimal(result.SessionRevision)
	expectedSR := s.sessionRevision
	if len(t.changes) > 0 {
		expectedSR = rev
	}
	if e1 != nil || e2 != nil || rev <= s.revision || sr != expectedSR || result.InboxBytes < 0 {
		s.stopped = failure(UncertainCommit, "incoherent ApplyChanges revisions; readback required")
		s.records = nil
		s.readbackErr = s.read()
		return s.stopped
	}
	s.records = t.records
	s.revision = rev
	s.sessionRevision = sr
	s.inbox.set(result.InboxBytes)
	for _, fn := range t.afterCommit {
		fn()
	}
	return nil
}

// applyRequest is the binding payload of a staged transaction.
func (s *Store) applyRequest(t *txn, inserts []InboxInsert) ApplyRequest {
	request := ApplyRequest{ContractVersion, s.generationID, s.accountID, strconv.FormatUint(s.sessionRevision, 10), t.changes, inserts, t.captureInserts, t.captureDeletes}
	if request.ProtocolChanges == nil {
		request.ProtocolChanges = []Change{}
	}
	if request.InboxInserts == nil {
		request.InboxInserts = []InboxInsert{}
	}
	if request.CaptureInserts == nil {
		request.CaptureInserts = []CaptureInsert{}
	}
	if request.CaptureDeletes == nil {
		request.CaptureDeletes = []string{}
	}
	return request
}

func (s *Store) get(ctx context.Context, recordType string, parts ...string) (any, bool, error) {
	key, err := protocolstate.EncodeKey(recordType, parts...)
	if err != nil {
		return nil, false, err
	}
	if t, ok := ctx.Value(txnKey{}).(*txn); ok {
		if t.owner != s || !t.active {
			return nil, false, failure(InvalidRequest, "foreign transaction")
		}
		r, exists := t.records[recordID(recordType, key)]
		if !exists {
			return nil, false, nil
		}
		b, _ := base64.StdEncoding.DecodeString(r.ValueBase64)
		v, e := protocolstate.DecodeValue(recordType, b)
		return v, true, e
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped != nil {
		return nil, false, s.stopped
	}
	r, exists := s.records[recordID(recordType, key)]
	if !exists {
		return nil, false, nil
	}
	b, _ := base64.StdEncoding.DecodeString(r.ValueBase64)
	v, e := protocolstate.DecodeValue(recordType, b)
	return v, true, e
}
func (s *Store) put(ctx context.Context, recordType string, value any, parts ...string) error {
	return s.stage(ctx, func(t *txn) error { return t.put(recordType, value, parts...) })
}
func (t *txn) put(recordType string, value any, parts ...string) error {
	key, err := protocolstate.EncodeKey(recordType, parts...)
	if err != nil {
		return err
	}
	b, err := protocolstate.EncodeValue(recordType, value)
	if err != nil {
		return err
	}
	r := protocolstate.Record{RecordType: recordType, RecordKey: key, ValueBase64: base64.StdEncoding.EncodeToString(b)}
	t.records[recordID(recordType, key)] = r
	t.changes = append(t.changes, Change{Operation: "put", RecordType: recordType, RecordKey: key, ValueBase64: r.ValueBase64})
	return nil
}
func (s *Store) del(ctx context.Context, recordType string, parts ...string) error {
	return s.stage(ctx, func(t *txn) error { return t.del(recordType, parts...) })
}
func (t *txn) del(recordType string, parts ...string) error {
	key, err := protocolstate.EncodeKey(recordType, parts...)
	if err != nil {
		return err
	}
	if _, exists := t.records[recordID(recordType, key)]; !exists {
		return nil
	}
	delete(t.records, recordID(recordType, key))
	t.changes = append(t.changes, Change{Operation: "delete", RecordType: recordType, RecordKey: key})
	return nil
}
func (t *txn) value(recordType string, parts ...string) (any, bool, error) {
	key, err := protocolstate.EncodeKey(recordType, parts...)
	if err != nil {
		return nil, false, err
	}
	r, ok := t.records[recordID(recordType, key)]
	if !ok {
		return nil, false, nil
	}
	b, _ := base64.StdEncoding.DecodeString(r.ValueBase64)
	v, err := protocolstate.DecodeValue(recordType, b)
	return v, true, err
}
func (s *Store) scan(ctx context.Context, recordType string) ([]protocolstate.Record, error) {
	if t, ok := ctx.Value(txnKey{}).(*txn); ok {
		if t.owner != s || !t.active {
			return nil, failure(InvalidRequest, "foreign transaction")
		}
		return scanMap(t.records, recordType), nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped != nil {
		return nil, s.stopped
	}
	return scanMap(s.records, recordType), nil
}
func scanMap(m map[string]protocolstate.Record, typ string) []protocolstate.Record {
	out := []protocolstate.Record{}
	for _, r := range m {
		if r.RecordType == typ {
			out = append(out, r)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].RecordKey < out[j].RecordKey })
	return out
}
func (s *Store) DoDecryptionTxn(ctx context.Context, fn func(context.Context) error) (err error) {
	if ctx.Value(txnKey{}) != nil {
		return failure(InvalidRequest, "nested transaction")
	}
	defer s.LockSessions()()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped != nil {
		return s.stopped
	}
	t := &txn{owner: s, active: true, records: clone(s.records)}
	defer func() {
		t.active = false
		if recover() != nil {
			err = failure(StorageFailed, "decryption transaction panicked")
		}
		if err != nil && s.stopped == nil {
			var local *Error
			if errors.As(err, &local) {
				s.stopped = err
			}
		}
	}()
	if err := fn(context.WithValue(ctx, txnKey{}, t)); err != nil {
		var full *Error
		if errors.As(err, &full) && full.Code == BufferFull {
			// Nothing was published; keep the capacity cause so the controller pauses
			// instead of reporting a storage failure. The generation is still rebuilt.
			return err
		}
		if !t.empty() {
			return failure(StorageFailed, "decryption aborted after staged changes; rebuild client")
		}
		return err
	}
	if t.err != nil {
		return t.err
	}
	t.active = false
	return s.commit(t)
}
func binary(data []byte) protocolstate.Binary {
	return protocolstate.Binary{Version: 1, Data: append([]byte(nil), data...)}
}
func binaryKey(b []byte) string    { return base64.StdEncoding.EncodeToString(b) }
func malformed(msg string) error   { return failure(InvalidRequest, msg) }
func unsupported(msg string) error { return failure(RecoveryContextMissing, msg) }
func storageError(err error) error {
	if err == nil {
		return nil
	}
	var typed *Error
	if errors.As(err, &typed) {
		return err
	}
	return failure(StateInvalid, "invalid protocol state change")
}
