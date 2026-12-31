package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"sync"

	"go.mau.fi/whatsmeow/store"
	"yoyos-whatsapp/internal/connection"
	"yoyos-whatsapp/internal/history"
	"yoyos-whatsapp/internal/protocolstore"
	"yoyos-whatsapp/internal/receive"
)

// ConnectionEvents is implemented by the platform module; only versioned JSON crosses gomobile.
type ConnectionEvents interface{ OnConnectionEvent(value string) }
type connectionEnvelope struct {
	ContractVersion int    `json:"contractVersion"`
	Event           string `json:"event"`
	Payload         any    `json:"payload"`
}
type ConnectionSession struct {
	controller *connection.Controller
	mu         sync.Mutex
	store      *protocolstore.Store
	device     *store.Device
	firstLink  firstLink
	ctx        context.Context // ends when the session closes; capacity waits stop with it
	cancel     context.CancelFunc
	reopen     func() (*protocolstore.Store, *store.Device, error)
	images     *ImageSession
}

// firstLink is the container of a device that is not paired yet; it hands out the store pairing creates.
type firstLink interface {
	LinkedStore() *protocolstore.Store
}
type ConnectionOpenResult struct {
	Session *ConnectionSession
	Code    string
}

// OpenConnection opens a session that receives messages: each one is committed with its Signal
// changes into the native inbox and acknowledged right after.
func OpenConnection(storage ProtocolStorage, sink ConnectionEvents, generationID, accountID string, readRecoveryBytes, newRecoveryBytes int64) *ConnectionOpenResult {
	if storage == nil || sink == nil {
		return &ConnectionOpenResult{Code: "INVALID_INPUT"}
	}
	var device *store.Device
	var protocol *protocolstore.Store
	var err error
	if accountID == "" {
		device, err = protocolstore.NewFirstLinkDevice(storage, generationID, readRecoveryBytes, newRecoveryBytes)
	} else {
		protocol, err = protocolstore.Open(storage, generationID, accountID, readRecoveryBytes, newRecoveryBytes)
		if err == nil {
			device, err = protocol.RestoreDevice(context.Background())
		}
		if err == nil && device == nil {
			return &ConnectionOpenResult{Code: "SESSION_STATE_INVALID"}
		}
	}
	if err != nil {
		return &ConnectionOpenResult{Code: publicCode(err)}
	}
	session := &ConnectionSession{store: protocol, device: device}
	session.ctx, session.cancel = context.WithCancel(context.Background())
	if protocol == nil {
		session.firstLink, _ = device.Container.(firstLink)
	}
	session.reopen = func() (*protocolstore.Store, *store.Device, error) {
		account := accountID
		if account == "" {
			session.mu.Lock()
			current := session.device
			session.mu.Unlock()
			if current == nil || current.LID.IsEmpty() {
				return nil, nil, errors.New("account unknown")
			}
			account = current.LID.ToNonAD().String()
		}
		reopened, err := protocolstore.Open(storage, generationID, account, readRecoveryBytes, newRecoveryBytes)
		if err != nil {
			return nil, nil, err
		}
		restored, err := reopened.RestoreDevice(context.Background())
		if err == nil && restored == nil {
			err = errors.New("device missing")
		}
		return reopened, restored, err
	}
	var failedCallback sync.Once
	session.controller = connection.New(session.newTransport, func(event connection.Event) {
		raw, _ := json.Marshal(connectionEvent(event))
		defer func() {
			if recover() != nil {
				failedCallback.Do(func() { session.controller.FailLocal(connection.ConsumerUnavailable) })
			}
		}()
		sink.OnConnectionEvent(string(raw))
	}, nil)
	session.controller.SetUnlinkTransport(session.newUnlinkTransport)
	session.controller.Prepare(accountID != "")
	return &ConnectionOpenResult{Session: session}
}

// newTransport builds one connection attempt. After a capacity stop the store is
// latched, so the attempt starts again from the last confirmed revision.
func (s *ConnectionSession) newTransport() (connection.Transport, error) {
	s.mu.Lock()
	rebuild := s.stoppedLocked() == "RECOVERY_BUFFER_FULL" && s.reopen != nil
	s.mu.Unlock()
	if rebuild {
		// Reading native state happens outside every lock.
		reopened, device, err := s.reopen()
		if err != nil {
			return nil, err
		}
		s.mu.Lock()
		s.store, s.device = reopened, device
		s.mu.Unlock()
	}
	s.mu.Lock()
	device := s.device
	s.mu.Unlock()
	stopReason := func() connection.Code { return connection.Code(s.StopReason()) }
	receiver := receive.New(device, receive.Hooks{
		Capacity:     s.pauseUntilRoom,
		Oversize:     func() { s.controller.FailLocal(connection.RecoveryBufferFull) },
		LocalFailure: func(err error) { s.controller.FailLocal(connection.Code(publicCode(err))) },
		// A refused history batch is reported and the connection keeps receiving: the
		// notification was acknowledged once it was durable, and nothing retries the batch.
		HistoryRejected: func(code history.Code) { s.controller.Notify(connection.Code(code)) },
	})
	return connection.NewWhatsmeowTransport(device, stopReason, receiver), nil
}

