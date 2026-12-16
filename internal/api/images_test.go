package api_test

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/provider"
	"cadora/internal/seed"
	"cadora/internal/store"
)

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	img.Set(0, 0, color.RGBA{255, 0, 0, 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func (c *client) upload(conv, name string, data []byte) (int, map[string]any) {
	c.t.Helper()
	req, _ := http.NewRequest("POST", c.base+"/api/v1/conversations/"+conv+"/images", bytes.NewReader(data))
	req.Header.Set("X-CSRF-Token", c.csrf)
	req.Header.Set("X-File-Name", url.QueryEscape(name))
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func imageServer(t *testing.T, p provider.Provider) (*client, *store.Store) {
	t.Helper()
	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	dir := t.TempDir()
	st.DataDir = dir
	if err := seed.Demo(st, dir); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	handler := (&api.Server{Store: st, Events: events.New(), DataDir: dir, Models: fixedModels{p}}).Handler(nil)
	jar, _ := cookiejar.New(nil)
	c := &client{t: t, base: "http://app.test", http: &http.Client{Jar: jar, Transport: handlerTransport{handler}}, store: st}
	c.login()
	return c, st
}

// C1/C2/C5: an uploaded image is its own object; the message keeps only its id and the API expands it.
func TestChatImageUploadSendAndServe(t *testing.T) {
	c, st := imageServer(t, provider.Mock{})
	data := pngBytes(t, 40, 20)
	code, img := c.upload("group:mist-tide", "屏幕截图 2026-12-11.png", data)
	if code != 200 || img["mime"] != "image/png" || img["width"] != float64(40) || img["height"] != float64(20) || img["name"] != "屏幕截图 2026-12-11.png" {
		t.Fatalf("upload = %d %v", code, img)
	}
	id := img["id"].(string)
	code, msg, _ := c.do("POST", "/api/v1/conversations/group:mist-tide/messages", `{"text":"看这张图","images":["`+id+`"]}`)
	if code != 200 || msg["text"] != "看这张图" {
		t.Fatalf("send = %d %v", code, msg)
	}
	imgs := msg["images"].([]any)
	if len(imgs) != 1 || imgs[0].(map[string]any)["id"] != id || imgs[0].(map[string]any)["width"] != float64(40) {
		t.Fatalf("message images = %v", imgs)
	}
	// What is stored is the reference, not the bytes.
	raw := st.RawMessageBody(msg["id"].(string))
	if !strings.Contains(raw, `"images":["`+id+`"]`) || strings.Contains(raw, "base64") || len(raw) > 200 {
		t.Fatalf("stored body = %s", raw)
	}
	_, _, list := c.do("GET", "/api/v1/conversations/group:mist-tide/messages", "")
	last := list[len(list)-1].(map[string]any)
	if got := last["images"].([]any)[0].(map[string]any)["name"]; got != "屏幕截图 2026-12-11.png" {
		t.Fatalf("listed image = %v", last)
	}
	res, err := c.http.Get(c.base + "/api/v1/images/" + id)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/png" || !bytes.Equal(body, data) {
		t.Fatalf("serve = %d %s (%d bytes)", res.StatusCode, res.Header.Get("Content-Type"), len(body))
	}
	res, _ = c.http.Get(c.base + "/api/v1/images/" + id + "?download=1")
	res.Body.Close()
	if !strings.HasPrefix(res.Header.Get("Content-Disposition"), "attachment") {
		t.Fatalf("download disposition = %q", res.Header.Get("Content-Disposition"))
	}
	// The same image cannot go on a second message.
	if code, _, _ := c.do("POST", "/api/v1/conversations/group:mist-tide/messages", `{"text":"again","images":["`+id+`"]}`); code != 409 {
		t.Fatalf("resend = %d", code)
	}
	// Image-only message: no text needed.
	_, img2 := c.upload("group:mist-tide", "b.png", data)
	if code, msg, _ := c.do("POST", "/api/v1/conversations/group:mist-tide/messages", `{"text":"","images":["`+img2["id"].(string)+`"]}`); code != 200 || msg["text"] != "" {
		t.Fatalf("image-only = %d %v", code, msg)
	}
}

// C3: wrong type and over-size uploads are refused with a readable reason.
func TestChatImageValidation(t *testing.T) {
	c, _ := imageServer(t, provider.Mock{})
	if code, body := c.upload("group:mist-tide", "notes.txt", []byte("just some text, not an image")); code != 415 || !strings.Contains(body["error"].(map[string]any)["message"].(string), "PNG、JPEG、WebP 或 GIF") {
		t.Fatalf("text upload = %d %v", code, body)
	}
	// A file named .png whose bytes are not an image is still refused.
	if code, _ := c.upload("group:mist-tide", "fake.png", []byte("<html>hi</html>")); code != 415 {
		t.Fatalf("fake png = %d", code)
	}
	big := append(pngBytes(t, 4, 4), make([]byte, store.MaxImageBytes)...)
	if code, body := c.upload("group:mist-tide", "huge.png", big); code != 413 || !strings.Contains(body["error"].(map[string]any)["message"].(string), "10 MB") {
		t.Fatalf("big upload = %d %v", code, body)
	}
	if code, _ := c.upload("nope", "a.png", pngBytes(t, 2, 2)); code != 404 {
		t.Fatalf("bad conversation = %d", code)
	}
	ids := []string{}
	for i := 0; i < 5; i++ {
		_, b := c.upload("group:mist-tide", "a.png", pngBytes(t, 2, 2))
		ids = append(ids, `"`+b["id"].(string)+`"`)
	}
	if code, _, _ := c.do("POST", "/api/v1/conversations/group:mist-tide/messages", `{"text":"five","images":[`+strings.Join(ids, ",")+`]}`); code != 400 {
		t.Fatalf("five images = %d", code)
	}
	// An image from another conversation cannot be borrowed.
	_, other := c.upload("pm:mist-tide", "a.png", pngBytes(t, 2, 2))
	if code, _, _ := c.do("POST", "/api/v1/conversations/group:mist-tide/messages", `{"text":"x","images":["`+other["id"].(string)+`"]}`); code != 400 {
		t.Fatalf("foreign image = %d", code)
	}
}

// C4: a model that cannot read images refuses the send before anything is stored, with a readable reason.
func TestChatImagesRefusedWithoutVision(t *testing.T) {
	c, _ := imageServer(t, provider.New("http://127.0.0.1:1", "sk", "text-only-model", 0, 0))
	_, img := c.upload("group:mist-tide", "a.png", pngBytes(t, 2, 2))
	_, _, before := c.do("GET", "/api/v1/conversations/group:mist-tide/messages", "")
	code, body, _ := c.do("POST", "/api/v1/conversations/group:mist-tide/messages", `{"text":"保留我","images":["`+img["id"].(string)+`"]}`)
	e, _ := body["error"].(map[string]any)
	if code != 422 || e["code"] != "IMAGES_UNSUPPORTED" || !strings.Contains(e["message"].(string), "不支持图片") || !strings.Contains(e["message"].(string), "文字已保留") {
		t.Fatalf("send = %d %v", code, body)
	}
	_, _, after := c.do("GET", "/api/v1/conversations/group:mist-tide/messages", "")
	if len(after) != len(before) {
		t.Fatalf("a message was stored: %d -> %d", len(before), len(after))
	}
	// Text alone still goes through, and the image can still be used later.
	if code, _, _ := c.do("POST", "/api/v1/conversations/group:mist-tide/messages", `{"text":"保留我"}`); code != 200 {
		t.Fatalf("text only = %d", code)
	}
}

func TestFeedbackImages(t *testing.T) {
	c, _ := imageServer(t, provider.Mock{})
	const feedback = "/api/v1/tasks/T-91022/feedback"
	if status, res, _ := c.do("POST", feedback, `{"text":"调整间距","images":["1","2","3","4","5"]}`); status != 400 || !strings.Contains(res["error"].(map[string]any)["message"].(string), "最多 4 张") {
		t.Fatalf("limit: %d %v", status, res)
	}
	_, img := c.upload("group:mist-tide", "间距.png", pngBytes(t, 20, 10))
	id := img["id"].(string)
	if status, res, _ := c.do("POST", feedback, `{"text":"调整间距","images":["`+id+`"]}`); status != 200 {
		t.Fatalf("feedback: %d %v", status, res)
	}
	status, res, _ := c.do("GET", "/api/v1/prototypes/P-9", "")
	images, _ := res["feedbackImages"].([]any)
	if status != 200 || res["feedback"] != "调整间距" || len(images) != 1 || images[0].(map[string]any)["id"] != id {
		t.Fatalf("prototype: %d %v", status, res)
	}
}

// fixedModels gives every project the same PM model.
type fixedModels struct{ p provider.Provider }

func (f fixedModels) PM(string) provider.Provider     { return f.p }
func (f fixedModels) AssistName() (key, name string) { return "", "" }
