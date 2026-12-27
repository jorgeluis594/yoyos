package protocolstore

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/normalization"
	"yoyos-whatsapp/internal/protocolstate"
)

// HistoryNotificationState is the receive-builder decision for a decrypted history sync
// notification: it is kept durably, in the native history_capture table, until its batch is admitted.
const HistoryNotificationState = "historyNotification"

// HistoryNotificationType marks the replay metadata of a capture.
const HistoryNotificationType = "history-notification"

// CaptureLimit is the most captures one ReadHistoryCaptures returns.
const CaptureLimit = 16

type capturePayload struct {
	MessageInfoJSON string `json:"messageInfoJson"`
	PlaintextBase64 string `json:"plaintextBase64"`
}

// EncodeCapturePayload builds the payload native seals into history_capture.
func EncodeCapturePayload(messageInfoJSON string, plaintext []byte) (string, error) {
	raw, err := json.Marshal(capturePayload{messageInfoJSON, base64.StdEncoding.EncodeToString(plaintext)})
	if err != nil {
		return "", malformed("capture cannot be encoded")
	}
	return string(raw), nil
}

// DecodeCapture reads back the replay metadata and the decrypted notification of a capture.
func DecodeCapture(capture Capture) (messageInfoJSON string, plaintext []byte, err error) {
	var payload capturePayload
	if json.Unmarshal([]byte(capture.Payload), &payload) != nil || payload.MessageInfoJSON == "" {
		return "", nil, failure(StateInvalid, "invalid capture")
	}
	plaintext, err = base64.StdEncoding.DecodeString(payload.PlaintextBase64)
	if err != nil || len(plaintext) == 0 {
		return "", nil, failure(StateInvalid, "invalid capture plaintext")
	}
	return payload.MessageInfoJSON, plaintext, nil
}

// captureHistoryNotification runs inside the decryption transaction: the notification's
// plaintext is committed with the Signal state that consumed its ciphertext.
func (s *Store) captureHistoryNotification(ctx context.Context, captured CapturedReceive, plaintext []byte, hash [32]byte, serverTime time.Time) error {
	var metadata map[string]json.RawMessage
	if err := json.Unmarshal([]byte(captured.MessageInfoJSON), &metadata); err != nil {
		return failure(StateInvalid, "invalid captured metadata")
	}
	metadata["messageType"], _ = json.Marshal(HistoryNotificationType)
	info, err := json.Marshal(metadata)
	if err != nil {
		return failure(StateInvalid, "invalid notification metadata")
	}
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		return failure(StorageFailed, "capture ID generation failed")
	}
	payload, err := EncodeCapturePayload(string(info), plaintext)
	if err != nil {
		return err
	}
	insert := CaptureInsert{CaptureID: "wa-capture:v1:" + hex.EncodeToString(random[:]), AccountID: s.accountID, Payload: payload}
	if err := s.stage(ctx, func(t *txn) error {
		t.captureInserts = append(t.captureInserts, insert)
		return nil
	}); err != nil {
		return err
	}
	if err := s.putHistoryLink(ctx, serverTime); err != nil {
		return err
	}
	return s.putRetryHash(ctx, hash, serverTime)
}

// putHistoryLink records the server time of the session's first history notification, which
// WhatsApp sends right after accepting the QR. It is never replaced, and a fresh link has a fresh
// session without it.
func (s *Store) putHistoryLink(ctx context.Context, serverTime time.Time) error {
	if !normalization.ValidTimestamp(serverTime) {
		return nil
	}
	if _, found, err := s.LinkedAt(ctx); err != nil || found {
		return err
	}
	return s.put(ctx, "history-link", protocolstate.HistoryLink{Version: 1, LinkedAtSeconds: serverTime.Unix()})
}

// LinkedAt is the server second the session was linked at, when one is recorded.
func (s *Store) LinkedAt(ctx context.Context) (int64, bool, error) {
	v, found, err := s.get(ctx, "history-link")
	if err != nil || !found {
		return 0, false, err
	}
	return v.(*protocolstate.HistoryLink).LinkedAtSeconds, true, nil
}

