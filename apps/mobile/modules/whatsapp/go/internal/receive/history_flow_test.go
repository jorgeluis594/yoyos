package receive

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"yoyos-whatsapp/internal/protocolstore"
)

func supportedBatch() *waHistorySync.HistorySync {
	return batchOf(conversationOf("501@lid", numbered("h", "501@lid", 3, "hello")...))
}

func indexOfStep(steps []string, step string, from int) int {
	for i := from; i < len(steps); i++ {
		if steps[i] == step {
			return i
		}
	}
	return -1
}

// IT-HIS-01: the batch, its marker and the deletion of its capture are one commit; the receipt and
// the remote deletion follow it.
func TestAHistoryBatchCommitsItsEntriesItsMarkerAndTheDeletionOfItsCaptureTogether(t *testing.T) {
	n := newNative()
	remote := defaultRemote(n)
	var early []string
	durable := func(step string) func() {
		return func() {
			if messages, captures := n.historyEntries(); messages != 3 || captures != 0 {
				early = append(early, step)
			}
		}
	}
	remote.onReceipt, remote.onDelete = durable("receipt"), durable("delete")
	h := newHistoryLife(t, n, bigBuffer, remote)
	grant, _ := h.capture("notif-1", remote.serve(t, "/v/batch", supportedBatch()))
	if !grant.ack(t) {
		t.Fatal("a captured notification is acknowledged")
	}
	if fetches, _, _, receipts, deletes := remote.counts(); fetches != 0 || receipts != 0 || deletes != 0 {
		t.Fatalf("the ACK needs only the capture: %d %d %d", fetches, receipts, deletes)
	}
	h.mustDrain()
	if len(early) != 0 {
		t.Fatalf("%v ran before the batch was durable", early)
	}
	batch := n.requests[len(n.requests)-1]
	if len(batch.InboxInserts) != 3 || len(batch.CaptureDeletes) != 1 || len(batch.CaptureInserts) != 0 {
		t.Fatalf("entries and capture deletion are one commit: %+v", batch)
	}
	steps := n.log.snapshot()
	at := -1
	for _, step := range []string{"capture", "ack", "fetch", "stage", "commit", "release", "receipt", "delete"} {
		next := indexOfStep(steps, step, at+1)
		if next < 0 {
			t.Fatalf("step %q missing or out of order in %v", step, steps)
		}
		at = next
	}
	if messages, captures := n.historyEntries(); messages != 3 || captures != 0 {
		t.Fatalf("%d %d", messages, captures)
	}
}

// IT-HIS-02: a commit that fails leaves the capture and publishes nothing; the next pass admits the batch.
func TestAHistoryBatchWhoseCommitFailsLeavesItsCaptureAndNothingElse(t *testing.T) {
	n := newNative()
	remote := defaultRemote(n)
	h := newHistoryLife(t, n, bigBuffer, remote)
	grant, _ := h.capture("notif-1", remote.serve(t, "/v/batch", supportedBatch()))
	grant.ack(t)
	n.set(func() { n.failApply = errBoom })
	if err := h.drain(context.Background()); err == nil {
		t.Fatal("a failed commit leaves the pass unfinished")
	}
	if messages, captures := n.historyEntries(); messages != 0 || captures != 1 {
		t.Fatalf("nothing partial: %d %d", messages, captures)
	}
	if _, _, _, receipts, deletes := remote.counts(); receipts != 0 || deletes != 0 {
		t.Fatal("no receipt and no deletion before durability")
	}
	select {
	case <-h.failures:
	case <-time.After(time.Second):
		t.Fatal("the storage failure stops reception")
	}
	n.set(func() { n.failApply = nil })
	next := newHistoryLife(t, n, bigBuffer, remote)
	next.mustDrain()
	if messages, captures := n.historyEntries(); messages != 3 || captures != 0 {
		t.Fatalf("the next life admits it: %d %d", messages, captures)
	}
}

