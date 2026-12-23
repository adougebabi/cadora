package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"cadora/internal/modelhttp"
)

// An answer is never cut short on purpose: each request asks for as many output tokens as the model can write.
// Billing counts only the tokens written, so a high cap costs nothing on a short answer. The cap is still sent
// because the Anthropic API requires it and OpenAI-compatible servers otherwise apply their own default, which
// is often far below what the model can do (a few thousand tokens).

// outputCap is the output limit one request carries and the field it goes in.
type outputCap struct {
	N     int
	Field string // "max_tokens", or "max_completion_tokens" for OpenAI models that refuse the older name
}

// learnedCaps keeps, per endpoint and model, a cap a server said was too high, so later requests start from
// the accepted value instead of being refused again.
var learnedCaps sync.Map // endpoint+"|"+model -> outputCap

// noThinkingParam remembers endpoint+model+param pairs that rejected a thinking/reasoning parameter.
var noThinkingParam sync.Map // endpoint+"|"+model+"|"+param -> true

// optionalParam is a top-level body field the request can do without (thinking, effort): when the server
// refuses a request naming it (Match, or Name when empty), it is dropped and left out of later requests.
type optionalParam struct {
	Name  string
	Value any
	Match string
}

type requestOptions struct {
	MaxTokens int
	Optional  []optionalParam
}

// setOptional puts the params that are still sent into body, removing every other optional field.
func setOptional(body map[string]any, all, send []optionalParam) {
	for _, p := range all {
		delete(body, p.Name)
	}
	for _, p := range send {
		body[p.Name] = p.Value
	}
}

// defaultOutputCap is the most a known model writes in one answer; unknown models start at 32K and are lowered
// on the first refusal.
func defaultOutputCap(model string) int {
	m := strings.ToLower(model)
	switch {
	case strings.Contains(m, "claude-3-5") || strings.Contains(m, "claude-3.5"):
		return 8192
	case strings.Contains(m, "claude-3-7") || strings.Contains(m, "claude-3.7"):
		return 64000
	case strings.Contains(m, "claude-3"):
		return 4096
	case strings.Contains(m, "claude-opus-4-0"), strings.Contains(m, "claude-opus-4-1"), strings.Contains(m, "claude-opus-4-2025"):
		return 32000
	case strings.Contains(m, "claude-opus-4-6"), strings.Contains(m, "claude-opus-5"), strings.Contains(m, "claude-sonnet-5"),
		strings.Contains(m, "claude-fable"):
		return 128000
	case strings.Contains(m, "claude"):
		return 64000
	case strings.Contains(m, "deepseek-reasoner"):
		return 65536
	case strings.Contains(m, "deepseek"):
		return 8192
	case strings.HasPrefix(m, "gpt-5"):
		return 128000
	case strings.HasPrefix(m, "o1"), strings.HasPrefix(m, "o3"), strings.HasPrefix(m, "o4"):
		return 100000
	case strings.HasPrefix(m, "gpt-4.1"):
		return 32768
	case strings.HasPrefix(m, "gpt-4o"):
		return 16384
	}
	return 32768
}

func capFor(endpoint, model, field string) outputCap {
	if v, ok := learnedCaps.Load(endpoint + "|" + model); ok {
		return v.(outputCap)
	}
	return outputCap{N: defaultOutputCap(model), Field: field}
}

// minOutputCap is the floor: below it a refusal is not about the cap and is passed on.
const minOutputCap = 4096

var (
	numberRE  = regexp.MustCompile(`\d{4,}`)
	contextRE = regexp.MustCompile(`(\d{3,})\s*\+\s*(\d{3,})\s*>\s*(\d{3,})`) // "input + max_tokens > context window"
)

// lowerCap reads a refused request. When the refusal is about the output cap it returns the cap to try next
// and whether that cap holds for later requests too (a context-window refusal depends on this prompt only).
func lowerCap(err error, c outputCap) (next outputCap, remember, ok bool) {
	he, isHTTP := err.(*HTTPError)
	if !isHTTP || (he.Status != 400 && he.Status != 422) {
		return c, false, false
	}
	body := strings.ToLower(he.Body)
	if c.Field == "max_tokens" && strings.Contains(body, "max_completion_tokens") && strings.Contains(body, "max_tokens") &&
		(strings.Contains(body, "unsupported") || strings.Contains(body, "not supported")) {
		return outputCap{N: c.N, Field: "max_completion_tokens"}, true, true
	}
	if !strings.Contains(body, "max_tokens") && !strings.Contains(body, "max_completion_tokens") &&
		!strings.Contains(body, "max_output_tokens") && !strings.Contains(body, "output tokens") {
		return c, false, false
	}
	if m := contextRE.FindStringSubmatch(body); m != nil {
		input, _ := strconv.Atoi(m[1])
		window, _ := strconv.Atoi(m[3])
		if n := window - input - 1000; n >= minOutputCap && n < c.N {
			return outputCap{N: n, Field: c.Field}, false, true
		}
		return c, false, false
	}
	// The largest number below the cap the server names is the model's limit ("at most 16384 tokens",
	// "valid range [1, 8192]", "64000 > 32000, which is the maximum").
	best := 0
	for _, s := range numberRE.FindAllString(body, -1) {
		if n, err := strconv.Atoi(s); err == nil && n < c.N && n > best {
			best = n
		}
	}
	if best >= 1024 {
		return outputCap{N: best, Field: c.Field}, true, true
	}
	if c.N/2 >= minOutputCap {
		return outputCap{N: c.N / 2, Field: c.Field}, true, true
	}
	return c, false, false
}

