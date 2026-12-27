package history

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
)

const oldest = 1700000000

// decodedIDs decodes one conversation of raw message records and returns the ids kept.
func decodedIDs(t *testing.T, records ...[]byte) ([]string, error) {
	t.Helper()
	conversationBytes := protowire.AppendString(protowire.AppendTag(nil, fieldNumber(conversationDescriptor, "ID"), protowire.BytesType), "1@lid")
	for _, record := range records {
		conversationBytes = protowire.AppendBytes(protowire.AppendTag(conversationBytes, historyFields.messages, protowire.BytesType), record)
	}
	got, err := Decode(syncOf(conversationBytes), DefaultLimits(), oldest)
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, item := range got.GetConversations()[0].GetMessages() {
		ids = append(ids, item.GetMessage().GetKey().GetID())
	}
	return ids, nil
}

func record(t *testing.T, message *waHistorySync.HistorySyncMsg) []byte {
	t.Helper()
	raw, err := proto.Marshal(message)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// webField wraps fields of a WebMessageInfo as one more occurrence of the record's message.
func webField(web []byte) []byte {
	return protowire.AppendBytes(protowire.AppendTag(nil, historyFields.web, protowire.BytesType), web)
}

func timestampField(at uint64) []byte {
	return protowire.AppendVarint(protowire.AppendTag(nil, historyFields.timestamp, protowire.VarintType), at)
}

func TestTheMessageAtExactly30DaysIsKeptAndTheOneASecondEarlierIsDropped(t *testing.T) {
	ids, err := decodedIDs(t,
		record(t, text("before", "1@lid", oldest-1, "x")),
		record(t, text("exact", "1@lid", oldest, "x")),
		record(t, text("after", "1@lid", oldest+1, "x")))
	if err != nil || len(ids) != 2 || ids[0] != "exact" || ids[1] != "after" {
		t.Fatalf("%v %v", ids, err)
	}
}

func TestAMessageWithNoDateAZeroDateOrAnImpossibleDateIsDropped(t *testing.T) {
	undated := text("absent", "1@lid", 1, "x")
	undated.Message.MessageTimestamp = nil
	records := [][]byte{record(t, undated), record(t, &waHistorySync.HistorySyncMsg{}), webField(nil)}
	for name, at := range map[string]uint64{"zero": 0, "year 11500": 300000000000, "overflow": 1<<63 + 5} {
		records = append(records, record(t, text(name, "1@lid", at, "x")))
	}
	ids, err := decodedIDs(t, records...)
	if err != nil || len(ids) != 0 {
		t.Fatalf("%v %v", ids, err)
	}
}

func TestTheLastDateOfARepeatedFieldCounts(t *testing.T) {
	recent := record(t, text("became-old", "1@lid", oldest+5, "x"))
	old := record(t, text("became-recent", "1@lid", oldest-5, "x"))
	ids, err := decodedIDs(t,
		append(recent, webField(timestampField(oldest-5))...),
		append(old, webField(timestampField(oldest+5))...))
	if err != nil || len(ids) != 1 || ids[0] != "became-recent" {
		t.Fatalf("%v %v", ids, err)
	}
}

func TestMalformedContentIsDroppedWithoutADateAndRefusedWithOneInsideTheCut(t *testing.T) {
	broken := []byte{0xff}
	ids, err := decodedIDs(t, broken, record(t, text("fine", "1@lid", oldest, "x")))
	if err != nil || len(ids) != 1 {
		t.Fatalf("undated garbage is dropped: %v %v", ids, err)
	}
	if _, err := decodedIDs(t, append(record(t, text("dated", "1@lid", oldest, "x")), broken...)); err == nil {
		t.Fatal("garbage in a kept record refuses the batch")
	}
}
