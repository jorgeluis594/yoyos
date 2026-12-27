package history

import (
	"errors"
	"fmt"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"yoyos-whatsapp/internal/normalization"
)

// historyFields are the wire numbers, read from the generated descriptors, that this
// package either needs or counts. Everything else in a batch is dropped before parsing.
var historyFields = func() (f struct {
	conversations, pushnames, mappings, syncType protowire.Number
	keep                                         map[protowire.Number]bool
	messages                                     protowire.Number
	web, timestamp                               protowire.Number
	keepConversation                             map[protowire.Number]bool
}) {
	history := (&waHistorySync.HistorySync{}).ProtoReflect().Descriptor().Fields()
	conversation := (&waHistorySync.Conversation{}).ProtoReflect().Descriptor().Fields()
	number := func(fields protoreflect.FieldDescriptors, name string) protowire.Number {
		field := fields.ByName(protoreflect.Name(name))
		if field == nil {
			panic("history descriptor lacks field " + name)
		}
		return field.Number()
	}
	f.conversations, f.pushnames = number(history, "conversations"), number(history, "pushnames")
	f.syncType = number(history, "syncType")
	f.mappings = number(history, "phoneNumberToLidMappings")
	f.messages = number(conversation, "messages")
	f.web = number((&waHistorySync.HistorySyncMsg{}).ProtoReflect().Descriptor().Fields(), "message")
	f.timestamp = number((&waWeb.WebMessageInfo{}).ProtoReflect().Descriptor().Fields(), "messageTimestamp")
	f.keep = map[protowire.Number]bool{}
	for _, name := range []string{"syncType", "conversations", "pushnames", "globalSettings", "phoneNumberToLidMappings", "companionMetaNonce", "nctSalt"} {
		f.keep[number(history, name)] = true
	}
	f.keepConversation = map[protowire.Number]bool{}
	for _, name := range []string{"ID", "username", "lidJID", "messages", "tcToken", "tcTokenTimestamp", "tcTokenSenderTimestamp"} {
		f.keepConversation[number(conversation, name)] = true
	}
	return
}()

var (
	historyDescriptor      = (&waHistorySync.HistorySync{}).ProtoReflect().Descriptor()
	conversationDescriptor = (&waHistorySync.Conversation{}).ProtoReflect().Descriptor()
)

// kept says whether the admission reads a field of a message; only the top level of a batch and its
// conversations are pruned, everything below them is read whole.
func kept(md protoreflect.MessageDescriptor, number protowire.Number) bool {
	switch md {
	case historyDescriptor:
		return historyFields.keep[number]
	case conversationDescriptor:
		return historyFields.keepConversation[number]
	}
	return true
}

// since is the oldest second a message of the history may have been sent in.
type since int64

// dropped says whether a field of a conversation is a message record the history leaves out: one
// sent before since, or without a valid date. Every pass over the wire shares it, so a dropped
// record is neither counted, bounded, estimated nor parsed.
func (s since) dropped(number protowire.Number, kind protowire.Type, rest []byte) bool {
	if number != historyFields.messages || kind != protowire.BytesType {
		return false
	}
	record, _ := protowire.ConsumeBytes(rest)
	at := sentAt(record)
	return at < int64(s) || !normalization.ValidTimestamp(time.Unix(at, 0))
}

// sentAt reads messageTimestamp of a message record on the wire, as protobuf would: the last value
// counts. It stops at the first malformed field and returns what it had read by then, 0 for none.
// It allocates nothing.
func sentAt(record []byte) (at int64) {
	for len(record) > 0 {
		number, kind, size := protowire.ConsumeField(record)
		if size < 0 {
			return at
		}
		if number == historyFields.web && kind == protowire.BytesType {
			_, _, tag := protowire.ConsumeTag(record)
			web, _ := protowire.ConsumeBytes(record[tag:])
			at = webSentAt(web, at)
		}
		record = record[size:]
	}
	return at
}