// newUnlinkTransport builds a client that connects only to unlink: it decrypts and acknowledges
// nothing (see connection.NewUnlinkTransport).
func (s *ConnectionSession) newUnlinkTransport() (connection.Transport, error) {
	s.mu.Lock()
	device := s.device
	s.mu.Unlock()
	if device == nil {
		return nil, errors.New("device unknown")
	}
	return connection.NewUnlinkTransport(device, func() connection.Code { return connection.Code(s.StopReason()) }), nil
}

// pauseUntilRoom pauses reception for an admission that did not fit and resumes it once the app
// has deleted enough inbox entries. Pausing comes first: room freed in between would otherwise ask
// to resume a connection that is not paused yet and be lost.
func (s *ConnectionSession) pauseUntilRoom(needed int64) {
	s.controller.PauseForCapacity()
	protocol, _ := s.accountStore()
	if protocol == nil {
		return
	}
	if err := protocol.AwaitCapacity(s.ctx, needed); err == nil {
		s.controller.ResumeCapacity()
	}
}

// accountStore is the protocol store that holds this account's state: the opened one, or the one
// pairing created. It never reads device.Container, which pairing reassigns.
func (s *ConnectionSession) accountStore() (*protocolstore.Store, *store.Device) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.store == nil && s.firstLink != nil {
		return s.firstLink.LinkedStore(), s.device
	}
	return s.store, s.device
}

// InboxBytesChanged is called by native after it deleted inbox entries: it only records the new
// size and wakes a reception or a history batch that waits for room.
func (s *ConnectionSession) InboxBytesChanged(inboxBytes int64) {
	if s == nil {
		return
	}
	if protocol, _ := s.accountStore(); protocol != nil {
		protocol.InboxBytesChanged(inboxBytes)
	}
}

func connectionEvent(event connection.Event) any {
	if event.Error != "" {
		code := string(event.Error)
		if event.Error == connection.ConsumerUnavailable {
			code = "NATIVE_CALL_FAILED"
		}
		return connectionEnvelope{1, "error", struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		}{code, "WhatsApp connection failed"}}
	}
	if event.QR != "" {
		return connectionEnvelope{1, "qr", struct {
			Value     string `json:"value"`
			ExpiresAt int64  `json:"expiresAt"`
		}{event.QR, event.ExpiresAt}}
	}
	return connectionEnvelope{1, "connectionChanged", struct {
		State       connection.State `json:"state"`
		AccountID   string           `json:"accountId,omitempty"`
		PhoneNumber string           `json:"phoneNumber,omitempty"`
	}{event.State, event.AccountID, event.PhoneNumber}}
}
func publicCode(err error) string {
	var typed *protocolstore.Error
	if errors.As(err, &typed) {
		switch typed.Code {
		case protocolstore.StateInvalid:
			return "SESSION_STATE_INVALID"
		case protocolstore.StorageFailed, protocolstore.UncertainCommit, protocolstore.SessionRevisionMismatch, protocolstore.StaleGeneration:
			return "SESSION_STORAGE_FAILED"
		case protocolstore.SessionFull:
			return "SESSION_STORAGE_LIMIT_REACHED"
		case protocolstore.BufferFull:
			return "RECOVERY_BUFFER_FULL"
		case protocolstore.InvalidRequest:
			return "INVALID_INPUT"
		}
	}
	return "NATIVE_CALL_FAILED"
}
func (s *ConnectionSession) Connect() string {
	if s == nil || s.controller == nil {
		return "NOT_INITIALIZED"
	}
	return publicConnectCode(s.controller.Connect())
}

// publicConnectCode keeps connect() inside the public error codes; the local consumer
// fault is reported like the same fault in connectionEvent.
func publicConnectCode(code connection.Code) string {
	if code == connection.ConsumerUnavailable {
		return "NATIVE_CALL_FAILED"
	}
	return string(code)
}
func (s *ConnectionSession) Disconnect() {
	if s != nil && s.controller != nil {
		s.controller.Disconnect()
	}
}