func isParamRefusal(err error, param string) bool {
	he, isHTTP := err.(*HTTPError)
	if !isHTTP || (he.Status != 400 && he.Status != 422) {
		return false
	}
	return strings.Contains(strings.ToLower(he.Body), strings.ToLower(param))
}

// postCapped sends a request built for an output cap (and optional thinking/effort parameters), lowering
// the cap or dropping an unsupported optional parameter while the server refuses it.
func postCapped(endpoint, model, field string, opts requestOptions, send func(outputCap, []optionalParam) (*http.Response, error)) (*http.Response, error) {
	c := capFor(endpoint, model, field)
	if opts.MaxTokens > 0 && c.N > opts.MaxTokens {
		c.N = opts.MaxTokens
	}
	var params []optionalParam
	for _, p := range opts.Optional {
		if _, rejected := noThinkingParam.Load(endpoint + "|" + model + "|" + p.Name); !rejected {
			params = append(params, p)
		}
	}
	for try := 0; ; try++ {
		res, err := send(c, params)
		if err == nil || try == 4+len(opts.Optional) {
			if try > 0 {
				log.Printf("provider: postCapped %s model=%s succeeded=%v after %d retries (cap=%s:%d optional=%d)",
					endpoint, model, err == nil, try, c.Field, c.N, len(params))
			}
			return res, err
		}
		if i := refusedParam(err, params); i >= 0 {
			noThinkingParam.Store(endpoint+"|"+model+"|"+params[i].Name, true)
			params = append(params[:i:i], params[i+1:]...)
			continue
		}
		next, remember, ok := lowerCap(err, c)
		if !ok {
			return res, err
		}
		if remember {
			learnedCaps.Store(endpoint+"|"+model, next)
		}
		c = next
	}
}

// refusedParam is the index of the optional param a refusal names (-1: none).
func refusedParam(err error, params []optionalParam) int {
	for i, p := range params {
		match := p.Match
		if match == "" {
			match = p.Name
		}
		if isParamRefusal(err, match) {
			return i
		}
	}
	return -1
}

// Long answers take minutes, so no request has a fixed total timeout. A streamed answer is cut only when the
// server goes quiet for streamIdle; a one-piece answer arrives all at once and gets oneShotTimeout. The caller's
// context still bounds both.
const (
	streamIdle     = 120 * time.Second
	oneShotTimeout = 10 * time.Minute
)

var streamClient = modelhttp.Client(0)
var oneShotClient = modelhttp.Client(oneShotTimeout)

// drainLimit is how much of a stream's unread tail Close reads so the connection can go back to the pool
// (readers stop at message_stop or [DONE]; an HTTP/1.1 body closed before its end loses its connection).
const drainLimit = 4 << 10

// watch gives a streamed request an idle watchdog: the returned context is cancelled once nothing has been read
// for idle; call the returned wrap on the response body so each read pushes the deadline back.
func watch(ctx context.Context, idle time.Duration) (context.Context, func(io.ReadCloser) io.ReadCloser, context.CancelFunc) {
	ctx, cancel := context.WithCancel(ctx)
	timer := time.AfterFunc(idle, cancel)
	stop := func() { timer.Stop(); cancel() }
	wrap := func(body io.ReadCloser) io.ReadCloser {
		return &idleBody{ReadCloser: body, timer: timer, idle: idle, stop: stop}
	}
	return ctx, wrap, stop
}

type idleBody struct {
	io.ReadCloser
	timer *time.Timer
	idle  time.Duration
	stop  func()
}

func (b *idleBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if n > 0 {
		b.timer.Reset(b.idle)
	}
	return n, err
}

func (b *idleBody) Close() error {
	// Draining must not hang on a server that keeps the stream open: give it a second, then the watchdog cuts.
	b.timer.Reset(time.Second)
	_, _ = io.Copy(io.Discard, io.LimitReader(b.ReadCloser, drainLimit))
	err := b.ReadCloser.Close()
	b.stop()
	return err
}

// sendJSON posts body and returns the 200 response (its body still to read) or an *HTTPError. A streamed
// request gets the idle watchdog; custom, when set, replaces the default clients (tests).
func sendJSON(ctx context.Context, custom *http.Client, url string, header http.Header, body map[string]any, stream bool) (*http.Response, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	client := custom
	stop := func() {}
	var wrap func(io.ReadCloser) io.ReadCloser
	if stream {
		ctx, wrap, stop = watch(ctx, streamIdle)
		if client == nil {
			client = streamClient
		}
	} else if client == nil {
		client = oneShotClient
	}
	hr, err := http.NewRequestWithContext(ctx, "POST", url, bytes.NewReader(raw))
	if err != nil {
		stop()
		return nil, err
	}
	hr.Header = header.Clone()
	start := time.Now()
	res, err := client.Do(hr)
	ttfb := time.Since(start)
	if err != nil {
		stop()
		log.Printf("provider: POST %s stream=%v bytes=%d ttfb=%s err=%v", url, stream, len(raw), ttfb.Round(time.Millisecond), err)
		return nil, err
	}
	if res.StatusCode != 200 {
		defer stop()
		defer res.Body.Close()
		out, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
		log.Printf("provider: POST %s stream=%v bytes=%d status=%d ttfb=%s", url, stream, len(raw), res.StatusCode, ttfb.Round(time.Millisecond))
		return nil, &HTTPError{Status: res.StatusCode, Body: strings.TrimSpace(string(out))}
	}
	if ttfb >= 2*time.Second {
		log.Printf("provider: slow TTFB POST %s stream=%v bytes=%d status=200 ttfb=%s", url, stream, len(raw), ttfb.Round(time.Millisecond))
	}
	if wrap != nil {
		res.Body = wrap(res.Body)
	}
	return res, nil
}