// ReadHistoryCaptures returns up to limit captures in arrival order.
func (s *Store) ReadHistoryCaptures(limit int) ([]Capture, error) {
	if limit < 1 || limit > CaptureLimit {
		return nil, malformed("capture limit out of range")
	}
	request, _ := json.Marshal(struct {
		ContractVersion int `json:"contractVersion"`
		Limit           int `json:"limit"`
	}{ContractVersion, limit})
	raw, err := invoke(s.storage.ReadHistoryCaptures, string(request))
	if err != nil {
		return nil, failure(StorageFailed, "ReadHistoryCaptures invocation failed")
	}
	data, err := decodeResponse[capturesData](raw, payloadLimit(s.readRecoveryBytes), ContractVersion)
	if err != nil {
		return nil, err
	}
	if len(data.Captures) > limit {
		return nil, failure(StateInvalid, "too many captures")
	}
	seen := map[string]bool{}
	for _, capture := range data.Captures {
		account, e := types.ParseJID(capture.AccountID)
		if capture.CaptureID == "" || seen[capture.CaptureID] || e != nil || account.String() != capture.AccountID || account.Server != types.HiddenUserServer {
			return nil, failure(StateInvalid, "invalid capture row")
		}
		seen[capture.CaptureID] = true
	}
	return data.Captures, nil
}

// DeleteCaptures removes captures in one commit.
func (s *Store) DeleteCaptures(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	return s.stage(ctx, func(t *txn) error {
		t.captureDeletes = append(t.captureDeletes, ids...)
		return nil
	})
}

// ErrHistoryAdmitted reports that the batch was already published: nothing is written again.
var ErrHistoryAdmitted = errors.New("history batch already admitted")

// ErrHistoryContent wraps a refusal caused by the content of a batch: staging its protocol effects
// failed deterministically (an oversize key, an incomplete secret…). Staging runs on a disposable
// transaction, so nothing was published and the store is left untouched and usable.
var ErrHistoryContent = errors.New("history batch content refused by the store")

// ErrHistoryTooLarge wraps a batch whose effects would exceed the session or binding limits.
var ErrHistoryTooLarge = errors.New("history batch exceeds the session storage limits")

// HistoryBatch is everything one history sync publishes together.
type HistoryBatch struct {
	// Marker identifies the notification's batch; it is committed with the batch so that
	// a repeated admission after an interruption is recognized and never duplicates it.
	Marker [32]byte
	// Capture is the ID of the capture whose notification announced the batch; it is deleted in the same commit.
	Capture string
	// Stage applies the protocol effects of the batch (mappings, secrets, salts, settings)
	// with the stores of the context it receives; they publish with the inserts or not at all.
	Stage func(context.Context) error
	// Rollback undoes the in-memory side effects Stage may have had on its client when the batch
	// ends up not being published (a refusal after Stage, or a failed commit).
	Rollback func()
	Inserts  []InboxInsert
	// Profiles are the usernames the batch reports; they publish as contactProfiles entries with it.
	Profiles []ContactProfile
}

