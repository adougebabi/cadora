// Package ghissue is a small, standard-library GitHub Issues client.
package ghissue

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

const (
	defaultBaseURL = "https://api.github.com"
	apiVersion     = "2022-11-28"
	maxBodyBytes   = 8 << 20
)

// Client calls the GitHub REST API. Empty BaseURL and nil HTTP use GitHub's
// public API and a standard client with a 15 second timeout.
type Client struct {
	BaseURL string
	Token   string
	HTTP    *http.Client
}

// Error is a safe, user-facing GitHub failure. Raw is redacted and capped.
type Error struct {
	Code    string
	Message string
	Raw     string
	RetryAt time.Time
}

func (e *Error) Error() string { return e.Message }

// Issue is the portion of a GitHub issue returned by the client.
type Issue struct {
	Number int    `json:"number"`
	Title  string `json:"title"`
	Body   string `json:"body"`
	State  string `json:"state"`
	// StateReason says why an issue was closed: completed, not_planned or duplicate.
	StateReason string    `json:"state_reason"`
	URL         string    `json:"html_url"`
	UpdatedAt   time.Time `json:"updated_at"`
	Labels      []struct {
		Name string `json:"name"`
	} `json:"labels,omitempty"`
	PullRequest json.RawMessage `json:"pull_request,omitempty"`
}

// CheckResult describes the public repository and token expiration header.
type CheckResult struct {
	Reachable  bool      `json:"reachable"`
	HasIssues  bool      `json:"has_issues"`
	ExpiresAt  time.Time `json:"expires_at,omitempty"`
	Expiration string    `json:"-"`
}

// Create creates an issue with the given title, body and labels.
func (c *Client) Create(ctx context.Context, repo, title, body string, labels []string) (*Issue, error) {
	payload, _ := json.Marshal(struct {
		Title  string   `json:"title"`
		Body   string   `json:"body"`
		Labels []string `json:"labels"`
	}{title, body, labels})
	var issue Issue
	if err := c.do(ctx, http.MethodPost, repoPath(repo)+"/issues", payload, &issue, true, nil); err != nil {
		return nil, err
	}
	return &issue, nil
}

// Get reads one issue.
func (c *Client) Get(ctx context.Context, repo string, number int) (*Issue, error) {
	var issue Issue
	if err := c.do(ctx, http.MethodGet, fmt.Sprintf("%s/issues/%d", repoPath(repo), number), nil, &issue, false, nil); err != nil {
		return nil, err
	}
	return &issue, nil
}

// FindMarker searches recent issues, newest update first, for marker in the
// issue body. Pull requests are skipped. A fifth page with a next link is an
// error because absence has not been established.
func (c *Client) FindMarker(ctx context.Context, repo, marker string, since time.Time) (*Issue, error) {
	for page := 1; page <= 5; page++ {
		q := url.Values{"state": {"all"}, "since": {""}, "per_page": {"100"}, "page": {strconv.Itoa(page)}, "sort": {"updated"}, "direction": {"desc"}}
		if !since.IsZero() {
			q.Set("since", since.UTC().Format(time.RFC3339))
		}
		var issues []Issue
		h := make(http.Header)
		if err := c.do(ctx, http.MethodGet, repoPath(repo)+"/issues?"+q.Encode(), nil, &issues, false, &h); err != nil {
			return nil, err
		}
		for i := range issues {
			if len(issues[i].PullRequest) != 0 && string(issues[i].PullRequest) != "null" {
				continue
			}
			if strings.Contains(issues[i].Body, marker) {
				return &issues[i], nil
			}
		}
		if page == 5 && hasNext(h.Get("Link")) {
			return nil, &Error{Code: "SEARCH_INCOMPLETE", Message: "GitHub issue 搜索超过页数上限，无法确认标记是否存在；请稍后重试", Raw: ""}
		}
		if !hasNext(h.Get("Link")) {
			return nil, nil
		}
	}
	return nil, nil
}

// Check reads repository metadata and reports the token expiration header.
func (c *Client) Check(ctx context.Context, repo string) (CheckResult, error) {
	var data struct {
		HasIssues bool `json:"has_issues"`
	}
	h := make(http.Header)
	if err := c.do(ctx, http.MethodGet, repoPath(repo), nil, &data, false, &h); err != nil {
		return CheckResult{}, err
	}
	r := CheckResult{Reachable: true, HasIssues: data.HasIssues, Expiration: h.Get("github-authentication-token-expiration")}
	if r.Expiration != "" {
		if t, err := http.ParseTime(r.Expiration); err == nil {
			r.ExpiresAt = t
		} else if t, err := time.Parse(time.RFC3339, r.Expiration); err == nil {
			r.ExpiresAt = t
		}
	}
	return r, nil
}

// Login reads the account name the token belongs to.
func (c *Client) Login(ctx context.Context) (string, error) {
	var user struct {
		Login string `json:"login"`
	}
	if err := c.do(ctx, http.MethodGet, "/user", nil, &user, false, nil); err != nil {
		return "", err
	}
	return user.Login, nil
}

