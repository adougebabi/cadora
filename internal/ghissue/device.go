package ghissue

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	DevicePending     = "PENDING"
	DeviceSlowDown    = "SLOW_DOWN"
	DeviceExpired     = "EXPIRED"
	DeviceDenied      = "DENIED"
	DeviceDisabled    = "DISABLED"
	DeviceBadRefresh  = "BAD_REFRESH"
	DeviceBadClient   = "BAD_CLIENT"
	DeviceUnreachable = "UNREACHABLE"
)

// DeviceClient uses GitHub's device flow. Empty BaseURL uses https://github.com.
type DeviceClient struct {
	BaseURL  string
	ClientID string
	HTTP     *http.Client
}

// DeviceCode describes a pending authorization. Keep DeviceCode on the server.
type DeviceCode struct {
	DeviceCode      string
	UserCode        string
	VerificationURI string
	ExpiresIn       time.Duration
	Interval        time.Duration
}

// DeviceTokens holds the credentials and their expiration times. A zero time
// represents a token with no expiration.
type DeviceTokens struct {
	AccessToken      string
	RefreshToken     string
	AccessExpiresAt  time.Time
	RefreshExpiresAt time.Time
}

// DeviceError reports an authorization failure using a fixed, user-facing message.
type DeviceError struct {
	Code    string
	Message string
	// Raw is a bounded, non-secret summary of the upstream failure.
	Raw string
	// InvalidResponse identifies an unusable HTTP response. Code stays
	// DeviceUnreachable so callers retain the usual retry behavior.
	InvalidResponse bool
	// Interval is the new polling interval for SLOW_DOWN. If zero, callers
	// should add five seconds to the current interval.
	Interval time.Duration
}

func (e *DeviceError) Error() string { return e.Message }

// Start requests a device code.
func (c *DeviceClient) Start(ctx context.Context) (*DeviceCode, error) {
	var result struct {
		DeviceCode      string `json:"device_code"`
		UserCode        string `json:"user_code"`
		VerificationURI string `json:"verification_uri"`
		ExpiresIn       int64  `json:"expires_in"`
		Interval        int64  `json:"interval"`
	}
	response, err := c.postDeviceForm(ctx, "/login/device/code", url.Values{}, &result)
	if err != nil {
		return nil, err
	}
	expiresIn := deviceDuration(result.ExpiresIn)
	interval := deviceDuration(result.Interval)
	verification, err := url.Parse(result.VerificationURI)
	if result.DeviceCode == "" || result.UserCode == "" {
		return nil, response.invalid("missing_device_fields")
	}
	if err != nil || verification.Host == "" || (verification.Scheme != "https" && verification.Scheme != "http") {
		return nil, response.invalid("invalid_verification_uri")
	}
	if expiresIn == 0 {
		return nil, response.invalid("invalid_expiry")
	}
	if interval == 0 && result.Interval != 0 {
		return nil, response.invalid("invalid_interval")
	}
	if interval == 0 {
		interval = 5 * time.Second
	}
	return &DeviceCode{
		DeviceCode:      result.DeviceCode,
		UserCode:        result.UserCode,
		VerificationURI: result.VerificationURI,
		ExpiresIn:       expiresIn,
		Interval:        interval,
	}, nil
}

// Poll exchanges a device code for tokens once the user has authorized it.
func (c *DeviceClient) Poll(ctx context.Context, deviceCode string, repositoryID int64) (*DeviceTokens, error) {
	form := url.Values{
		"grant_type":  {"urn:ietf:params:oauth:grant-type:device_code"},
		"device_code": {deviceCode},
	}
	if repositoryID != 0 {
		form.Set("repository_id", strconv.FormatInt(repositoryID, 10))
	}
	return c.exchangeDeviceToken(ctx, form)
}

// Refresh exchanges a refresh token for new credentials.
func (c *DeviceClient) Refresh(ctx context.Context, refreshToken string) (*DeviceTokens, error) {
	return c.exchangeDeviceToken(ctx, url.Values{
		"grant_type":    {"refresh_token"},
		"refresh_token": {refreshToken},
	})
}