// AdmitHistoryBatch publishes protocol changes, every inbox insert, the batch marker and the
// deletion of its capture in one native commit, or none of them. A batch that cannot fit an
// empty inbox is refused as an oversize BufferFull; one that fits only after the app drains the
// inbox is refused as a waiting BufferFull. Neither refusal latches the store.
func (s *Store) AdmitHistoryBatch(ctx context.Context, batch HistoryBatch) (err error) {
	for _, insert := range batch.Inserts {
		if insert.Payload == "" {
			return malformed("invalid historical insert")
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped != nil {
		return s.stopped
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	marker := base64.StdEncoding.EncodeToString(batch.Marker[:])
	if _, done := s.records[recordID("retry-hash", mustKey("retry-hash", marker))]; done {
		return ErrHistoryAdmitted
	}
	// Cheap refusal first: the messages alone already tell whether the batch has to wait.
	if err := s.checkCapacity(batch.Inserts); err != nil {
		return err
	}
	t := &txn{owner: s, active: true, records: clone(s.records)}
	tctx := context.WithValue(ctx, txnKey{}, t)
	if batch.Stage != nil {
		defer func() {
			if err != nil && batch.Rollback != nil {
				batch.Rollback()
			}
		}()
		if err := batch.Stage(tctx); err != nil {
			// The transaction is disposable and Stage only stages in memory, so a failure is a
			// verdict on the batch (or the end of the context), never a storage fault.
			if ctxErr := ctx.Err(); ctxErr != nil {
				return ctxErr
			}
			return errors.Join(ErrHistoryContent, err)
		}
	}
	t.inbox = append(t.inbox, batch.Inserts...)
	for _, profile := range batch.Profiles {
		t.addProfile(profile.ChatID, profile.Username)
	}
	if batch.Capture != "" {
		t.captureDeletes = append(t.captureDeletes, batch.Capture)
	}
	if err := t.put("retry-hash", protocolstate.RetryHash{Version: 1, InsertTimeMS: time.Now().UnixMilli(), ServerTimeSeconds: time.Now().Unix()}, marker); err != nil {
		return errors.Join(ErrHistoryContent, err)
	}
	// The mappings Stage staged add entries of their own.
	inserts, err := t.inboxInserts(s.accountID)
	if err != nil {
		return errors.Join(ErrHistoryContent, err)
	}
	if err := s.checkCapacity(inserts); err != nil {
		return err
	}
	if err := s.checkCommitLimits(t, inserts); err != nil {
		return err
	}
	t.active = false
	return s.commit(t)
}

func mustKey(recordType string, parts ...string) string {
	key, _ := protocolstate.EncodeKey(recordType, parts...)
	return key
}

// RecoveryBudget is the byte limit entries are admitted against.
func (s *Store) RecoveryBudget() int64 { return s.newRecoveryBytes }

// HistoryAdmitted reports whether the batch with this marker was already published.
func (s *Store) HistoryAdmitted(marker [32]byte) (bool, error) {
	v, found, err := s.get(context.Background(), "retry-hash", base64.StdEncoding.EncodeToString(marker[:]))
	return found && v != nil, err
}

// checkCommitLimits refuses, without latching the store, the batches whose staged state commit
// would stop the generation for: a session over its record limit or a payload over the binding limit.
func (s *Store) checkCommitLimits(t *txn, inserts []InboxInsert) error {
	records := make([]protocolstate.Record, 0, len(t.records))
	for _, r := range t.records {
		records = append(records, r)
	}
	if _, err := protocolstate.Encode(records); err != nil {
		if errors.Is(err, protocolstate.ErrSessionTooLarge) {
			return errors.Join(ErrHistoryTooLarge, err)
		}
		return errors.Join(ErrHistoryContent, err)
	}
	if err := validatePrekeyRecords(t.records); err != nil {
		return errors.Join(ErrHistoryContent, err)
	}
	body, err := json.Marshal(s.applyRequest(t, inserts))
	if err != nil {
		return errors.Join(ErrHistoryContent, err)
	}
	if uint64(len(body)) > payloadLimit(s.newRecoveryBytes) {
		return errors.Join(ErrHistoryTooLarge, errors.New("binding payload too large"))
	}
	return nil
}

// HistoryMarker identifies the remote batch a notification announces for one account, independent
// of the message that carried it.
func HistoryMarker(account string, notification *waE2E.HistorySyncNotification) [32]byte {
	reduced := proto.Clone(notification).(*waE2E.HistorySyncNotification)
	if inline := reduced.GetInitialHistBootstrapInlinePayload(); inline != nil {
		digest := sha256.Sum256(inline)
		reduced.InitialHistBootstrapInlinePayload = digest[:]
	}
	raw, _ := proto.MarshalOptions{Deterministic: true}.Marshal(reduced)
	hash := sha256.New()
	hash.Write([]byte("wa-history-batch:v1\x00" + account + "\x00"))
	hash.Write(raw)
	var marker [32]byte
	copy(marker[:], hash.Sum(nil))
	return marker
}

// captureMarker is the batch marker a capture of this store's account protects, if it reads.
func (s *Store) captureMarker(capture Capture) (string, bool) {
	if capture.AccountID != s.accountID {
		return "", false
	}
	_, plaintext, err := DecodeCapture(capture)
	if err != nil {
		return "", false
	}
	var message waE2E.Message
	if proto.Unmarshal(plaintext, &message) != nil || message.GetProtocolMessage().GetHistorySyncNotification() == nil {
		return "", false
	}
	marker := HistoryMarker(s.accountID, message.GetProtocolMessage().GetHistorySyncNotification())
	return base64.StdEncoding.EncodeToString(marker[:]), true
}
