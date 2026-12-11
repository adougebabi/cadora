package provider

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestMessageImagesBecomeContentParts(t *testing.T) {
	plain, _ := json.Marshal(Message{Role: "user", Content: "hi"})
	if string(plain) != `{"role":"user","content":"hi"}` {
		t.Fatalf("plain = %s", plain)
	}
	withImg, _ := json.Marshal(Message{Role: "user", Content: "看图", Images: []string{"data:image/png;base64,AAAA"}})
	s := string(withImg)
	if !strings.Contains(s, `"content":[{"text":"看图","type":"text"},{"image_url":{"url":"data:image/png;base64,AAAA"},"type":"image_url"}]`) || strings.Count(s, `"content"`) != 1 {
		t.Fatalf("parts = %s", s)
	}
}

func TestAcceptsImages(t *testing.T) {
	if !AcceptsImages(Mock{}) {
		t.Fatal("mock should accept images")
	}
	p := New("http://x", "k", "m", 0, 0)
	if AcceptsImages(NewSwitch(p)) {
		t.Fatal("model without vision accepted images")
	}
	if !AcceptsImages(NewSwitch(WithVision(p, true))) {
		t.Fatal("vision model refused images")
	}
}
