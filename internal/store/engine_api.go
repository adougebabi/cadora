package store

import (
	"database/sql"
	"time"

	"cadora/internal/engine"
)

// apiManualPause is how long an API account stays paused for an invalid key or an empty balance: those do
// not fix themselves, so there is no automatic retry. A new key in Settings, or lifting the limit, resumes.
const apiManualPause = 365 * 24 * time.Hour

func apiManualSource(source string) bool { return source == "api_auth" || source == "api_balance" }

type EngineAPIView struct {
	HasKey  bool   `json:"hasKey"`
	BaseURL string `json:"baseUrl"`
	Model   string `json:"model"`
	// KeyMasked: the saved key masked (API engine only), so the person can tell which key is saved.
	KeyMasked string `json:"keyMasked,omitempty"`
	Ready     bool   `json:"ready"`
	Protocol  string `json:"protocol"`
}

type EngineAPIInput struct {
	// Protocol: the API engine's interface format, anthropic or openai (OpenAI-compatible).
	Protocol string `json:"protocol"`
	Key      string `json:"key"`
	ClearKey bool   `json:"clearKey"`
	BaseURL  string `json:"baseUrl"`
	Model    string `json:"model"`
}

func (s *Store) SaveEngineAPI(key string, in EngineAPIInput) (*EngineAPIView, error) {
	if key == engine.APIEngineKey {
		return s.saveAPIEngine(in)
	}
	return nil, fail(410, "GONE", "该操作已下线，请使用独立的 API 引擎")
}

func redactSpec(sp RunSpec) RunSpec {
	if sp.Engine.API != nil {
		c := *sp.Engine.API
		c.Key = ""
		sp.Engine.API = &c
	}
	return sp
}

// apiLimitText is the plain-words cause of an API account's pause, for chat and the task.
func apiLimitText(source string) (why, when string, ok bool) {
	switch source {
	case "api_auth":
		return "API key 无效", "我先停在这里，到「设置 → 引擎」换一个有效的 API key，保存后自动继续", true
	case "api_balance":
		return "API 余额不足", "我先停在这里，充值后到「设置 → 引擎」重新保存 API key 或在这里解除限制即可继续", true
	case "api_rate_limit":
		return "触发了 API 限流", "", true
	}
	return "", "", false
}

func apiSourceText(source string) string {
	switch source {
	case "api_auth":
		return "模型 API 拒绝了 API key（无效或没有权限），不会自动重试"
	case "api_balance":
		return "模型 API 报告账户余额不足，不会自动重试"
	case "api_rate_limit":
		return "模型 API 返回 429 限流"
	}
	return ""
}

// dbq is a *sql.DB or *sql.Tx.
type dbq interface {
	QueryRow(query string, args ...any) *sql.Row
	Query(query string, args ...any) (*sql.Rows, error)
}