func (c *DeviceClient) exchangeDeviceToken(ctx context.Context, form url.Values) (*DeviceTokens, error) {
	var result struct {
		AccessToken           string `json:"access_token"`
		RefreshToken          string `json:"refresh_token"`
		ExpiresIn             int64  `json:"expires_in"`
		RefreshTokenExpiresIn int64  `json:"refresh_token_expires_in"`
	}
	response, err := c.postDeviceForm(ctx, "/login/oauth/access_token", form, &result)
	if err != nil {
		return nil, err
	}
	accessDuration := deviceDuration(result.ExpiresIn)
	refreshDuration := deviceDuration(result.RefreshTokenExpiresIn)
	if result.AccessToken == "" {
		return nil, response.invalid("missing_token")
	}
	if (accessDuration == 0 && result.ExpiresIn != 0) || (refreshDuration == 0 && result.RefreshTokenExpiresIn != 0) {
		return nil, response.invalid("invalid_expiry")
	}
	now := time.Now()
	tokens := &DeviceTokens{AccessToken: result.AccessToken, RefreshToken: result.RefreshToken}
	if accessDuration > 0 {
		tokens.AccessExpiresAt = now.Add(accessDuration)
	}
	if refreshDuration > 0 {
		tokens.RefreshExpiresAt = now.Add(refreshDuration)
	}
	return tokens, nil
}

func deviceDuration(seconds int64) time.Duration {
	if seconds <= 0 || seconds > math.MaxInt64/int64(time.Second) {
		return 0
	}
	return time.Duration(seconds) * time.Second
}

func (c *DeviceClient) postDeviceForm(ctx context.Context, path string, form url.Values, out any) (deviceResponse, error) {
	if strings.TrimSpace(c.ClientID) == "" {
		return deviceResponse{}, classifyDeviceError("incorrect_client_credentials", 0)
	}
	base := strings.TrimSpace(c.BaseURL)
	if base == "" {
		base = "https://github.com"
	}
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") ||
		u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return deviceResponse{}, &DeviceError{Code: DeviceUnreachable, Message: "GitHub 地址无效，请检查服务配置后重试"}
	}

	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	form.Set("client_id", c.ClientID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u.JoinPath(path).String(), strings.NewReader(form.Encode()))
	if err != nil {
		return deviceResponse{}, &DeviceError{Code: DeviceUnreachable, Message: "无法发起 GitHub 授权请求，请检查服务配置后重试"}
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	var client http.Client
	if c.HTTP != nil {
		client = *c.HTTP
	}
	// A redirect could resend the form body with credentials to another host.
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	transport := client.Transport
	if transport == nil {
		transport = http.DefaultTransport
	}
	received := &deviceResponseTransport{RoundTripper: transport}
	client.Transport = received
	resp, err := client.Do(req)
	response := deviceResponse{
		endpoint: path, path: req.URL.EscapedPath(), http: received.response,
		deviceCode: form.Get("device_code"), refreshToken: form.Get("refresh_token"), clientID: c.ClientID,
	}
	if err != nil {
		if received.response != nil {
			return deviceResponse{}, response.invalid("read_failed")
		}
		return deviceResponse{}, &DeviceError{Code: DeviceUnreachable, Message: "无法连接 GitHub，请检查网络后重试", Raw: "network request failed"}
	}
	defer resp.Body.Close()

	const maxDeviceBody = 64 << 10
	response.body, err = io.ReadAll(io.LimitReader(resp.Body, maxDeviceBody+1))
	if err != nil {
		return deviceResponse{}, response.invalid("read_failed")
	}
	if len(response.body) > maxDeviceBody {
		return deviceResponse{}, response.invalid("body_too_large")
	}
	// GitHub can return authorization errors with HTTP 200.
	var failure *struct {
		Error    string          `json:"error"`
		Interval json.RawMessage `json:"interval"`
	}
	if err := json.Unmarshal(response.body, &failure); err != nil {
		var typeErr *json.UnmarshalTypeError
		if errors.As(err, &typeErr) {
			return deviceResponse{}, response.invalid("invalid_field_type")
		}
		return deviceResponse{}, response.invalid("not_json")
	}
	if failure == nil {
		return deviceResponse{}, response.invalid("invalid_field_type")
	}
	if failure.Error != "" {
		var seconds int64
		if len(failure.Interval) != 0 {
			_ = json.Unmarshal(failure.Interval, &seconds)
		}
		de := classifyDeviceError(failure.Error, deviceDuration(seconds))
		summary := deviceErrorSummary(failure.Error)
		if de == nil {
			de = response.invalid("oauth_error")
			de.Raw += " oauth_error=" + summary
		} else {
			de.Raw = summary
		}
		return deviceResponse{}, de
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return deviceResponse{}, response.invalid("unexpected_status")
	}
	if json.Unmarshal(response.body, out) != nil {
		return deviceResponse{}, response.invalid("invalid_field_type")
	}
	return response, nil
}

