package api_test

import (
	"testing"

	"cadora/internal/store"
)

func TestSpaceDiskFreeReport(t *testing.T) {
	c := queueClient(t)
	invite, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := c.store.JoinSpace(invite, "host", 1, nil, store.Detected{})
	if err != nil {
		t.Fatal(err)
	}
	check := func(want any) {
		t.Helper()
		status, _, spaces := c.do("GET", "/api/v1/spaces", "")
		if status != 200 || len(spaces) != 1 {
			t.Fatalf("GET spaces: %d %v", status, spaces)
		}
		if got := spaces[0].(map[string]any)["diskFreeBytes"]; got != want {
			t.Fatalf("diskFreeBytes = %v, want %v", got, want)
		}
	}
	check(nil)
	for _, free := range []int64{12345678, 0} {
		if _, err := c.store.Hello(id, "", store.Detected{DiskFreeBytes: &free}, nil); err != nil {
			t.Fatal(err)
		}
		check(float64(free))
	}
}
