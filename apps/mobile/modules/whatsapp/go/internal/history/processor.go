package history

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"yoyos-whatsapp/internal/normalization"
	"yoyos-whatsapp/internal/protocolstore"
)

// Remote is the network side of a batch. Each method is one separately observable step:
// the download, the history receipt and the remote deletion are never bundled.
type Remote interface {
	// Fetch returns the decompressed protobuf, bounded while it is received and inflated.
	Fetch(context.Context, *waE2E.HistorySyncNotification) ([]byte, error)
	Parse(types.JID, *waWeb.WebMessageInfo) (*events.Message, error)
	// Stage applies the batch's protocol effects to the stores of the context.
	Stage(context.Context, *waHistorySync.HistorySync) error
	// Receipt sends the hist_sync receipt of the notification message.
	Receipt(context.Context, types.MessageID) error
	// Delete asks WhatsApp to remove the remote batch.
	Delete(context.Context, *waE2E.HistorySyncNotification) error
}

// Store is the account's protocol store.
type Store interface {
	AdmitHistoryBatch(context.Context, protocolstore.HistoryBatch) error
	HistoryAdmitted([32]byte) (bool, error)
	GetManyLIDsForPNs(context.Context, []types.JID) (map[types.JID]types.JID, error)
	// LinkedAt is the server second the session was linked at, when one is recorded.
	LinkedAt(context.Context) (int64, bool, error)
	CheckLIDMappings(context.Context, []store.LIDMapping) error
	RecoveryBudget() int64
	ReadHistoryCaptures(limit int) ([]protocolstore.Capture, error)
	DeleteCaptures(ctx context.Context, ids []string) error
	// AwaitCapacity blocks until an admission of the given size fits the inbox; it never polls.
	AwaitCapacity(ctx context.Context, needed int64) error
}

// Code is the public code of a rejected batch.
type Code string

const (
	CodeLimit      Code = "HISTORY_LIMIT_REACHED"
	CodeBufferFull Code = "RECOVERY_BUFFER_FULL"
	CodeInvalid    Code = "NATIVE_CALL_FAILED"
)

type Hooks struct {
	// Rejected reports a batch that was refused for good. The connection keeps running.
	Rejected func(Code)
	// Failure reports a local storage failure that must stop reception.
	Failure func(error)
}

// Processor admits captured history notifications, one batch at a time. The durable
// captures in native storage are its queue: nothing waits in memory but the batch in hand.
type Processor struct {
	account func() string
	env     func() Env
	limits  Limits
	remote  Remote
	store   Store
	hooks   Hooks

	run  sync.Mutex // one batch at a time, whoever asks
	wake chan struct{}
	owed []owedReceipt
}

func NewProcessor(account func() string, env func() Env, limits Limits, remote Remote, store Store, hooks Hooks) *Processor {
	return &Processor{account: account, env: env, limits: limits, remote: remote, store: store, hooks: hooks, wake: make(chan struct{}, 1)}
}

// Trigger asks for a pass without waiting; repeated triggers coalesce.
func (p *Processor) Trigger() {
	select {
	case p.wake <- struct{}{}:
	default:
	}
}

// Run serves triggers until ctx ends, which is when the connection generation is retired.
func (p *Processor) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-p.wake:
			_ = p.Drain(ctx)
		}
	}
}

// Drain processes the captured notifications of the account oldest first, stopping at the
// first one that could not finish: it stays captured and is retried by the next trigger.
// Captures left by another account are deleted first: they cannot be completed without that
// account's credentials.
func (p *Processor) Drain(ctx context.Context) error {
	p.run.Lock()
	defer p.run.Unlock()
	if err := p.settleOwed(ctx); err != nil {
		return err
	}
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		capture, found, err := p.next()
		if err != nil {
			p.fail(err)
			return err
		}
		if !found {
			return nil
		}
		if err := p.process(ctx, capture); err != nil {
			return err
		}
	}
}

// next returns the oldest capture of the account. Captures of other accounts met on the way are
// deleted in one commit; without a known account nothing is deleted, since a capture is never
// judged against an unlinked session.
func (p *Processor) next() (protocolstore.Capture, bool, error) {
	current := p.account()
	if current == "" {
		return protocolstore.Capture{}, false, nil
	}
	for {
		captures, err := p.store.ReadHistoryCaptures(protocolstore.CaptureLimit)
		if err != nil {
			return protocolstore.Capture{}, false, err
		}
		var foreign []string
		for _, capture := range captures {
			if capture.AccountID != current {
				foreign = append(foreign, capture.CaptureID)
			}
		}
		if len(foreign) > 0 {
			if err := p.store.DeleteCaptures(context.Background(), foreign); err != nil {
				return protocolstore.Capture{}, false, err
			}
			continue
		}
		if len(captures) == 0 {
			return protocolstore.Capture{}, false, nil
		}
		return captures[0], true, nil
	}
}

