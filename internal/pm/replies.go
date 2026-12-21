package pm

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"cadora/internal/model"
	"cadora/internal/provider"
)

// Quoted replies (2026-12-21): when one turn answers several of his messages (sent in a row, or while PM was
// working), PM answers them one by one, each reply quoting the message it answers, so he can send a batch
// at once instead of waiting for each answer. PM marks the parts <reply to="#k">…</reply>; the system turns
// them into separate messages quoting message k. One message gets one plain reply, as before.

// replyTag is one quoted part of PM's answer.
var replyTag = regexp.MustCompile(`(?s)<reply\s+to\s*=\s*"([^"]*)"\s*>(.*?)</reply>`)

// openReplyTag / closeReplyTag are what plainReply removes while a reply streams or when it is not split.
var (
	openReplyTag  = regexp.MustCompile(`<reply\s+to\s*=\s*"[^"]*"\s*>`)
	closeReplyTag = regexp.MustCompile(`</reply>`)
)

type replyPart struct {
	text    string
	replyTo string // the message it quotes ("" for none)
}

// batchNote tells PM which messages this turn answers and how to answer them one by one.
func batchNote(batch []*model.Message) provider.Message {
	var b strings.Builder
	fmt.Fprintf(&b, "这一轮要回他连着发的 %d 条消息：\n", len(batch))
	for i, m := range batch {
		fmt.Fprintf(&b, "#%d「%s」\n", i+1, truncate(strings.TrimSpace(chatText(*m)), 60))
	}
	b.WriteString(`逐条回他：每条的回复用 <reply to="#序号">…</reply> 包起来，只回那一条说的事（做了什么、建了什么、哪里还要他补充），系统会把每段拆成一条引用原消息的回复。几条说的是同一件事就合成一段，to 写成 "#1,#3"。标签外不要再写别的。`)
	return provider.Message{Role: "system", Content: b.String()}
}

// splitReplies turns PM's answer into one reply per quoted part. Text outside the tags joins the first part;
// an answer without tags stays one reply, quoting nothing.
func splitReplies(reply string, batch []*model.Message) []replyPart {
	matches := replyTag.FindAllStringSubmatchIndex(reply, -1)
	if len(matches) == 0 {
		return []replyPart{{text: plainReply(reply)}}
	}
	var parts []replyPart
	var outside strings.Builder
	last := 0
	for _, m := range matches {
		outside.WriteString(reply[last:m[0]])
		last = m[1]
		text := strings.TrimSpace(reply[m[4]:m[5]])
		if text == "" {
			continue
		}
		parts = append(parts, replyPart{text: text, replyTo: quotedID(reply[m[2]:m[3]], batch)})
	}
	outside.WriteString(reply[last:])
	if extra := strings.TrimSpace(outside.String()); extra != "" {
		if len(parts) == 0 {
			return []replyPart{{text: extra}}
		}
		parts[0].text = extra + "\n\n" + parts[0].text
	}
	if len(parts) == 0 {
		return []replyPart{{text: plainReply(reply)}}
	}
	return parts
}

// quotedID is the message a part answers: the first "#k" in to= that names one of the batch.
func quotedID(to string, batch []*model.Message) string {
	for _, f := range strings.FieldsFunc(to, func(r rune) bool { return r == ',' || r == '，' || r == ' ' }) {
		k, err := strconv.Atoi(strings.TrimPrefix(strings.TrimSpace(f), "#"))
		if err == nil && k >= 1 && k <= len(batch) {
			return batch[k-1].ID
		}
	}
	return ""
}

// plainReply is the answer without reply tags (while it streams, or when it is not split).
func plainReply(s string) string {
	s = openReplyTag.ReplaceAllString(s, "")
	s = closeReplyTag.ReplaceAllString(s, "\n\n")
	return strings.TrimSpace(s)
}

// summarizeLater rewrites the rolling summary in the background, so his next message does not wait for it.
// One summary per project at a time; Wait covers it (tests).
func (a *Agent) summarizeLater(projectID string) {
	a.mu.Lock()
	if a.summarizing == nil {
		a.summarizing = map[string]bool{}
	}
	if a.summarizing[projectID] {
		a.mu.Unlock()
		return
	}
	a.summarizing[projectID] = true
	a.mu.Unlock()
	a.pending.Add(1)
	go func() {
		defer a.pending.Done()
		defer func() {
			a.mu.Lock()
			delete(a.summarizing, projectID)
			a.mu.Unlock()
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		a.maybeSummarize(ctx, projectID)
	}()
}