// IT-HIS-07: a repeated history admission after a lost receipt writes nothing.
func TestARepeatedHistoryAdmissionAfterALostReceiptWritesNothing(t *testing.T) {
	n := newNative()
	remote := defaultRemote(n)
	h := newHistoryLife(t, n, bigBuffer, remote)
	notification := remote.serve(t, "/v/batch", supportedBatch())
	grant, _ := h.capture("notif-1", notification)
	grant.ack(t)
	remote.mu.Lock()
	remote.receiptEr = errors.New("receipt could not be sent")
	remote.mu.Unlock()
	if err := h.drain(context.Background()); err == nil {
		t.Fatal("a failed receipt leaves the pass unfinished")
	}
	if _, _, _, receipts, deletes := remote.counts(); receipts != 1 || deletes != 0 {
		t.Fatalf("no deletion after a receipt that failed: %d %d", receipts, deletes)
	}
	remote.mu.Lock()
	remote.receiptEr = nil
	remote.mu.Unlock()
	commits := len(n.requests)
	// the same process retries what it still owes, and does not admit the batch again
	h.mustDrain()
	if _, _, _, receipts, deletes := remote.counts(); receipts != 2 || deletes != 1 {
		t.Fatalf("receipt and deletion are retried once: %d %d", receipts, deletes)
	}
	if len(n.requests) != commits {
		t.Fatal("the retry wrote something")
	}
	// WhatsApp redelivers the notification (its receipt never arrived in another life): nothing is admitted again
	again, _ := h.capture("notif-2", notification)
	again.ack(t)
	fetches, _, _, _, _ := remote.counts()
	next := newHistoryLife(t, n, bigBuffer, remote)
	next.mustDrain()
	if now, _, _, _, _ := remote.counts(); now != fetches {
		t.Fatal("a batch whose marker is stored is not downloaded again")
	}
	if messages, captures := n.historyEntries(); messages != 3 || captures != 0 {
		t.Fatalf("entries once, capture released: %d %d", messages, captures)
	}
}

// IT-HIS-03: a batch that does not fit beside the inbox entries waits for InboxBytesChanged, holding no lock.
func TestAHistoryBatchOverTheFreeInboxBytesWaitsAndIsAdmittedAfterInboxBytesChanged(t *testing.T) {
	n := newNative()
	remote := defaultRemote(n)
	// measure the batch
	probe := newNative()
	probeRemote := defaultRemote(probe)
	ph := newHistoryLife(t, probe, bigBuffer, probeRemote)
	g, _ := ph.capture("notif-1", probeRemote.serve(t, "/v/batch", supportedBatch()))
	g.ack(t)
	ph.mustDrain()
	var total int64
	for _, payload := range probe.payloads() {
		total += protocolstore.EntrySize(payload)
	}
	filler := `{"contractVersion":2,"kind":"message","message":{"id":"filler"}}`
	n.seed(2, filler)

	h := newHistoryLife(t, n, total+protocolstore.EntrySize(filler), remote)
	grant, _ := h.capture("notif-1", remote.serve(t, "/v/batch", supportedBatch()))
	grant.ack(t)
	done := make(chan error, 1)
	go func() { done <- h.drain(context.Background()) }()
	select {
	case err := <-done:
		t.Fatalf("the batch must wait for room, got %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	if messages, captures := n.historyEntries(); messages != 2 || captures != 1 {
		t.Fatalf("nothing admitted while it waits: %d %d", messages, captures)
	}
	h.store.InboxBytesChanged(n.deleteInbox(1))
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("InboxBytesChanged did not wake the waiting batch")
	}
	if messages, captures := n.historyEntries(); messages != 4 || captures != 0 {
		t.Fatalf("admitted whole and its capture is gone: %d %d", messages, captures)
	}
}

// IT-HIS-04: captures of another account are deleted, in one commit, before the next batch.
func TestCapturesOfAnotherAccountAreDeletedBeforeTheNextBatch(t *testing.T) {
	n := newNative()
	remote := defaultRemote(n)
	h := newHistoryLife(t, n, bigBuffer, remote)
	for i, owner := range []string{"999@lid", "998@lid"} {
		payload, _ := protocolstore.EncodeCapturePayload(`{"version":1,"id":"old"}`, []byte{1})
		n.set(func() {
			n.captures = append(n.captures, protocolstore.Capture{CaptureID: "wa-capture:v1:" + string(rune('a'+i)), AccountID: owner, Payload: payload})
		})
	}
	grant, own := h.capture("notif-1", remote.serve(t, "/v/batch", supportedBatch()))
	grant.ack(t)
	commits := len(n.requests)
	h.mustDrain()
	var deletions int
	for _, request := range n.requests[commits:] {
		if len(request.CaptureDeletes) == 2 {
			deletions++
		}
	}
	if deletions != 1 {
		t.Fatalf("both foreign captures go in one commit: %+v", n.requests[commits:])
	}
	if own == "" {
		t.Fatal("own capture")
	}
	if messages, captures := n.historyEntries(); messages != 3 || captures != 0 {
		t.Fatalf("%d %d", messages, captures)
	}
	if fetches, _, _, _, _ := remote.counts(); fetches != 1 {
		t.Fatalf("a foreign capture is never fetched: %d", fetches)
	}
}
