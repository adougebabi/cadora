package store_test

import (
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// cadora: T-565 C7 — 「全部标为已读」 marks every waiting item read on the server; items stay in the inbox.
func TestMarkInboxRead(t *testing.T) {
	s := open(t)
	now := s.Now().UnixMilli()
	if err := s.Import(store.ImportData{
		Projects: []model.Project{{ID: "demo", Name: "cadora", TargetBranch: "dev"}},
		Tasks: []model.Task{
			{ID: "T-1", ProjectID: "demo", Kind: "dev", Title: "展签插图", State: "awaiting_merge", UpdatedAt: now},
			{ID: "T-2", ProjectID: "demo", Kind: "dev", Title: "草稿保存", State: "awaiting_merge", UpdatedAt: now},
		},
	}); err != nil {
		t.Fatal(err)
	}
	items, err := s.Inbox()
	if err != nil || len(items) != 2 {
		t.Fatalf("inbox = %v, %v; want 2 items", items, err)
	}
	for _, it := range items {
		if it.Read {
			t.Fatalf("%s read before marking", it.ID)
		}
	}
	if err := s.MarkInboxRead([]string{items[0].ID}); err != nil {
		t.Fatal(err)
	}
	items, _ = s.Inbox()
	if !items[0].Read || items[1].Read {
		t.Fatalf("after marking one: %+v", items)
	}
	if err := s.MarkInboxRead(nil); err != nil {
		t.Fatal(err)
	}
	items, _ = s.Inbox()
	if len(items) != 2 {
		t.Fatalf("marking read removed items: %+v", items)
	}
	for _, it := range items {
		if !it.Read {
			t.Fatalf("%s not read after marking all", it.ID)
		}
	}
}
