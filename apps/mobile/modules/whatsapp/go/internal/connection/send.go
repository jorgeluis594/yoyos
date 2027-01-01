package connection

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

// SendKind is what is known about one attempt to hand a message to WhatsApp.
type SendKind string

const (
	Accepted    SendKind = "accepted"
	NotSent     SendKind = "not_sent"    // the message frame was never handed to the socket
	Refused     SendKind = "refused"     // WhatsApp answered with an error code
	Unconfirmed SendKind = "unconfirmed" // the frame was handed over and no answer is known
)

// SendOutcome is the classification of one attempt. Timestamp is Unix milliseconds, zero when
// WhatsApp's answer brought no usable time.
type SendOutcome struct {
	Kind      SendKind
	Timestamp int64
	Code      int
}

// TextMessage is a validated text to one individual chat, with the identity the caller created.
type TextMessage struct {
	AccountID, ChatID, MessageID, Text string
}

// TextTransport is implemented by transports that can send over their connection.
type TextTransport interface {
	// Account is the connected account's LID, without a device part.
	Account() string
	// SendText hands the message to the session once; ctx ends at the time limit or with the generation.
	SendText(ctx context.Context, message TextMessage) SendOutcome
}

// SendText leases the connected generation and sends one text. Without one, or with another
// account connected, the message certainly did not leave.
func (c *Controller) SendText(message TextMessage, timeout time.Duration) SendOutcome {
	c.mu.Lock()
	var transport TextTransport
	var generation context.Context
	if c.state == Connected && c.requested && !c.paused && c.logout == nil && c.runCtx != nil {
		transport, _ = c.transport.(TextTransport)
		generation = c.runCtx
	}
	c.mu.Unlock()
	if transport == nil || transport.Account() != message.AccountID {
		return SendOutcome{Kind: NotSent}
	}
	ctx, cancel := context.WithTimeout(generation, timeout)
	defer cancel()
	sentMessages.remember(message)
	return transport.SendText(ctx, message)
}

// RememberedSends is how many sent messages can be encrypted again for a buyer's device that asks.
const RememberedSends = 256

type sentKey struct{ account, chat, id string }

// sentMessages outlives connection attempts: a retry request can arrive after a reconnection. It
// does not survive the process.
var sentMessages = &sentList{texts: map[sentKey]string{}}

type sentList struct {
	mu    sync.Mutex
	texts map[sentKey]string
	order []sentKey
	next  int
}

func (l *sentList) remember(message TextMessage) {
	key := sentKey{message.AccountID, message.ChatID, message.MessageID}
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, known := l.texts[key]; !known {
		if len(l.order) < RememberedSends {
			l.order = append(l.order, key)
		} else {
			delete(l.texts, l.order[l.next])
			l.order[l.next] = key
			l.next = (l.next + 1) % RememberedSends
		}
	}
	l.texts[key] = message.Text
}

func (l *sentList) find(account, chat, id string) (string, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	text, ok := l.texts[sentKey{account, chat, id}]
	return text, ok
}

func (l *sentList) clear() {
	l.mu.Lock()
	defer l.mu.Unlock()
	clear(l.texts)
	l.order, l.next = nil, 0
}

// ForgetSentMessages empties the list on logout.
func ForgetSentMessages() { sentMessages.clear() }

// messageForRetry answers the pinned client when a buyer's device asks for a message again.
func messageForRetry(device *store.Device) func(types.JID, types.JID, types.MessageID) *waE2E.Message {
	return func(_, to types.JID, id types.MessageID) *waE2E.Message {
		if device == nil || device.LID.IsEmpty() {
			return nil
		}
		chat := to.ToNonAD()
		if chat.Server == types.DefaultUserServer && device.LIDs != nil {
			lid, err := device.LIDs.GetLIDForPN(context.Background(), chat)
			if err != nil {
				return nil
			}
			chat = lid.ToNonAD()
		}
		text, found := sentMessages.find(device.LID.ToNonAD().String(), chat.String(), string(id))
		if !found {
			return nil
		}
		return &waE2E.Message{Conversation: proto.String(text)}
	}
}

func (t *whatsmeowTransport) Account() string {
	if t.client.Store.LID.IsEmpty() {
		return ""
	}
	return t.client.Store.LID.ToNonAD().String()
}

// PhoneNumber is the own number of the linked device, from the identity WhatsApp gave it on linking.
func (t *whatsmeowTransport) PhoneNumber() string {
	id := t.client.Store.ID
	if id == nil || id.Server != types.DefaultUserServer || id.User == "" {
		return ""
	}
	return "+" + id.User
}

// SendText sends one Conversation with the given id. The patched client runs the hook just before
// it hands the message's frame to the socket; that mark alone tells «did not leave» from a doubt.
func (t *whatsmeowTransport) SendText(ctx context.Context, message TextMessage) (outcome SendOutcome) {
	chat, err := types.ParseJID(message.ChatID)
	if err != nil {
		return SendOutcome{Kind: NotSent}
	}
	var handedOver atomic.Bool
	ctx = whatsmeow.WithMessageFrameHook(ctx, func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		handedOver.Store(true)
		return nil
	})
	unanswered := func() SendOutcome {
		if handedOver.Load() {
			return SendOutcome{Kind: Unconfirmed}
		}
		return SendOutcome{Kind: NotSent}
	}
	defer func() {
		if recover() != nil {
			outcome = unanswered()
		}
	}()
	response, err := t.client.SendMessage(ctx, chat, &waE2E.Message{Conversation: proto.String(message.Text)}, whatsmeow.SendRequestExtra{ID: message.MessageID})
	switch {
	case errors.Is(err, whatsmeow.ErrServerReturnedError):
		return SendOutcome{Kind: Refused, Code: response.ErrorCode}
	case err != nil:
		return unanswered()
	case response.Timestamp.Unix() > 0:
		return SendOutcome{Kind: Accepted, Timestamp: response.Timestamp.UnixMilli()}
	}
	return SendOutcome{Kind: Accepted}
}