func (c *Client) do(ctx context.Context, method, path string, body []byte, out any, creating bool, responseHeaders *http.Header) error {
	base := strings.TrimRight(strings.TrimSpace(c.BaseURL), "/")
	if base == "" {
		base = defaultBaseURL
	}
	u, err := url.Parse(base + path)
	if err != nil {
		return &Error{Code: "UNREACHABLE", Message: "GitHub 地址无效；请检查服务配置", Raw: safeRaw(err.Error(), c.Token)}
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, u.String(), bytes.NewReader(body))
	if err != nil {
		return &Error{Code: "UNREACHABLE", Message: "请求未能发出；请检查 GitHub 地址后重试", Raw: safeRaw(err.Error(), c.Token)}
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", apiVersion)
	req.Header.Set("User-Agent", "cadora")
	req.Header.Set("Authorization", "Bearer "+c.Token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	hc := c.HTTP
	if hc == nil {
		hc = &http.Client{Timeout: 15 * time.Second}
	}
	resp, err := hc.Do(req)
	if err != nil {
		return classifyTransport(err, creating, c.Token)
	}
	defer resp.Body.Close()
	data, readErr := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes+1))
	if len(data) > maxBodyBytes {
		data = data[:maxBodyBytes]
	}
	if readErr != nil {
		return classifyTransport(readErr, creating, c.Token)
	}
	if responseHeaders != nil {
		*responseHeaders = resp.Header.Clone()
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return classifyResponse(resp.StatusCode, resp.Header, data, c.Token, creating)
	}
	if out != nil {
		if err := json.Unmarshal(data, out); err != nil {
			return &Error{Code: "GITHUB_ERROR", Message: "GitHub 返回的数据无法识别；请稍后重试", Raw: safeRaw(string(data), c.Token)}
		}
	}
	return nil
}

// classifyResponse maps a GitHub HTTP response to a safe, user-facing error.
// It is intentionally independent of the network so all status handling can
// be tested deterministically.
func classifyResponse(status int, headers http.Header, body []byte, token string, creating bool) *Error {
	raw := safeRaw(string(body), token)
	e := &Error{Raw: raw}
	switch status {
	case 401:
		e.Code = "TOKEN_INVALID"
		e.Message = "GitHub 授权无效或已过期，请重新连接 GitHub 后重试"
	case 403, 429:
		if status == 429 || strings.TrimSpace(headers.Get("Retry-After")) != "" || headers.Get("X-RateLimit-Remaining") == "0" {
			e.Code = "RATE_LIMITED"
			e.RetryAt = retryAt(headers)
			when := "恢复时间暂不可知"
			if !e.RetryAt.IsZero() {
				when = "预计恢复时间：" + e.RetryAt.UTC().Format(time.RFC3339)
			}
			e.Message = "GitHub 请求受到频率限制；" + when + "，到时再重试"
		} else {
			e.Code = "NO_PERMISSION"
			e.Message = "GitHub 授权缺少执行此操作所需的权限，请检查仓库 Issues 权限"
		}
	case 404:
		e.Code = "REPO_UNAVAILABLE"
		e.Message = "目标仓库或 issue 不可访问，请检查仓库和 GitHub 授权"
	case 410:
		e.Code = "ISSUES_DISABLED"
		e.Message = "目标仓库已关闭 issue 功能；请联系仓库管理员开启"
	case 422:
		e.Code = "REJECTED"
		e.Message = "GitHub 拒绝了提交内容；请检查标题、正文和标签后修改"
	default:
		if creating && status >= 500 {
			e.Code = "UNCERTAIN"
			e.Message = "GitHub 创建请求返回服务错误，issue 可能已创建；请先按隐藏标记查找再重试"
		} else {
			e.Code = "GITHUB_ERROR"
			e.Message = "GitHub 请求失败；请稍后重试"
		}
	}
	return e
}

// classifyTransport maps a request transport failure to a safe error. DNS and
// connection refusal prove that a request was not sent; other failures during
// creation remain UNCERTAIN because GitHub may have accepted the request.
func classifyTransport(err error, creating bool, token string) *Error {
	code, msg := "UNREACHABLE", "GitHub 连接失败，请检查网络后重试"
	if creating && !definitelyNotSent(err) {
		code, msg = "UNCERTAIN", "创建请求可能已到达 GitHub，但未收到结果；请先按隐藏标记查找，确认后再重试"
	}
	return &Error{Code: code, Message: msg, Raw: safeRaw(err.Error(), token)}
}