func webSentAt(web []byte, at int64) int64 {
	for len(web) > 0 {
		number, kind, tag := protowire.ConsumeTag(web)
		if tag < 0 {
			return at
		}
		size := protowire.ConsumeFieldValue(number, kind, web[tag:])
		if size < 0 {
			return at
		}
		if number == historyFields.timestamp && kind == protowire.VarintType {
			value, _ := protowire.ConsumeVarint(web[tag:])
			at = int64(value)
		}
		web = web[tag+size:]
	}
	return at
}

// Decode parses a decompressed history protobuf, leaving out the messages sent before oldest and
// those without a date. Before the parser allocates anything, the wire
// is checked without building objects: repeated records are counted, each message record is
// bounded, and the estimated heap and the nesting depth of everything that will be parsed
// are bounded by walking the schema, so no field, counted or not, can amplify. Everything the admission never reads (status messages, call logs, group
// participants, …) is neither counted nor parsed.
func Decode(raw []byte, l Limits, oldest int64) (*waHistorySync.HistorySync, error) {
	after := since(oldest)
	if err := scan(raw, l, after); err != nil {
		return nil, err
	}
	var cost int64
	if err := walk(raw, historyDescriptor, 1, &cost, l, after); err != nil {
		return nil, err
	}
	var history waHistorySync.HistorySync
	if err := (proto.UnmarshalOptions{RecursionLimit: l.MaxDepth + 1}).Unmarshal(compact(raw, after), &history); err != nil {
		return nil, errors.Join(ErrInvalid, err)
	}
	return &history, nil
}

// walk visits every field that will be parsed and, by the schema, those of its submessages,
// charging the estimated heap of each and checking depth. It allocates nothing, so a bomb costs one read to refuse.
func walk(raw []byte, md protoreflect.MessageDescriptor, depth int, cost *int64, l Limits, after since) error {
	if depth > l.MaxDepth {
		return limit("nesting depth", int64(l.MaxDepth))
	}
	fields := md.Fields()
	for rest := raw; len(rest) > 0; {
		number, kind, tag := protowire.ConsumeTag(rest)
		if tag < 0 {
			return errors.Join(ErrInvalid, protowire.ParseError(tag))
		}
		size := protowire.ConsumeFieldValue(number, kind, rest[tag:])
		if size < 0 {
			return errors.Join(ErrInvalid, protowire.ParseError(size))
		}
		if kept(md, number) && !(md == conversationDescriptor && after.dropped(number, kind, rest[tag:])) {
			field := fields.ByNumber(number)
			payload, _ := protowire.ConsumeBytes(rest[tag:])
			if *cost += int64(elementCost(field, kind, len(payload))); *cost > l.MaxEstimatedBytes {
				return limit("estimated memory", l.MaxEstimatedBytes)
			}
			if field != nil && kind == protowire.BytesType && field.Message() != nil && !field.IsMap() {
				if err := walk(payload, field.Message(), depth+1, cost, l, after); err != nil {
					return err
				}
			}
		}
		rest = rest[tag+size:]
	}
	return nil
}

// scan counts the repeated records the admission is limited by and bounds each message record by
// the exact length of its payload. It copies nothing.
func scan(raw []byte, l Limits, after since) error {
	var conversations, messages, mappings, pushnames int
	for rest := raw; len(rest) > 0; {
		number, kind, tag := protowire.ConsumeTag(rest)
		if tag < 0 {
			return errors.Join(ErrInvalid, protowire.ParseError(tag))
		}
		size := protowire.ConsumeFieldValue(number, kind, rest[tag:])
		if size < 0 {
			return errors.Join(ErrInvalid, protowire.ParseError(size))
		}
		switch {
		case number == historyFields.conversations && kind == protowire.BytesType:
			if conversations++; conversations > l.MaxConversations {
				return limit("conversations", int64(l.MaxConversations))
			}
			payload, _ := protowire.ConsumeBytes(rest[tag:])
			count, err := countMessages(payload, l, after)
			if err != nil {
				return err
			}
			if messages += count; messages > l.MaxMessages {
				return limit("messages", int64(l.MaxMessages))
			}
		case number == historyFields.pushnames:
			if pushnames++; pushnames > l.MaxPushNames {
				return limit("push names", int64(l.MaxPushNames))
			}
		case number == historyFields.mappings:
			if mappings++; mappings > l.MaxMappings {
				return limit("mappings", int64(l.MaxMappings))
			}
		}
		rest = rest[tag+size:]
	}
	return nil
}