// Suspend ends the live connection when the app leaves the screen and remembers that one was
// requested. Pending entries, the stored session and downloaded images are untouched; a QR, a
// connection result or a download that arrives late is discarded. There is no reception while
// suspended and nothing wakes the app: only Resume, called when the app runs again, reconnects.
func (s *ConnectionSession) Suspend() {
	if s != nil && s.controller != nil {
		s.controller.Suspend()
	}
}

// Resume starts one new attempt after Suspend, with fresh deadlines. It returns "" when there was
// nothing to resume or the attempt started, and a public code when the session can no longer connect.
func (s *ConnectionSession) Resume() string {
	if s == nil || s.controller == nil {
		return "NOT_INITIALIZED"
	}
	return publicConnectCode(s.controller.Resume())
}

// Logout stops reception and generation and asks WhatsApp to unlink within 15 seconds. It returns
// "" only when the remote unlink was confirmed and "REMOTE_LOGOUT_UNCONFIRMED" when it was not.
// A repeat after a finished logout is a local success that certifies nothing remote. Native
// retires the session and its key afterwards. Inbox entries and history captures stay: the app
// drains the entries, and the next session deletes captures of another account.
func (s *ConnectionSession) Logout() string {
	if s == nil || s.controller == nil {
		return "NOT_INITIALIZED"
	}
	result := s.controller.Logout(func() error { return nil })
	connection.ForgetSentMessages()
	switch {
	case result.Err != nil:
		return publicCode(result.Err)
	case !result.Confirmed && !result.Repeat:
		return "REMOTE_LOGOUT_UNCONFIRMED"
	}
	return ""
}

// MarkRevoked tells a session reopened only to log out that the server already revoked it, so
// no connection is made to unlink it. It changes no state and publishes nothing.
func (s *ConnectionSession) MarkRevoked() {
	if s != nil && s.controller != nil {
		s.controller.MarkRevoked()
	}
}

func (s *ConnectionSession) Close() bool {
	if s != nil {
		s.detachImages()
	}
	if s != nil && s.cancel != nil {
		s.cancel()
	}
	if s != nil && s.controller != nil {
		return s.controller.Close()
	}
	return false
}
func (s *ConnectionSession) State() string {
	if s == nil || s.controller == nil {
		return string(connection.Disconnected)
	}
	return string(s.controller.State())
}

// ConnectedAccount is the LID of the connected account, or "" while not connected.
func (s *ConnectionSession) ConnectedAccount() string {
	if s == nil || s.controller == nil {
		return ""
	}
	return s.controller.ConnectedAccount()
}

// ConnectedPhoneNumber is the own number of the connected device, or "" while not connected or unknown.
func (s *ConnectionSession) ConnectedPhoneNumber() string {
	if s == nil || s.controller == nil {
		return ""
	}
	return s.controller.ConnectedPhoneNumber()
}
func (s *ConnectionSession) CanUpdateOptions() bool {
	return s != nil && s.controller != nil && s.controller.CanUpdateOptions()
}

func (s *ConnectionSession) CurrentQR() string {
	if s == nil || s.controller == nil {
		return ""
	}
	event, valid := s.controller.CurrentQR()
	if !valid {
		return ""
	}
	raw, _ := json.Marshal(struct {
		Value     string `json:"value"`
		ExpiresAt int64  `json:"expiresAt"`
	}{event.QR, event.ExpiresAt})
	return string(raw)
}
func (s *ConnectionSession) RetiredSession() {
	if s != nil && s.controller != nil {
		s.controller.RetiredSession()
	}
}
func (s *ConnectionSession) StopReason() string {
	if s == nil {
		return ""
	}
	s.mu.Lock()
	device, protocol := s.device, s.store
	s.mu.Unlock()
	return stopReason(device, protocol)
}

// stoppedLocked is StopReason for callers that already hold s.mu.
func (s *ConnectionSession) stoppedLocked() string { return stopReason(s.device, s.store) }

func stopReason(device *store.Device, protocol *protocolstore.Store) string {
	if source, ok := device.Container.(interface{ StopReason() error }); ok {
		if err := source.StopReason(); err != nil {
			return publicCode(err)
		}
	}
	if protocol == nil {
		protocol, _ = device.Container.(*protocolstore.Store)
	}
	if protocol == nil {
		return ""
	}
	if err := protocol.StopReason(); err != nil {
		return publicCode(err)
	}
	return ""
}
