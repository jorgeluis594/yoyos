package protocolstore

import "math"

// The inbox budget counts what native stores for an entry: the payload bytes plus the AES-GCM
// nonce and tag it adds when sealing the row. Downloaded image bytes never enter the inbox.
const (
	// EncryptionOverheadBytes is the AES-GCM nonce and tag added to the entry.
	EncryptionOverheadBytes int64 = 12 + 16
)

// Decision is the outcome of checking an admission against the budget.
type Decision int

const (
	// Admit fits now.
	Admit Decision = iota
	// Wait fits an empty inbox but not beside the current entries.
	Wait
	// Reject cannot fit even in an empty inbox; freeing space never helps.
	Reject
)

// Decide checks one entry or a whole batch atomically: the batch is admitted
// exactly at the limit and rejected one byte beyond it, never partially.
func Decide(limit, used int64, sizes ...int64) Decision {
	var total int64
	for _, size := range sizes {
		if size < 0 || total > math.MaxInt64-size {
			return Reject
		}
		total += size
	}
	switch {
	case total > limit:
		return Reject
	case used > limit-total:
		return Wait
	default:
		return Admit
	}
}

// EntrySize is the number of budget bytes one inbox entry occupies; native computes the same
// formula for `size` and `inbox_bytes`.
func EntrySize(payload string) int64 { return int64(len(payload)) + EncryptionOverheadBytes }