// The HTTP client can discard a response before returning an error, such as
// when it fails to parse a redirect's Location header.
type deviceResponseTransport struct {
	http.RoundTripper
	response *http.Response
}

func (t *deviceResponseTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	response, err := t.RoundTripper.RoundTrip(req)
	if err == nil {
		t.response = response
	}
	return response, err
}

type deviceResponse struct {
	endpoint     string
	path         string
	http         *http.Response
	body         []byte
	deviceCode   string
	refreshToken string
	clientID     string
}

func (r deviceResponse) invalid(reason string) *DeviceError {
	mediaType, _, _ := strings.Cut(r.http.Header.Get("Content-Type"), ";")
	mediaType = strings.TrimSpace(mediaType)
	if len(mediaType) <= maxDeviceDiagnosticValue {
		mediaType, _, _ = mime.ParseMediaType(mediaType)
	}
	requestID := r.http.Header.Get("X-GitHub-Request-Id")
	if !strings.Contains(mediaType, "/") {
		mediaType = ""
	}
	const requestIDChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:_-"
	if strings.Trim(requestID, requestIDChars) != "" {
		requestID = ""
	}

	var object map[string]json.RawMessage
	var fields []string
	secrets := []string{r.deviceCode, r.refreshToken, r.clientID}
	if json.Unmarshal(r.body, &object) == nil && object != nil {
		for _, name := range []string{
			"access_token", "device_code", "error", "error_description", "error_uri",
			"expires_in", "interval", "refresh_token", "refresh_token_expires_in",
			"scope", "token_type", "user_code", "verification_uri",
		} {
			if _, ok := object[name]; ok {
				fields = append(fields, name)
			}
		}
		// A server can reflect credentials into headers as well as into the body.
		for name, field := range object {
			switch strings.ToLower(name) {
			case "access_token", "client_secret", "device_code", "refresh_token", "user_code":
				var value string
				if json.Unmarshal(field, &value) == nil && value != "" {
					secrets = append(secrets, value)
				}
			}
		}
	}
	path := safeDeviceDiagnosticValue(r.path, secrets)
	if path == "-" {
		path = r.endpoint
	}
	// bytes counts the bytes read before any read error or size limit.
	raw := fmt.Sprintf("reason=%s path=%s status=%d content_type=%s bytes=%d request_id=%s",
		reason, path, r.http.StatusCode, safeDeviceDiagnosticValue(mediaType, secrets), len(r.body), safeDeviceDiagnosticValue(requestID, secrets))
	if object != nil && len(fields) != 0 {
		raw += " fields=" + strings.Join(fields, ",")
	}
	de := &DeviceError{
		Code: DeviceUnreachable, Message: "未收到有效的 GitHub 授权响应，请稍后重试",
		Raw: raw, InvalidResponse: true,
	}
	partialBody := reason == "body_too_large" || reason == "read_failed"
	prefix := string(r.body[:min(maxDeviceBodyPreview, len(r.body))])
	bodyStart := strings.TrimSpace(prefix)
	nonJSONMedia := mediaType != "" && mediaType != "application/json" && !strings.HasSuffix(mediaType, "+json")
	nonJSONStart := bodyStart != "" && !strings.ContainsRune(`{["-0123456789tfn`, rune(bodyStart[0]))
	if r.deviceCode != "" && (reason == "not_json" ||
		(partialBody && object == nil && (nonJSONMedia || nonJSONStart))) {
		r.describeNonJSON(de, prefix, requestID, secrets)
	}
	return de
}

const maxDeviceBodyPreview = 200

