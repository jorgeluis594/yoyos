package protocolstore

import (
	"strings"
	"testing"
)

// UT-BUF-01: the size is the payload bytes plus the sealing overhead native adds.
func TestUTBUF01EntrySizeIsPayloadPlusSealingOverhead(t *testing.T) {
	small := EntrySize(`{"id":"a"}`)
	bigger := EntrySize(`{"id":"` + strings.Repeat("a", 1000) + `"}`)
	if bigger-small != 999 {
		t.Fatalf("payload not counted byte for byte: %d", bigger-small)
	}
	if small != int64(len(`{"id":"a"}`))+28 || EncryptionOverheadBytes != 28 {
		t.Fatalf("nonce and tag not counted: %d", small)
	}
}

// UT-BUF-02: the exact limit is admitted, one byte more is rejected, for one entry and for a batch.
func TestUTBUF02ExactLimitAdmitsAndOneByteMoreRejects(t *testing.T) {
	cases := []struct {
		name        string
		limit, used int64
		sizes       []int64
		want        Decision
	}{
		{"single exact", 100, 0, []int64{100}, Admit},
		{"single one over", 100, 0, []int64{101}, Reject},
		{"beside others exact", 100, 40, []int64{60}, Admit},
		{"beside others one over", 100, 40, []int64{61}, Wait},
		{"batch exact", 100, 0, []int64{30, 70}, Admit},
		{"batch one over", 100, 0, []int64{30, 71}, Reject},
		{"batch beside others", 100, 1, []int64{30, 70}, Wait},
	}
	for _, c := range cases {
		if got := Decide(c.limit, c.used, c.sizes...); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}

// UT-BUF-04: an entry that exceeds the whole budget is Reject (never retried); a merely occupied buffer is Wait.
func TestUTBUF04DistinguishesIntrinsicallyOversizeFromTemporaryFull(t *testing.T) {
	if Decide(100, 0, 101) != Reject || Decide(100, 100, 1) != Wait || Decide(100, 100, 101) != Reject {
		t.Fatal("capacity classes confused")
	}
	if Decide(100, 0, -1) != Reject || Decide(1<<62, 0, 1<<62, 1<<62, 1<<62) != Reject {
		t.Fatal("overflow or negative size admitted")
	}
}