func (p *Processor) fail(err error) {
	if p.hooks.Failure != nil && !errors.Is(err, context.Canceled) {
		p.hooks.Failure(err)
	}
}

func (p *Processor) process(ctx context.Context, capture protocolstore.Capture) error {
	notification, id, sentAt, err := decodeCapture(capture)
	if err != nil {
		return p.reject(capture, CodeInvalid)
	}
	marker := markerOf(p.account(), notification)
	admitted, err := p.store.HistoryAdmitted(marker)
	if err != nil {
		p.fail(err)
		return err
	}
	if admitted {
		// A redelivered notification of a batch already published: nothing is written but the capture goes.
		if err := p.store.DeleteCaptures(ctx, []string{capture.CaptureID}); err != nil {
			p.fail(err)
			return err
		}
	} else {
		rejected, err := p.admit(ctx, capture, sentAt, notification, marker)
		if err != nil || rejected {
			return err
		}
	}
	if err := p.finish(ctx, notification, id); err != nil {
		p.owed = append(p.owed, owedReceipt{notification, id})
		return err
	}
	return nil
}

// owedReceipt is a batch that is already published whose receipt or remote deletion failed. The
// capture left with the batch, so the retry lives in memory only: if the process dies first, the
// remote batch simply stays unacknowledged and its marker stops it from being admitted twice.
type owedReceipt struct {
	notification *waE2E.HistorySyncNotification
	id           types.MessageID
}

func (p *Processor) settleOwed(ctx context.Context) error {
	for len(p.owed) > 0 {
		if err := p.finish(ctx, p.owed[0].notification, p.owed[0].id); err != nil {
			return err
		}
		p.owed = p.owed[1:]
	}
	return nil
}

// admit publishes the batch of a notification. rejected means the batch was refused for good
// and its capture retired; a non-nil error means it stays captured for a later attempt.
func (p *Processor) admit(ctx context.Context, capture protocolstore.Capture, sentAt int64, notification *waE2E.HistorySyncNotification, marker [32]byte) (rejected bool, err error) {
	history, prepared, err := p.build(ctx, sentAt, notification)
	if err != nil {
		if code, refused := classify(err); refused {
			return true, p.reject(capture, code)
		}
		if !isCancel(err) && !isNetwork(err) {
			p.fail(err)
		}
		return false, err
	}
	batch := protocolstore.HistoryBatch{
		Marker: marker, Capture: capture.CaptureID, Inserts: prepared.Inserts, Profiles: prepared.Profiles,
		Stage: func(ctx context.Context) error { return p.remote.Stage(ctx, history) },
		Rollback: func() {
			if r, ok := p.remote.(interface{ Rollback() }); ok {
				r.Rollback()
			}
		},
	}
	for {
		if err := ctx.Err(); err != nil {
			return false, err // a retired generation never admits late
		}
		err := p.store.AdmitHistoryBatch(ctx, batch)
		var typed *protocolstore.Error
		switch {
		case err == nil:
			return false, nil
		case errors.Is(err, protocolstore.ErrHistoryAdmitted):
			return false, p.store.DeleteCaptures(ctx, []string{capture.CaptureID})
		case errors.As(err, &typed) && typed.Code == protocolstore.BufferFull && typed.Oversize:
			return true, p.reject(capture, CodeBufferFull)
		case errors.As(err, &typed) && typed.Code == protocolstore.BufferFull:
			if err := p.store.AwaitCapacity(ctx, typed.Needed); err != nil {
				return false, err
			}
		case errors.Is(err, protocolstore.ErrHistoryTooLarge):
			return true, p.reject(capture, CodeLimit)
		case errors.Is(err, protocolstore.ErrHistoryContent):
			return true, p.reject(capture, CodeInvalid)
		case isCancel(err):
			return false, err
		default:
			p.fail(err)
			return false, err
		}
	}
}

// historyWindowSeconds is how far before the link moment the history reaches: 30 days, inclusive.
const historyWindowSeconds = 30 * 86_400

