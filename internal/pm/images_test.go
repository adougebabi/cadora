package pm_test

import (
	"context"
	"strings"
	"testing"

	"cadora/internal/provider"
)

// recorder answers once and keeps what PM sent.
type recorder struct{ got []provider.Message }

func (*recorder) Name() string        { return "recorder" }
func (*recorder) AcceptsImages() bool { return true }
func (r *recorder) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	r.got = req.Messages
	return provider.Response{Message: provider.Message{Role: "assistant", Content: "看到了"}}, nil
}

func TestPMSeesImagesOfTheLatestMessage(t *testing.T) {
	rec := &recorder{}
	st, a := setup(t, rec)
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x02\x00\x00\x00\x02\x08\x02\x00\x00\x00")
	img, err := st.AddImage("pm:demo", "shot.png", png)
	if err != nil {
		t.Fatal(err)
	}
	m, err := st.PostUserMessageWithImages("pm:demo", "", "", []string{img.ID})
	if err != nil {
		t.Fatal(err)
	}
	a.Handle(m)
	a.Wait()
	var user *provider.Message
	for i := range rec.got {
		if rec.got[i].Role == "user" {
			user = &rec.got[i]
		}
	}
	if user == nil || !strings.Contains(user.Content, "图片 1 张") || len(user.Images) != 1 || !strings.HasPrefix(user.Images[0], "data:image/png;base64,") {
		t.Fatalf("user message to model = %+v", user)
	}
}
