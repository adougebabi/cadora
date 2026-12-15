package store_test

import (
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func TestBotAvatarLook(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	const id = "demo-dev-1"
	before, err := s.Bot(id)
	if err != nil {
		t.Fatal(err)
	}
	avatar := before.Avatar
	look := model.AvatarLook{Hair: 3, Color: 4, Item: 7, Face: 2, Skin: 4, Eye: 3, Blush: 1}
	avatar.Look = &look
	patch := store.BotPatch{Avatar: &avatar}
	if _, err := s.UpdateBot(id, patch); err != nil {
		t.Fatal(err)
	}
	look.Hair = 4
	if _, err := s.UpdateBot(id, patch); err == nil {
		t.Fatal("accepted invalid hair")
	}
	look.Hair = 3
	look.Eye = 4
	if _, err := s.UpdateBot(id, patch); err == nil {
		t.Fatal("accepted invalid eye")
	}
	look.Eye = 3
	after, err := s.Bot(id)
	if err != nil {
		t.Fatal(err)
	}
	if after.Avatar.Look == nil || *after.Avatar.Look != look || after.Status != before.Status || after.CurrentTaskID != before.CurrentTaskID {
		t.Fatalf("unexpected bot: %+v", after)
	}
}
