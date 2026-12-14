package store_test

import "testing"

// Today's spend carries PM's prompt tokens and how many of them came from the provider's prompt cache.
func TestSpendTodayPMCache(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	s.RecordPMUsage("demo", 1000, 50, 800, 0)
	s.RecordPMUsage("demo", 500, 20, 100, 0)
	s.RecordAssistUsage("demo", "helper", 300, 10, 300, 0)
	sp, err := s.SpendToday("demo")
	if err != nil {
		t.Fatal(err)
	}
	if sp.PMInput != 1500 || sp.PMCached != 900 || sp.PMTokens != 1570 {
		t.Fatalf("spend = %+v", sp)
	}
}
