package store

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"  // register decoders for DecodeConfig
	_ "image/jpeg" //
	_ "image/png"  //
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// MaxImageBytes caps one chat image (design t-13: 10 MB per image).
const MaxImageBytes = 10 << 20

// MaxMessageImages is how many images one message may carry.
const MaxMessageImages = 4

// imageTypes are the formats chat accepts, keyed by sniffed MIME type.
var imageTypes = map[string]string{"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}

// Image is a chat image stored as its own object. Messages refer to it by ID only.
type Image struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Mime   string `json:"mime"`
	Size   int64  `json:"size"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

// AddImage stores an image the person is about to send in a conversation. The bytes are checked by content,
// not by the name the browser gave: only PNG, JPEG, WebP and GIF up to MaxImageBytes are kept.
func (s *Store) AddImage(conversationID, name string, data []byte) (*Image, error) {
	if !validConversation(conversationID) {
		return nil, fail(404, "NOT_FOUND", "conversation %s not found", conversationID)
	}
	name = cleanImageName(name)
	if len(data) == 0 {
		return nil, fail(400, "INVALID", "「%s」是空文件，换一张图片再试", name)
	}
	if len(data) > MaxImageBytes {
		return nil, fail(413, "TOO_LARGE", "「%s」超过 %d MB，压缩或截取一部分后再发", name, MaxImageBytes>>20)
	}
	mime := sniffImage(data)
	ext, ok := imageTypes[mime]
	if !ok {
		return nil, fail(415, "UNSUPPORTED_TYPE", "「%s」不是支持的图片格式，只能发 PNG、JPEG、WebP 或 GIF", name)
	}
	w, h := imageSize(mime, data)
	img := &Image{Name: name, Mime: mime, Size: int64(len(data)), Width: w, Height: h}
	err := s.write(nil, func(tx *sql.Tx) error {
		id, err := nextFreeID(tx, "image", "I-", "images")
		if err != nil {
			return err
		}
		img.ID = id
		dir := filepath.Join(s.dataDir(), "images")
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return err
		}
		path := filepath.Join(dir, id+ext)
		if err := os.WriteFile(path, data, 0o600); err != nil {
			return err
		}
		sum := sha256.Sum256(data)
		_, err = tx.Exec("INSERT INTO images(id,conversation_id,name,mime,path,sha256,size,width,height,created) VALUES(?,?,?,?,?,?,?,?,?,?)",
			id, conversationID, name, mime, path, hex.EncodeToString(sum[:]), len(data), w, h, s.now())
		return err
	})
	if err != nil {
		return nil, err
	}
	return img, nil
}

// ImageFile returns where an image's bytes are and its metadata, for serving it.
func (s *Store) ImageFile(id string) (string, *Image, error) {
	return s.ReadDB(context.Background(), "image", id).ImageFile(id)
}

func (s DBReader) ImageFile(id string) (path string, img *Image, err error) {
	img = &Image{}
	err = s.scan("SELECT id,name,mime,size,width,height,path FROM images WHERE id=?", []any{id}, &img.ID, &img.Name, &img.Mime, &img.Size, &img.Width, &img.Height, &path)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, notFound("image", id)
	}
	return path, img, err
}

// ImageData reads an image's bytes (PM passes them to a model that can see images).
func (s *Store) ImageData(id string) (mime string, data []byte, err error) {
	path, img, err := s.ImageFile(id)
	if err != nil {
		return "", nil, err
	}
	data, err = os.ReadFile(path)
	return img.Mime, data, err
}

// ImageIDs returns the image references a stored message body carries (ids, or objects with an id).
func ImageIDs(body map[string]any) []string {
	raw, _ := body["images"].([]any)
	var out []string
	for _, v := range raw {
		switch x := v.(type) {
		case string:
			out = append(out, x)
		case map[string]any:
			if id, _ := x["id"].(string); id != "" {
				out = append(out, id)
			}
		}
	}
	switch x := body["images"].(type) {
	case []string:
		out = append(out, x...)
	case []Image:
		for _, img := range x {
			out = append(out, img.ID)
		}
	}
	return out
}

// claimImages checks that the images can go on a new message in this conversation and links them to it.
func claimImages(tx *sql.Tx, conversationID, messageID string, ids []string) error {
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			return fail(400, "INVALID", "同一张图片 %s 不能在一条消息里发两次", id)
		}
		seen[id] = true
		var conv, owner string
		err := tx.QueryRow("SELECT conversation_id, message_id FROM images WHERE id=?", id).Scan(&conv, &owner)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && conv != conversationID) {
			return fail(400, "INVALID", "图片 %s 不存在或不属于这个对话，重新添加后再发", id)
		}
		if err != nil {
			return err
		}
		if owner != "" && owner != messageID {
			return fail(409, "STATE", "图片 %s 已经发过了，重新添加后再发", id)
		}
		if _, err := tx.Exec("UPDATE images SET message_id=? WHERE id=?", messageID, id); err != nil {
			return err
		}
	}
	return nil
}

// expandImages swaps a message's image ids for their metadata, for the app. The stored body keeps ids only.
func (s *Store) expandImages(m *model.Message) {
	s.ReadDB(context.Background(), "message_images", "").expandImages(m)
}

func (s DBReader) expandImages(m *model.Message) {
	ids := ImageIDs(m.Body)
	if len(ids) == 0 {
		return
	}
	list := make([]Image, 0, len(ids))
	for _, id := range ids {
		if _, img, err := s.ImageFile(id); err == nil {
			list = append(list, *img)
		} else {
			list = append(list, Image{ID: id, Name: id})
		}
	}
	body := make(map[string]any, len(m.Body))
	for k, v := range m.Body {
		body[k] = v
	}
	body["images"] = list
	m.Body = body
}

func cleanImageName(name string) string {
	name = strings.TrimSpace(filepath.Base(strings.ReplaceAll(name, "\\", "/")))
	name = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, name)
	if name == "" || name == "." || name == "/" {
		name = "image"
	}
	if utf8.RuneCountInString(name) > 120 {
		r := []rune(name)
		name = string(r[:60]) + "…" + string(r[len(r)-59:])
	}
	return name
}

func sniffImage(data []byte) string {
	if len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP" {
		return "image/webp"
	}
	return http.DetectContentType(data)
}

// imageSize reads the pixel size from the header (0×0 when it cannot be read; the app then falls back to a square).
func imageSize(mime string, data []byte) (int, int) {
	if mime == "image/webp" {
		return webpSize(data)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return 0, 0
	}
	return cfg.Width, cfg.Height
}

// webpSize parses the VP8 / VP8L / VP8X header (the standard library has no WebP decoder).
func webpSize(b []byte) (int, int) {
	if len(b) < 30 {
		return 0, 0
	}
	switch string(b[12:16]) {
	case "VP8 ":
		if b[23] != 0x9d || b[24] != 0x01 || b[25] != 0x2a {
			return 0, 0
		}
		return int(binary.LittleEndian.Uint16(b[26:28]) & 0x3fff), int(binary.LittleEndian.Uint16(b[28:30]) & 0x3fff)
	case "VP8L":
		if b[20] != 0x2f {
			return 0, 0
		}
		bits := binary.LittleEndian.Uint32(b[21:25])
		return int(bits&0x3fff) + 1, int((bits>>14)&0x3fff) + 1
	case "VP8X":
		w := int(b[24]) | int(b[25])<<8 | int(b[26])<<16
		h := int(b[27]) | int(b[28])<<8 | int(b[29])<<16
		return w + 1, h + 1
	}
	return 0, 0
}

// ImagesNote is how a message's images read where only text fits (model context, conversation previews).
func ImagesNote(n int) string { return fmt.Sprintf("［图片 %d 张］", n) }

// RawMessageBody returns a message's body exactly as stored (tests check what is kept).
func (s *Store) RawMessageBody(id string) string {
	var body string
	s.db.QueryRow("SELECT body FROM messages WHERE id=?", id).Scan(&body)
	return body
}

// MaxTaskImages is how many reference images one task carries.
const MaxTaskImages = 8

// projectImages checks that every image was sent in one of the project's conversations and drops
// duplicates; the IDs come from PM (a model), so unknown ones are refused rather than trusted.
func (s *Store) projectImages(projectID string, ids []string) ([]string, error) {
	var out []string
	seen := map[string]bool{}
	for _, id := range ids {
		if id = strings.TrimSpace(id); id == "" || seen[id] {
			continue
		}
		seen[id] = true
		var conv string
		if err := s.db.QueryRow("SELECT conversation_id FROM images WHERE id=?", id).Scan(&conv); err != nil {
			return nil, fail(400, "INVALID", "没有图片 %s", id)
		}
		if _, p, _ := strings.Cut(conv, ":"); p != projectID {
			return nil, fail(400, "INVALID", "图片 %s 不是这个项目里发的", id)
		}
		out = append(out, id)
	}
	if len(out) > MaxTaskImages {
		return nil, fail(400, "INVALID", "一个任务最多带 %d 张参考图", MaxTaskImages)
	}
	return out, nil
}

// refImages are a task's reference images as run files (refs/<n>-<id>.<ext>) and the brief section that
// points the bot at them.
func refImages(tx *sql.Tx, taskID, kind string) ([]RunFile, string) {
	var raw string
	tx.QueryRow("SELECT ref_images FROM tasks WHERE id=?", taskID).Scan(&raw)
	var ids []string
	decodeJSON(raw, &ids)
	var files []RunFile
	var b strings.Builder
	b.WriteString("## 参考图\n")
	if kind == "design" {
		b.WriteString("他提需求时给了下面这些图（设计稿或截图）。打开图片文件本身看，界面的布局、信息层级、配色、间距和文案都以图为准，尽量还原；图里看不清或和现有规范冲突的地方，按规范做，并在说明里写出和图不一样的地方。\n")
	} else {
		b.WriteString("他提需求时给了下面这些图（设计稿或截图）。打开图片文件本身看：已经确认过设计的，以确认的设计为准，这些图作参考；没有设计环节的，界面照着图做。\n")
	}
	for i, id := range ids {
		var mime string
		if err := tx.QueryRow("SELECT mime FROM images WHERE id=?", id).Scan(&mime); err != nil {
			continue
		}
		path := fmt.Sprintf("refs/%d-%s%s", i+1, id, imageTypes[mime])
		files = append(files, RunFile{ArtifactID: id, Path: path})
		fmt.Fprintf(&b, "- {{file:%s}}\n", path)
	}
	if len(files) == 0 {
		return nil, ""
	}
	return files, b.String() + "\n"
}

// MessageConversation is the conversation a message is in ("" when there is no such message).
func (s *Store) MessageConversation(id string) string {
	var conv string
	s.db.QueryRow("SELECT conversation_id FROM messages WHERE id=?", id).Scan(&conv)
	return conv
}
