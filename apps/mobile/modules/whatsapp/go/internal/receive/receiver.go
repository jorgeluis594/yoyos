// Package receive connects the patched whatsmeow receive path to durable admission and
// normalization.
//
// Order for one live message:
//
//	PreDecrypt captures the encrypted children
//	  -> DoDecryptionTxn: Signal changes + inbox entry (or capture) in one native commit
//	  -> handler success, which is the permission to acknowledge the protocol.
//
// The acknowledgement no longer waits for the app: the inbox entry is durable once the commit
// returns, and TypeScript drains it whenever JavaScript runs.
package receive

import (
	"context"
	"encoding/json"
	"errors"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"yoyos-whatsapp/internal/history"
	"yoyos-whatsapp/internal/identity"
	"yoyos-whatsapp/internal/protocolstore"
)

// Hooks translate receive-side faults into connection decisions.
type Hooks struct {
	// Capacity pauses reception for an admission of the given size and resumes it when the entry
	// would fit.
	Capacity func(needed int64)
	// Oversize stops reception: no amount of freed space admits the entry.
	Oversize func()
	// LocalFailure stops reception for a local persistence failure.
	LocalFailure func(error)
	// HistoryRejected reports a history batch refused for good (HISTORY_LIMIT_REACHED,
	// RECOVERY_BUFFER_FULL or an invalid batch). Reception continues.
	HistoryRejected func(history.Code)
}

type Receiver struct {
	device    *store.Device
	hooks     Hooks
	processor protocolstore.RecoveryProcessor
	history   *history.Processor
}

func New(device *store.Device, hooks Hooks) *Receiver {
	return &Receiver{device: device, hooks: hooks}
}

// SetProcessor supplies the client that replays protocol effects of recovered content.
func (r *Receiver) SetProcessor(processor protocolstore.RecoveryProcessor) { r.processor = processor }

// EnableHistory attaches the history processor, built over the account's store and the network
// side of this connection. Without it, notifications are still captured durably and wait.
func (r *Receiver) EnableHistory(remote history.Remote, protocol history.Store, limits history.Limits) {
	r.history = history.NewProcessor(r.account, r.historyEnv, limits, remote, protocol, history.Hooks{
		Rejected: r.hooks.HistoryRejected,
		Failure: func(err error) {
			if r.hooks.LocalFailure != nil {
				r.hooks.LocalFailure(err)
			}
		},
	})
}

func (r *Receiver) historyEnv() history.Env {
	env := history.Env{Account: r.account(), OwnAlt: r.device.LID}
	if r.device.ID != nil { // absent until the first link completes; no batch can arrive before then
		env.Own = r.device.ID.ToNonAD()
	}
	return env
}

// RunHistory serves the history processor until ctx, the connection generation, ends.
func (r *Receiver) RunHistory(ctx context.Context) {
	if r.history != nil {
		r.history.Trigger() // captured notifications of an earlier life are resumed
		r.history.Run(ctx)
	}
}

// Connected is called when the connection is established: captures left by an interruption resume.
func (r *Receiver) Connected() {
	if r.history != nil {
		r.history.Trigger()
	}
}

func (r *Receiver) account() string {
	if r.device == nil || r.device.LID.IsEmpty() {
		return ""
	}
	return r.device.LID.ToNonAD().String()
}

// PreDecrypt copies every encrypted child before Signal state advances.
func (r *Receiver) PreDecrypt(ctx context.Context, info *types.MessageInfo, node *waBinary.Node) (context.Context, error) {
	if r.processor == nil {
		return nil, errors.New("receive processor missing")
	}
	return protocolstore.CaptureReceive(ctx, r.account(), info, node, r.build, r.processor)
}

// build runs inside the decryption transaction and must not touch the store.
func (r *Receiver) build(captured protocolstore.CapturedReceive, child protocolstore.CapturedChild, plaintext []byte) (string, json.RawMessage, error) {
	if child.Format != "v2" {
		return string(identity.Excluded), nil, nil
	}
	info, err := protocolstore.ParseReceiveInfo(captured)
	if err != nil {
		return "", nil, err
	}
	state, message, err := identity.Classify(info, child.Format, plaintext, r.device.ID.ToNonAD(), r.device.LID, nil)
	return string(state), message, err
}

// Handle is the protocol handler: true allows the acknowledgement. A message whose decryption
// transaction committed is already durable in the inbox (or in history_capture), so there is
// nothing to wait for. A message whose commit failed never reaches the handler. A delivery receipt
// is stored here, so it is acknowledged only after its commit.
func (r *Receiver) Handle(ctx context.Context, event any) bool {
	if receipt, ok := event.(*events.Receipt); ok {
		return r.delivered(ctx, receipt)
	}
	message, ok := event.(*events.Message)
	if !ok {
		return true
	}
	if r.history != nil && message.Info.IsFromMe && message.RawMessage.GetProtocolMessage().GetHistorySyncNotification() != nil {
		// The notification is durable: that, and not the batch, is what the acknowledgement
		// needs. The hist_sync receipt and the remote deletion follow the batch's admission.
		r.history.Trigger()
	}
	return true
}

// Finished classifies the end of a receive so capacity and storage faults stop the right thing.
func (r *Receiver) Finished(_ context.Context, _ *types.MessageInfo, err error) {
	if err == nil {
		return
	}
	var typed *protocolstore.Error
	if errors.As(err, &typed) && typed.Code == protocolstore.BufferFull {
		if typed.Oversize {
			callAsync(r.hooks.Oversize)
			return
		}
		// The hook pauses first and then waits for room; stopping the client waits for the
		// handler queue this goroutine is still draining, so it runs off it.
		if needed := typed.Needed; r.hooks.Capacity != nil {
			go r.hooks.Capacity(needed)
		}
		return
	}
	if errors.Is(err, store.ErrLocalStorage) && r.hooks.LocalFailure != nil {
		go r.hooks.LocalFailure(err)
	}
}

// callAsync runs a connection decision off the receive goroutine.
func callAsync(fn func()) {
	if fn != nil {
		go fn()
	}
}