// Only fixed markup and error phrases may survive in the first 200 bytes. An
// intermediary can embed credentials in arbitrary HTML, including free text.
var devicePageMarker = regexp.MustCompile(`(?i)<!doctype html>|<html[ >]|<head>|<title>|</title>|internal server error|server error|something went wrong|bad gateway|gateway timeout|service unavailable|proxy error|proxy authentication required|request blocked|access denied|blocked by|squid error|github`)
var deviceProxyMarker = regexp.MustCompile(`(?i)proxy error|proxy authentication required|request blocked|access denied|blocked by|squid error`)

func (r deviceResponse) describeNonJSON(de *DeviceError, prefix, requestID string, secrets []string) {
	source := "unknown"
	switch {
	case r.http.StatusCode == http.StatusProxyAuthRequired || deviceProxyMarker.MatchString(prefix):
		source = "egress"
		de.Message = "服务器访问 GitHub 时疑似被出网代理或网关拦截，请联系管理员检查出网配置"
	case r.http.StatusCode >= 500 && safeDeviceDiagnosticValue(requestID, secrets) != "-" &&
		strings.EqualFold(r.http.Header.Get("Server"), "GitHub.com"):
		source = "github"
		de.Message = "GitHub 授权服务返回了服务器错误，请稍后重新授权"
	default:
		de.Message = "服务器收到了来源不明的非 JSON 页面，未收到有效的 GitHub 授权响应，请联系管理员检查出网链路"
	}

	var preview strings.Builder
	end := 0
	for _, marker := range devicePageMarker.FindAllStringIndex(prefix, -1) {
		if marker[0] > end {
			preview.WriteString("[redacted]")
		}
		value := prefix[marker[0]:marker[1]]
		if safeDeviceDiagnosticValue(value, secrets) == "-" {
			value = "[redacted]"
		}
		preview.WriteString(value)
		end = marker[1]
	}
	if end < len(prefix) {
		preview.WriteString("[redacted]")
	}
	quoted, _ := json.Marshal(preview.String())
	de.Raw += fmt.Sprintf(" response_kind=non_json source_hint=%s body_prefix=%s", source, quoted)
}

const maxDeviceDiagnosticValue = 64

func safeDeviceDiagnosticValue(value string, secrets []string) string {
	if value == "" || len(value) > maxDeviceDiagnosticValue {
		return "-"
	}
	lower := strings.ToLower(value)
	for _, secret := range secrets {
		if secret != "" && strings.Contains(lower, strings.ToLower(secret)) {
			return "-"
		}
	}
	return value
}

func deviceErrorSummary(code string) string {
	switch code {
	case "authorization_pending", "slow_down", "expired_token", "incorrect_device_code", "bad_verification_code", "access_denied", "device_flow_disabled", "bad_refresh_token", "expired_refresh_token", "incorrect_client_credentials", "invalid_client", "unsupported_grant_type", "Not Found":
		return code
	default:
		return "GitHub returned an OAuth error"
	}
}

func classifyDeviceError(code string, interval time.Duration) *DeviceError {
	switch code {
	case "authorization_pending":
		return &DeviceError{Code: DevicePending, Message: "请在 GitHub 网页上完成授权"}
	case "slow_down":
		return &DeviceError{Code: DeviceSlowDown, Message: "GitHub 要求放慢查询频率，请延长等待时间后再查询", Interval: interval}
	case "expired_token", "incorrect_device_code", "bad_verification_code":
		return &DeviceError{Code: DeviceExpired, Message: "设备码已过期或无效，请重新发起 GitHub 连接"}
	case "access_denied":
		return &DeviceError{Code: DeviceDenied, Message: "GitHub 授权已被拒绝，如需连接，请重新授权"}
	case "device_flow_disabled":
		return &DeviceError{Code: DeviceDisabled, Message: "GitHub App 未启用设备流，请联系管理员启用后重试"}
	case "bad_refresh_token", "expired_refresh_token":
		return &DeviceError{Code: DeviceBadRefresh, Message: "GitHub 续期令牌已失效，请重新连接 GitHub"}
	case "incorrect_client_credentials", "invalid_client":
		return &DeviceError{Code: DeviceBadClient, Message: "GitHub App 的 Client ID 缺失或无效，请联系管理员检查配置"}
	default:
		return nil
	}
}
