package engine

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"cadora/internal/modelhttp"
)

// apiProbeTimeout bounds one connectivity test so the settings page gets an answer quickly.
var apiProbeTimeout = 20 * time.Second

// ProbeAPI checks that an API engine instance answers: one tiny request (one token) in its interface
// format, no retries. nil means the API accepted the key and the model. The error never contains the key:
// the API's own message is redacted, and the summary names the cause in a few words (APIError.Reason).
func ProbeAPI(ctx context.Context, c APIConfig) error {
	if missing := APIEngineMissing(c); len(missing) > 0 {
		return fmt.Errorf("配置不完整，缺 %s，没有发出请求", strings.Join(missing, "、"))
	}
	protocol := NormalizeProtocol(c.Protocol)
	base := strings.TrimRight(strings.TrimSpace(c.BaseURL), "/")
	key, model := strings.TrimSpace(c.Key), strings.TrimSpace(c.Model)
	ctx, cancel := context.WithTimeout(ctx, apiProbeTimeout)
	defer cancel()
	h := apiHTTP{client: modelhttp.Client(apiProbeTimeout), key: key, protocol: protocol, sleep: sleepCtx}
	h.url = base + "/chat/completions"
	if protocol == "anthropic" {
		h.url = base + "/v1/messages"
	}
	body := map[string]any{"model": model, "max_tokens": 1, "messages": []map[string]any{{"role": "user", "content": "ping"}}}
	_, err := h.post(ctx, body)
	if err == nil {
		return nil
	}
	if errors.Is(err, context.DeadlineExceeded) || ctx.Err() != nil {
		return fmt.Errorf("连接超时（%s 内没有回应），请检查 Base URL 和网络", apiProbeTimeout)
	}
	var ae *APIError
	if errors.As(err, &ae) {
		if ae.Status == 0 {
			return fmt.Errorf("连不上接口地址：%s", shorten(redact(ae.Message, key), 200))
		}
		return fmt.Errorf("%s（HTTP %d）：%s", ae.Reason(), ae.Status, shorten(redact(ae.Message, key), 200))
	}
	return errors.New(shorten(redact(err.Error(), key), 200))
}