func retryAt(h http.Header) time.Time {
	v := strings.TrimSpace(h.Get("Retry-After"))
	if v != "" {
		if sec, err := strconv.Atoi(v); err == nil && sec >= 0 {
			return time.Now().Add(time.Duration(sec) * time.Second)
		}
		if t, err := http.ParseTime(v); err == nil {
			return t
		}
	}
	if v = strings.TrimSpace(h.Get("X-RateLimit-Reset")); v != "" {
		if sec, err := strconv.ParseInt(v, 10, 64); err == nil {
			return time.Unix(sec, 0)
		}
	}
	return time.Time{}
}
func safeRaw(s, token string) string {
	if token != "" {
		s = strings.ReplaceAll(s, token, "[已隐藏]")
	}
	if len(s) > 2000 {
		s = s[:2000]
	}
	return s
}
func repoPath(repo string) string {
	parts := strings.Split(strings.Trim(repo, "/"), "/")
	for i := range parts {
		parts[i] = url.PathEscape(parts[i])
	}
	return "/repos/" + strings.Join(parts, "/")
}
func hasNext(link string) bool {
	for _, part := range strings.Split(link, ",") {
		if strings.Contains(part, `rel="next"`) {
			return true
		}
	}
	return false
}
func definitelyNotSent(err error) bool {
	var dns *net.DNSError
	if errors.As(err, &dns) {
		return true
	}
	var op *net.OpError
	if errors.As(err, &op) && (errors.Is(op.Err, syscall.ECONNREFUSED) || errors.Is(op.Err, syscall.ENETUNREACH) || errors.Is(op.Err, syscall.EHOSTUNREACH)) {
		return true
	}
	return false
}

const (
	manualURLMax      = 8000
	truncatedNotice   = "（内容过长已截断，请从 Cadora 复制全文粘贴）"
	defaultManualRepo = "adougebabi/cadora"
)

// ParseGitHubRepo extracts an owner/repo slug from a GitHub repository slug or
// SSH/HTTPS git remote URL, stripping any trailing .git suffix.
func ParseGitHubRepo(raw string) (string, bool) {
	s := strings.TrimSpace(raw)
	s = strings.TrimRight(s, "/")
	if len(s) >= 4 && strings.EqualFold(s[len(s)-4:], ".git") {
		s = s[:len(s)-4]
	}
	s = strings.TrimRight(s, "/")
	if s == "" {
		return "", false
	}
	isSlug := func(v string) (string, bool) {
		parts := strings.Split(v, "/")
		if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
			return "", false
		}
		for _, part := range parts {
			if strings.ContainsAny(part, " \t\r\n:@\\") {
				return "", false
			}
		}
		return parts[0] + "/" + parts[1], true
	}
	if slug, ok := isSlug(s); ok {
		return slug, true
	}
	if strings.Contains(s, "://") {
		u, err := url.Parse(s)
		if err != nil || !strings.EqualFold(u.Hostname(), "github.com") {
			return "", false
		}
		return isSlug(strings.Trim(u.Path, "/"))
	}
	if at := strings.Index(s, "@"); at >= 0 {
		rest := s[at+1:]
		if colon := strings.Index(rest, ":"); colon >= 0 {
			host, path := rest[:colon], rest[colon+1:]
			if !strings.EqualFold(host, "github.com") {
				return "", false
			}
			return isSlug(strings.Trim(path, "/"))
		}
	}
	if len(s) > len("github.com/") && strings.EqualFold(s[:len("github.com/")], "github.com/") {
		return isSlug(s[len("github.com/"):])
	}
	return "", false
}

// ManualURL builds GitHub's prefilled issue form and reports whether the body
// was cut to keep the URL within 8000 bytes. A cut falls on a character
// boundary, is announced by a notice line, and preserves the body's trailing
// HTML comment marker (the marker used for duplicate detection).
func ManualURL(repo, title, body string, labels []string) (string, bool) {
	slug, ok := ParseGitHubRepo(repo)
	if !ok {
		slug = defaultManualRepo
	}
	base := "https://github.com/" + slug + "/issues/new"
	makeURL := func(title, body string) string {
		q := url.Values{"title": {title}, "body": {body}}
		if len(labels) > 0 {
			q.Set("labels", strings.Join(labels, ","))
		}
		return base + "?" + q.Encode()
	}
	if full := makeURL(title, body); len(full) <= manualURLMax {
		return full, false
	}
	content, tail := body, truncatedNotice
	if i := strings.LastIndex(body, "<!--"); i >= 0 {
		if j := strings.Index(body[i:], "-->"); j >= 0 {
			content = body[:i]
			tail += "\n" + body[i:i+j+3]
		}
	}
	withContent := func(n int) string {
		kept := strings.TrimRight(cutUTF8(content, n), " \t\r\n")
		if kept != "" {
			kept += "\n\n"
		}
		return makeURL(title, kept+tail)
	}
	// Only an oversized title can leave no room for the notice and the marker.
	for title != "" && len(withContent(0)) > manualURLMax {
		title = cutUTF8(title, len(title)-1)
	}
	// Binary search the longest prefix that fits.
	lo, hi := 0, len(content)
	for lo < hi {
		mid := (lo + hi + 1) / 2
		if len(withContent(mid)) <= manualURLMax {
			lo = mid
		} else {
			hi = mid - 1
		}
	}
	return withContent(lo), true
}

// cutUTF8 returns at most n bytes of s without splitting a character.
func cutUTF8(s string, n int) string {
	if n >= len(s) {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}
