package receive

import (
	"context"
	"errors"
	"strings"
	"sync"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"yoyos-whatsapp/internal/normalization"
	"yoyos-whatsapp/internal/protocolstore"
)

// rememberedDeliveries bounds the ids this process knows it already stored: delivered, read and
// played receipts repeat them.
const rememberedDeliveries = 4096

var storedDeliveries = &deliverySet{seen: map[deliveryKey]bool{}}

type deliveryKey struct{ account, chat, id string }

type deliverySet struct {
	mu    sync.Mutex
	seen  map[deliveryKey]bool
	order []deliveryKey
	next  int
}

func (s *deliverySet) unseen(account, chat string, ids []string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []string
	for _, id := range ids {
		if !s.seen[deliveryKey{account, chat, id}] {
			out = append(out, id)
		}
	}
	return out
}

func (s *deliverySet) add(account, chat string, ids []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, id := range ids {
		key := deliveryKey{account, chat, id}
		if s.seen[key] {
			continue
		}
		if len(s.order) < rememberedDeliveries {
			s.order = append(s.order, key)
		} else {
			delete(s.seen, s.order[s.next])
			s.order[s.next] = key
			s.next = (s.next + 1) % rememberedDeliveries
		}
		s.seen[key] = true
	}
}

type inboxStager interface {
	StageInbox(context.Context, string) error
}

// delivered stores the signal that the other party of a chat received messages of this kind of
// client (their ids carry its prefix). Receipts of the seller's own devices, of groups and retry
// requests are ignored.
func (r *Receiver) delivered(ctx context.Context, receipt *events.Receipt) bool {
	switch receipt.Type {
	case types.ReceiptTypeDelivered, types.ReceiptTypeRead, types.ReceiptTypePlayed:
	default:
		return true
	}
	if receipt.IsFromMe || receipt.IsGroup {
		return true
	}
	var ids []string
	for _, id := range receipt.MessageIDs {
		if strings.HasPrefix(string(id), whatsmeow.WebMessageIDPrefix) {
			ids = append(ids, string(id))
		}
	}
	account := r.account()
	if len(ids) == 0 || account == "" {
		return true
	}
	chat, err := r.receiptChat(ctx, receipt)
	if err != nil {
		r.receiptFailed(err)
		return false
	}
	if !normalization.ValidLID(chat) {
		return true
	}
	fresh := storedDeliveries.unseen(account, chat, ids)
	if len(fresh) == 0 {
		return true
	}
	inbox, ok := r.device.Sessions.(inboxStager)
	if !ok {
		return false
	}
	payloads, err := protocolstore.DeliveryPayloads(account, chat, fresh)
	if err != nil {
		return false
	}
	for _, payload := range payloads {
		if err := inbox.StageInbox(ctx, payload); err != nil {
			r.receiptFailed(err)
			return false
		}
	}
	storedDeliveries.add(account, chat, fresh)
	return true
}

// receiptChat is the chat's LID; a receipt addressed by phone number is resolved by its alternate
// address or by the stored mapping. Empty when it cannot be known.
func (r *Receiver) receiptChat(ctx context.Context, receipt *events.Receipt) (string, error) {
	chat := receipt.Chat.ToNonAD()
	if chat.Server == types.DefaultUserServer {
		switch {
		case receipt.SenderAlt.Server == types.HiddenUserServer:
			chat = receipt.SenderAlt.ToNonAD()
		case r.device.LIDs != nil:
			lid, err := r.device.LIDs.GetLIDForPN(ctx, chat)
			if err != nil {
				return "", err
			}
			chat = lid.ToNonAD()
		}
	}
	if chat.Server != types.HiddenUserServer {
		return "", nil
	}
	return chat.String(), nil
}

// receiptFailed stops reception for a storage fault. A full inbox only leaves the receipt
// unacknowledged: the signal is evidence, not content.
func (r *Receiver) receiptFailed(err error) {
	var typed *protocolstore.Error
	if errors.As(err, &typed) && typed.Code == protocolstore.BufferFull {
		return
	}
	if errors.Is(err, store.ErrLocalStorage) && r.hooks.LocalFailure != nil {
		go r.hooks.LocalFailure(err)
	}
}
