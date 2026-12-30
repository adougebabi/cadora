package ghissue

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/url"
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
	if err := c.postDeviceForm(ctx, "/login/device/code", url.Values{}, &result); err != nil {
		return nil, err
	}
	expiresIn := deviceDuration(result.ExpiresIn)
	interval := deviceDuration(result.Interval)
	verification, err := url.Parse(result.VerificationURI)
	if err != nil || verification.Host == "" || (verification.Scheme != "https" && verification.Scheme != "http") ||
		result.DeviceCode == "" || result.UserCode == "" || expiresIn == 0 || (interval == 0 && result.Interval != 0) {
		return nil, invalidDeviceResponse()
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
	if err := c.postDeviceForm(ctx, "/login/oauth/access_token", form, &result); err != nil {
		return nil, err
	}
	accessDuration := deviceDuration(result.ExpiresIn)
	refreshDuration := deviceDuration(result.RefreshTokenExpiresIn)
	if result.AccessToken == "" || (accessDuration == 0 && result.ExpiresIn != 0) ||
		(refreshDuration == 0 && result.RefreshTokenExpiresIn != 0) {
		return nil, invalidDeviceResponse()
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

func (c *DeviceClient) postDeviceForm(ctx context.Context, path string, form url.Values, out any) error {
	if strings.TrimSpace(c.ClientID) == "" {
		return classifyDeviceError("incorrect_client_credentials", 0)
	}
	base := strings.TrimSpace(c.BaseURL)
	if base == "" {
		base = "https://github.com"
	}
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") ||
		u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return &DeviceError{Code: DeviceUnreachable, Message: "GitHub 地址无效，请检查服务配置后重试"}
	}

	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	form.Set("client_id", c.ClientID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u.JoinPath(path).String(), strings.NewReader(form.Encode()))
	if err != nil {
		return &DeviceError{Code: DeviceUnreachable, Message: "无法发起 GitHub 授权请求，请检查服务配置后重试"}
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	var client http.Client
	if c.HTTP != nil {
		client = *c.HTTP
	}
	// A redirect could resend the form body with credentials to another host.
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return &DeviceError{Code: DeviceUnreachable, Message: "无法连接 GitHub，请检查网络后重试", Raw: "network request failed"}
	}
	defer resp.Body.Close()

	const maxDeviceBody = 64 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxDeviceBody+1))
	if err != nil || len(body) > maxDeviceBody {
		return invalidDeviceResponse()
	}
	// GitHub can return authorization errors with HTTP 200.
	var failure struct {
		Error    string          `json:"error"`
		Interval json.RawMessage `json:"interval"`
	}
	if err := json.Unmarshal(body, &failure); err != nil {
		return invalidDeviceResponse()
	}
	if failure.Error != "" {
		var seconds int64
		if len(failure.Interval) != 0 {
			_ = json.Unmarshal(failure.Interval, &seconds)
		}
		de := classifyDeviceError(failure.Error, deviceDuration(seconds))
		de.Raw = deviceErrorSummary(failure.Error)
		return de
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || json.Unmarshal(body, out) != nil {
		return invalidDeviceResponse()
	}
	return nil
}

func invalidDeviceResponse() *DeviceError {
	return &DeviceError{Code: DeviceUnreachable, Message: "未收到有效的 GitHub 授权响应，请稍后重试", Raw: "invalid GitHub response"}
}

func deviceErrorSummary(code string) string {
	switch code {
	case "authorization_pending", "slow_down", "expired_token", "incorrect_device_code", "bad_verification_code", "access_denied", "device_flow_disabled", "bad_refresh_token", "expired_refresh_token", "incorrect_client_credentials", "invalid_client":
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
		return invalidDeviceResponse()
	}
}