func countMessages(conversation []byte, l Limits, after since) (int, error) {
	count := 0
	for rest := conversation; len(rest) > 0; {
		number, kind, tag := protowire.ConsumeTag(rest)
		if tag < 0 {
			return 0, errors.Join(ErrInvalid, protowire.ParseError(tag))
		}
		size := protowire.ConsumeFieldValue(number, kind, rest[tag:])
		if size < 0 {
			return 0, errors.Join(ErrInvalid, protowire.ParseError(size))
		}
		if number == historyFields.messages && kind == protowire.BytesType && !after.dropped(number, kind, rest[tag:]) {
			payload, _ := protowire.ConsumeBytes(rest[tag:])
			if count++; count > l.MaxMessages {
				return 0, limit("messages", int64(l.MaxMessages))
			}
			if len(payload) > l.MaxRecordBytes {
				return 0, limit(fmt.Sprintf("record size of message %d", count), int64(l.MaxRecordBytes))
			}
		}
		rest = rest[tag+size:]
	}
	return count, nil
}

// compact returns the wire without the fields the admission never reads and the dropped messages. When nothing is dropped it
// returns raw itself; otherwise it copies once, into a buffer of the exact final size.
func compact(raw []byte, after since) []byte {
	size, dropped := compactSize(raw, after)
	if !dropped {
		return raw
	}
	return appendCompact(make([]byte, 0, size), raw, after)
}

func compactSize(raw []byte, after since) (total int, dropped bool) {
	for rest := raw; len(rest) > 0; {
		number, kind, tag := protowire.ConsumeTag(rest)
		size := protowire.ConsumeFieldValue(number, kind, rest[tag:])
		switch {
		case !historyFields.keep[number]:
			dropped = true
		case number == historyFields.conversations && kind == protowire.BytesType:
			payload, _ := protowire.ConsumeBytes(rest[tag:])
			inner := conversationSize(payload, after)
			if inner != len(payload) {
				dropped = true
			}
			total += tag + protowire.SizeBytes(inner)
		default:
			total += tag + size
		}
		rest = rest[tag+size:]
	}
	return total, dropped
}

// keptInConversation says whether compact keeps one field of a conversation.
func keptInConversation(number protowire.Number, kind protowire.Type, rest []byte, after since) bool {
	return historyFields.keepConversation[number] && !after.dropped(number, kind, rest)
}

func conversationSize(conversation []byte, after since) (total int) {
	for rest := conversation; len(rest) > 0; {
		number, kind, tag := protowire.ConsumeTag(rest)
		size := protowire.ConsumeFieldValue(number, kind, rest[tag:])
		if keptInConversation(number, kind, rest[tag:], after) {
			total += tag + size
		}
		rest = rest[tag+size:]
	}
	return total
}

func appendCompact(out, raw []byte, after since) []byte {
	for rest := raw; len(rest) > 0; {
		number, kind, tag := protowire.ConsumeTag(rest)
		size := protowire.ConsumeFieldValue(number, kind, rest[tag:])
		switch {
		case !historyFields.keep[number]:
		case number == historyFields.conversations && kind == protowire.BytesType:
			payload, _ := protowire.ConsumeBytes(rest[tag:])
			out = protowire.AppendTag(out, number, protowire.BytesType)
			out = protowire.AppendVarint(out, uint64(conversationSize(payload, after)))
			for inner := payload; len(inner) > 0; {
				n, k, t := protowire.ConsumeTag(inner)
				s := protowire.ConsumeFieldValue(n, k, inner[t:])
				if keptInConversation(n, k, inner[t:], after) {
					out = append(out, inner[:t+s]...)
				}
				inner = inner[t+s:]
			}
		default:
			out = append(out, rest[:tag+size]...)
		}
		rest = rest[tag+size:]
	}
	return out
}
