package bridge

import (
	"context"
	"errors"
	"testing"

	"yoyos-whatsapp/internal/connection"
	"yoyos-whatsapp/internal/protocolstate"
	"yoyos-whatsapp/internal/protocolstore"
)

// pairedSession opens a first-link session whose pairing is stored, with one inbox entry and one
// history capture already in the native container.
func pairedSession(t *testing.T) (*ConnectionSession, *linkStorage) {
	t.Helper()
	native := &linkStorage{records: map[string]protocolstate.Record{}}
	opened := OpenConnection(native, connectionSink{}, "gen", "", 10<<20, 10<<20)
	if opened.Code != "" {
		t.Fatal(opened.Code)
	}
	t.Cleanup(func() { opened.Session.Close() })
	opened.Session.controller.SetUnlinkTransport(func() (connection.Transport, error) { return &offlineUnlink{}, nil })
	device := pairedDevice(opened.Session.device)
	if err := device.Container.PutDevice(context.Background(), device); err != nil {
		t.Fatal(err)
	}
	native.mu.Lock()
	native.inbox = append(native.inbox, `{"contractVersion":2,"kind":"message"}`)
	native.captures = append(native.captures, protocolstore.Capture{CaptureID: "wa-capture:v1:aa", AccountID: "999@lid", Payload: "{}"})
	native.mu.Unlock()
	return opened.Session, native
}

// IT-INI-07: a session that never connected can log out; the remote unlink cannot be verified,
// and the stopped session refuses a new link until native retires it and opens another.
func TestITINI07LogoutFromPartialInitializationIsUnconfirmedAndBlocksRelink(t *testing.T) {
	session, _ := pairedSession(t)
	if code := session.Logout(); code != "REMOTE_LOGOUT_UNCONFIRMED" {
		t.Fatalf("logout returned %q", code)
	}
	if code := session.Connect(); code != "SESSION_STATE_INVALID" {
		t.Fatalf("connect after logout returned %q", code)
	}
	if session.State() != "disconnected" {
		t.Fatal(session.State())
	}
}

// IT-OUT-05: a repeat is a local success and does not claim a remote result.
func TestITOUT05RepeatedLogoutIsLocalSuccess(t *testing.T) {
	session, _ := pairedSession(t)
	first, second := session.Logout(), session.Logout()
	if first != "REMOTE_LOGOUT_UNCONFIRMED" || second != "" {
		t.Fatalf("%q %q", first, second)
	}
	if code := (*ConnectionSession)(nil).Logout(); code != "NOT_INITIALIZED" {
		t.Fatal(code)
	}
}

// Logout writes nothing to the inbox or the captures: they belong to native until it deletes them.
func TestLogoutLeavesInboxAndCapturesUntouched(t *testing.T) {
	session, native := pairedSession(t)
	native.mu.Lock()
	applies := native.applies
	native.mu.Unlock()
	if code := session.Logout(); code != "REMOTE_LOGOUT_UNCONFIRMED" {
		t.Fatal(code)
	}
	native.mu.Lock()
	defer native.mu.Unlock()
	if native.applies != applies || len(native.inbox) != 1 || len(native.captures) != 1 {
		t.Fatalf("logout wrote: applies %d inbox %d captures %d", native.applies, len(native.inbox), len(native.captures))
	}
}

// offlineUnlink stands for a connection that cannot reach WhatsApp: tests never use the network.
type offlineUnlink struct {
	asked   int
	confirm bool
}

func (o *offlineUnlink) Run(ctx context.Context, _ chan<- connection.TransportEvent) error {
	<-ctx.Done()
	return ctx.Err()
}
func (o *offlineUnlink) Stop() {}
func (o *offlineUnlink) Logout(context.Context) error {
	o.asked++
	if o.confirm {
		return nil
	}
	return errors.New("offline")
}

// M2: with no live socket the unlink is still requested, through a connection made for it.
func TestM2LogoutWithoutLiveSocketRequestsUnlinkThroughOwnConnection(t *testing.T) {
	session, _ := pairedSession(t)
	unlink := &offlineUnlink{confirm: true}
	session.controller.SetUnlinkTransport(func() (connection.Transport, error) { return unlink, nil })
	if code := session.Logout(); code != "" || unlink.asked != 1 {
		t.Fatalf("code %q asked %d", code, unlink.asked)
	}
}

// After disconnect the Go session is closed; native logout opens the stored session again (no network).
func TestLogoutAfterDisconnectReopensStoredSession(t *testing.T) {
	session, native := pairedSession(t)
	session.Close()
	reopened := OpenConnection(native, connectionSink{}, "gen-logout", "123@lid", 10<<20, 10<<20)
	if reopened.Code != "" {
		t.Fatalf("reopen: %s", reopened.Code)
	}
	defer reopened.Session.Close()
	unlink := &offlineUnlink{}
	reopened.Session.controller.SetUnlinkTransport(func() (connection.Transport, error) { return unlink, nil })
	if code := reopened.Session.Logout(); code != "REMOTE_LOGOUT_UNCONFIRMED" || unlink.asked != 1 {
		t.Fatalf("code %q asked %d", code, unlink.asked)
	}
}

// m4: a revocation known to native is passed to Go, which then does not connect to unlink.
func TestM4KnownRevocationDoesNotConnectToUnlink(t *testing.T) {
	session, _ := pairedSession(t)
	session.controller.SetUnlinkTransport(func() (connection.Transport, error) {
		t.Error("connected to unlink a revoked session")
		return nil, errors.New("no")
	})
	session.MarkRevoked()
	if code := session.Logout(); code != "REMOTE_LOGOUT_UNCONFIRMED" {
		t.Fatal(code)
	}
	(*ConnectionSession)(nil).MarkRevoked()
}