// oldestAdmitted is the first second a message of the batch may have been sent in. It counts from
// the link moment of the session; a capture made before that was recorded, whose own server time is
// therefore earlier, counts from its own.
func (p *Processor) oldestAdmitted(ctx context.Context, sentAt int64) (int64, error) {
	linkedAt, found, err := p.store.LinkedAt(ctx)
	if err != nil {
		return 0, err
	}
	if normalization.ValidTimestamp(time.Unix(sentAt, 0)) && (!found || sentAt < linkedAt) {
		linkedAt, found = sentAt, true
	}
	if !found {
		return 0, errors.Join(ErrInvalid, errors.New("batch without a link moment"))
	}
	return linkedAt - historyWindowSeconds, nil
}

// build downloads, parses and prepares one batch; the raw bytes are released before it returns.
func (p *Processor) build(ctx context.Context, sentAt int64, notification *waE2E.HistorySyncNotification) (*waHistorySync.HistorySync, Prepared, error) {
	oldest, err := p.oldestAdmitted(ctx, sentAt)
	if err != nil {
		return nil, Prepared{}, err
	}
	raw, err := p.remote.Fetch(ctx, notification)
	if err != nil {
		return nil, Prepared{}, err
	}
	history, err := Decode(raw, p.limits, oldest)
	raw = nil
	if err != nil {
		return nil, Prepared{}, err
	}
	env := p.env()
	env.Parse = p.remote.Parse
	env.Stored = p.store.GetManyLIDsForPNs
	env.CheckMappings = p.store.CheckLIDMappings
	env.Budget = p.store.RecoveryBudget()
	prepared, err := Prepare(ctx, history, env)
	return history, prepared, err
}

// finish runs after the batch is durable: receipt, then remote deletion. The receipt and the
// deletion are the steps that give up the remote source, so neither may run before publication;
// a failure of either leaves the capture already deleted by the batch's commit, and the marker keeps
// a redelivered notification from admitting the batch twice. The capture went with the batch, so a
// retry of the receipt happens through the redelivery of the notification (already processed).
func (p *Processor) finish(ctx context.Context, notification *waE2E.HistorySyncNotification, id types.MessageID) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := p.remote.Receipt(ctx, id); err != nil {
		return err
	}
	_ = p.remote.Delete(ctx, notification) // best effort: the batch is already local
	return nil
}

// reject drops the capture of a batch that can never be admitted. No receipt and no deletion
// are sent: the remote batch is left as it was and is not retried by this process.
func (p *Processor) reject(capture protocolstore.Capture, code Code) error {
	if err := p.store.DeleteCaptures(context.Background(), []string{capture.CaptureID}); err != nil {
		p.fail(err)
		return err
	}
	if p.hooks.Rejected != nil {
		p.hooks.Rejected(code)
	}
	return nil
}

func classify(err error) (Code, bool) {
	var typed *protocolstore.Error
	switch {
	case errors.As(err, &typed) && typed.Code == protocolstore.BufferFull && typed.Oversize:
		return CodeBufferFull, true
	case errors.Is(err, ErrLimit):
		return CodeLimit, true
	case errors.Is(err, ErrInvalid), errors.Is(err, ErrUnavailable):
		return CodeInvalid, true
	}
	return "", false
}

func isCancel(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}

// isNetwork is true for errors that neither storage nor content caused; they only delay.
func isNetwork(err error) bool {
	var typed *protocolstore.Error
	return !errors.As(err, &typed) && !errors.Is(err, store.ErrLocalStorage)
}

// decodeCapture reads the notification, the message ID and the server time back from a captured
// notification.
func decodeCapture(capture protocolstore.Capture) (*waE2E.HistorySyncNotification, types.MessageID, int64, error) {
	infoJSON, plaintext, err := protocolstore.DecodeCapture(capture)
	if err != nil {
		return nil, "", 0, ErrInvalid
	}
	var head struct {
		ID               string `json:"id"`
		TimestampSeconds int64  `json:"timestampSeconds"`
	}
	if json.Unmarshal([]byte(infoJSON), &head) != nil || head.ID == "" {
		return nil, "", 0, ErrInvalid
	}
	var message waE2E.Message
	if proto.Unmarshal(plaintext, &message) != nil {
		return nil, "", 0, ErrInvalid
	}
	notification := message.GetProtocolMessage().GetHistorySyncNotification()
	if notification == nil {
		return nil, "", 0, ErrInvalid
	}
	return notification, types.MessageID(head.ID), head.TimestampSeconds, nil
}

// markerOf identifies the batch a notification points at, independent of the message that
// carried it: the same remote batch announced again is recognized as already admitted.
func markerOf(account string, notification *waE2E.HistorySyncNotification) [32]byte {
	return protocolstore.HistoryMarker(account, notification)
}
