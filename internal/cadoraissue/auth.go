package cadoraissue

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"cadora/internal/brand"
	"cadora/internal/ghissue"
	"cadora/internal/store"
)

const (
	// refreshAhead is how long before its expiration an access token is refreshed.
	refreshAhead   = 10 * time.Minute
	refreshTimeout = 15 * time.Second
	// pollFailuresShown is how many polls in a row must fail before the page is told about it.
	pollFailuresShown = 2
	pollFailureLimit  = 4
	pollRetryBudget   = 45 * time.Second

	notConfiguredMessage = "还没有连接 GitHub"
	reauthMessage        = "GitHub 授权已失效，请到设置里重新连接"
	expiredMessage       = "设备码已过期，请重新发起 GitHub 连接"
)

// Auth connects this instance to GitHub with the device flow and keeps the authorization usable.
type Auth struct {
	Store  *store.Store
	Device *ghissue.DeviceClient
	// APIBaseURL is the REST API used to read the account name. Empty means GitHub's public API.
	APIBaseURL string
	// RepoID narrows the authorization to one repository.
	RepoID int64
	Now    func() time.Time

	// wait replaces the pause between polls in tests.
	wait func(context.Context, time.Duration) error

	// connectMu makes simultaneous Connect calls share one device code.
	connectMu sync.Mutex
	// mu guards the fields below. It is held while a finished session is stored, so that Cancel and
	// Disconnect either prevent the write or run after it.
	mu      sync.Mutex
	session *deviceSession
	// voided counts Cancel and Disconnect calls; a Connect they overtook must not open its session.
	voided      int
	lastErr     string
	pollStopped bool

	// refreshMu lets one request at a time spend the single-use refresh token.
	refreshMu sync.Mutex
	// refreshFailures lets requests that waited for a failed refresh share its outcome.
	refreshFailures atomic.Int64
}

// NewGitHubAuth configures feedback authorization for this server.
func NewGitHubAuth(s *store.Store) *Auth {
	clientID := os.Getenv(brand.EnvPrefix + "GITHUB_APP_CLIENT_ID")
	if clientID == "" {
		clientID = brand.GitHubAppClientID
	}
	return &Auth{
		Store:      s,
		APIBaseURL: os.Getenv(brand.EnvPrefix + "GITHUB_API_URL"),
		RepoID:     brand.IssueRepoID,
		Device: &ghissue.DeviceClient{
			ClientID: clientID,
			BaseURL:  os.Getenv(brand.EnvPrefix + "GITHUB_WEB_URL"),
		},
	}
}

// deviceSession is a pending authorization. It lives only in memory.
type deviceSession struct {
	code    *ghissue.DeviceCode
	expires time.Time
	cancel  context.CancelFunc
	// failures counts the latest polls in a row without a usable response, and pollErr is the message of
	// the last one. Auth.mu guards both.
	failures int
	pollErr  string
}

// AuthStatus is the public state of the authorization. It never carries tokens or the device code.
// Times are Unix milliseconds; zero means unknown or no expiration.
type AuthStatus struct {
	Available        bool          `json:"available"`
	State            string        `json:"state"` // none, pending, connected, reauth
	Login            string        `json:"login"`
	ConnectedAt      int64         `json:"connectedAt"`
	AccessExpiresAt  int64         `json:"accessExpiresAt"`
	RefreshExpiresAt int64         `json:"refreshExpiresAt"`
	Error            string        `json:"error"`                 // reason for recent poll or authorization failures
	Device           *DevicePrompt `json:"device,omitempty"`      // only while pending
	PollStopped      bool          `json:"pollStopped,omitempty"` // the retry limit ended the local session
	CanSubmit        bool          `json:"-"`
}

// DevicePrompt is what the person needs to authorize on GitHub's page.
type DevicePrompt struct {
	UserCode        string `json:"userCode"`
	VerificationURI string `json:"verificationUri"`
	ExpiresAt       int64  `json:"expiresAt"`
}

func (a *Auth) now() time.Time {
	if a.Now != nil {
		return a.Now()
	}
	return time.Now()
}

func (a *Auth) hasClientID() bool {
	return a.Device != nil && strings.TrimSpace(a.Device.ClientID) != ""
}

// Available reports whether this build can start a GitHub authorization.
func (a *Auth) Available() bool { return a.hasClientID() && a.RepoID != 0 }

// Connect starts a device authorization, or returns the one already waiting for the person.
func (a *Auth) Connect(ctx context.Context) (AuthStatus, error) {
	if !a.Available() {
		return AuthStatus{}, &store.Error{Status: 409, Code: "GITHUB_APP_NOT_CONFIGURED", Message: "此版本未配置 GitHub App，无法连接 GitHub"}
	}
	a.connectMu.Lock()
	defer a.connectMu.Unlock()
	a.mu.Lock()
	pending, voided := a.pending() != nil, a.voided
	a.mu.Unlock()
	if pending {
		return a.Status()
	}
	code, err := a.Device.Start(ctx)
	if err != nil {
		return AuthStatus{}, err
	}
	// The authorization outlives the HTTP request that started it.
	pollCtx, cancel := context.WithCancel(context.Background())
	sess := &deviceSession{code: code, expires: a.now().Add(code.ExpiresIn), cancel: cancel}
	a.mu.Lock()
	if a.voided != voided {
		a.mu.Unlock()
		cancel()
		return AuthStatus{}, &store.Error{Status: 409, Code: "GITHUB_CONNECT_CANCELLED", Message: "本次 GitHub 连接已取消"}
	}
	if a.session != nil { // expired, but its goroutine has not noticed yet
		a.session.cancel()
	}
	a.session, a.lastErr, a.pollStopped = sess, "", false
	a.mu.Unlock()
	go a.poll(pollCtx, sess)
	return a.Status()
}

// pending returns the unexpired session. The caller holds a.mu.
func (a *Auth) pending() *deviceSession {
	if a.session != nil && a.now().Before(a.session.expires) {
		return a.session
	}
	return nil
}

func (a *Auth) poll(ctx context.Context, sess *deviceSession) {
	defer sess.cancel()
	wait := a.wait
	if wait == nil {
		wait = sleep
	}
	interval := sess.code.Interval
	waitCount := 0
	waitLogged := false
	var retryUntil time.Time
	var retryReason string
	defer func() {
		if waitCount > 0 && !waitLogged {
			deviceFlowLog("device_flow_wait", sess.code.DeviceCode, fmt.Sprintf("count=%d", waitCount))
		}
	}()
	for {
		deadline := sess.expires
		if !retryUntil.IsZero() && retryUntil.Before(deadline) {
			deadline = retryUntil
		}
		if wait(ctx, min(interval, deadline.Sub(a.now()))) != nil {
			return
		}
		attemptAt := a.now()
		if !attemptAt.Before(sess.expires) {
			deviceFlowLog("device_flow_wait", sess.code.DeviceCode, fmt.Sprintf("count=%d", waitCount))
			waitLogged = true
			deviceFlowLog("device_flow_timeout", sess.code.DeviceCode, "reason=expired")
			a.endSession(sess, expiredMessage, false)
			return
		}
		pollCtx, cancel := ctx, func() {}
		if !retryUntil.IsZero() {
			remaining := retryUntil.Sub(attemptAt)
			if remaining <= 0 {
				a.endSession(sess, retryReason, true)
				return
			}
			pollCtx, cancel = context.WithTimeout(ctx, remaining)
		}
		tokens, err := a.Device.Poll(pollCtx, sess.code.DeviceCode, a.RepoID)
		cancel()
		if ctx.Err() != nil {
			return
		}
		if err == nil {
			if waitCount > 0 {
				deviceFlowLog("device_flow_wait", sess.code.DeviceCode, fmt.Sprintf("count=%d", waitCount))
				waitLogged = true
			}
			deviceFlowLog("device_flow_token_exchanged", sess.code.DeviceCode, "status=ok")
			a.finishSession(ctx, sess, tokens)
			return
		}
		waitCount++
		var de *ghissue.DeviceError
		if !errors.As(err, &de) {
			deviceFlowLog("device_flow_token_exchanged", sess.code.DeviceCode, "status=failed", "error="+deviceFlowSummary(err, sess.code.DeviceCode))
			a.endSession(sess, "GitHub 授权失败，请重新连接", false)
			return
		}
		switch de.Code {
		case ghissue.DevicePending:
			a.pollAnswered(sess)
			retryUntil = time.Time{}
		case ghissue.DeviceUnreachable:
			if de.InvalidResponse {
				// ghissue redacts the bounded response diagnostic before returning it.
				deviceFlowLog("device_flow_invalid_response", sess.code.DeviceCode, "error="+de.Raw)
			} else {
				deviceFlowLog("device_flow_network_error", sess.code.DeviceCode, "error="+deviceFlowSummary(de.Raw, sess.code.DeviceCode))
			}
			if retryUntil.IsZero() {
				retryUntil = attemptAt.Add(pollRetryBudget)
			}
			retryReason = de.Message
			if a.pollFailed(sess, retryReason) >= pollFailureLimit || !a.now().Before(retryUntil) {
				a.endSession(sess, retryReason, true)
				return
			}
		case ghissue.DeviceSlowDown:
			a.pollAnswered(sess)
			retryUntil = time.Time{}
			deviceFlowLog("device_flow_rate_limited", sess.code.DeviceCode, "error="+deviceFlowSummary(de.Raw, sess.code.DeviceCode))
			interval = max(interval+5*time.Second, de.Interval)
		default:
			deviceFlowLog("device_flow_token_exchanged", sess.code.DeviceCode, "status=failed", "error="+deviceFlowSummary(de.Message, sess.code.DeviceCode))
			a.endSession(sess, de.Message, false)
			return
		}
	}
}

// pollFailed records a poll that got no usable response. The page reads it with its next status request.
func (a *Auth) pollFailed(sess *deviceSession, message string) int {
	a.mu.Lock()
	defer a.mu.Unlock()
	sess.failures++
	sess.pollErr = message
	return sess.failures
}

// pollAnswered records that GitHub answered and is still waiting for the person.
func (a *Auth) pollAnswered(sess *deviceSession) {
	a.mu.Lock()
	defer a.mu.Unlock()
	sess.failures, sess.pollErr = 0, ""
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// endSession closes a session that did not lead to an authorization and keeps the reason for the page.
func (a *Auth) endSession(sess *deviceSession, reason string, pollStopped bool) {
	a.mu.Lock()
	current := a.session == sess
	if current {
		if pollStopped {
			// The retry limit expires the local session even while GitHub's code may still be valid.
			reason += "。本次 Cadora 授权会话已过期"
		}
		a.session, a.lastErr, a.pollStopped = nil, reason, pollStopped
	}
	a.mu.Unlock()
	if current && a.Store.OnChange != nil {
		a.Store.OnChange(store.TopicIssues) // nothing was written, but the state changed
	}
}

// finishSession stores the new authorization, unless the session was cancelled or replaced meanwhile.
func (a *Auth) finishSession(ctx context.Context, sess *deviceSession, tokens *ghissue.DeviceTokens) {
	if ctx.Err() != nil {
		return
	}
	// The name is only for display: without it the authorization works all the same.
	client := &ghissue.Client{BaseURL: a.APIBaseURL, Token: tokens.AccessToken}
	login, loginErr := client.Login(ctx)
	if loginErr != nil {
		deviceFlowLog("device_flow_account_fetch_failed", sess.code.DeviceCode, "status=failed")
	}
	saved, err := a.storeSession(sess, tokens, login)
	if err != nil {
		deviceFlowLog("device_flow_save_failed", sess.code.DeviceCode, "reason="+saveFailureReason(err))
		a.endSession(sess, "GitHub 已授权，但保存到本机失败，请重新连接", false)
		return
	}
	if !saved {
		return
	}
	deviceFlowLog("device_flow_save_ok", sess.code.DeviceCode, "status=ok")
	log.Print("Cadora feedback: GitHub account connected")
}

func deviceFlowLog(stage, deviceCode string, fields ...string) {
	log.Printf("%s time=%s device_code=%s %s", stage, time.Now().UTC().Format(time.RFC3339Nano), maskDeviceCode(deviceCode), strings.Join(fields, " "))
}

func maskDeviceCode(code string) string {
	if len(code) <= 6 {
		return strings.Repeat("*", len(code))
	}
	return code[:4] + strings.Repeat("*", len(code)-6) + code[len(code)-2:]
}

func deviceFlowSummary(value any, deviceCode string) string {
	s := fmt.Sprint(value)
	s = strings.ReplaceAll(s, deviceCode, maskDeviceCode(deviceCode))
	for _, key := range []string{"client_secret", "access_token", "refresh_token", "Authorization", "authorization"} {
		s = strings.ReplaceAll(s, key, "[redacted]")
	}
	if len(s) > 240 {
		s = s[:240]
	}
	return s
}

func saveFailureReason(err error) string {
	if err == nil {
		return "unknown"
	}
	lower := strings.ToLower(err.Error())
	if strings.Contains(lower, "constraint") || strings.Contains(lower, "not null") || strings.Contains(lower, "missing") {
		return "字段缺失"
	}
	return "存储写入失败"
}

func (a *Auth) saveLogin(connID, login string) error {
	if err := a.Store.SetCadoraIssueLogin(connID, login); err != nil {
		return err
	}
	log.Printf("Cadora feedback: GitHub account %q", login)
	return nil
}

// storeSession saves only the current session.
func (a *Auth) storeSession(sess *deviceSession, tokens *ghissue.DeviceTokens, login string) (bool, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.session != sess {
		return false, nil
	}
	if err := a.Store.ConnectCadoraIssueAuth(store.CadoraIssueAuth{
		AccessToken: tokens.AccessToken, RefreshToken: tokens.RefreshToken,
		AccessExpires: unixMilli(tokens.AccessExpiresAt), RefreshExpires: unixMilli(tokens.RefreshExpiresAt),
		Login: login,
	}); err != nil {
		return false, err
	}
	a.session, a.lastErr, a.pollStopped = nil, "", false
	return true, nil
}

func unixMilli(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.UnixMilli()
}

// Cancel drops the pending authorization, if any. An existing connection stays.
func (a *Auth) Cancel() {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.cancelPending()
}

// cancelPending clears the device flow while holding mu.
func (a *Auth) cancelPending() {
	if a.session != nil {
		a.session.cancel()
	}
	a.session, a.lastErr, a.pollStopped = nil, "", false
	a.voided++
}

// Disconnect drops the pending authorization and deletes the stored one. It needs no Client ID.
func (a *Auth) Disconnect() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.cancelPending()
	if err := a.Store.DisconnectCadoraIssueAuth(); err != nil {
		return err
	}
	log.Print("Cadora feedback: GitHub account disconnected")
	return nil
}

// Status describes the authorization for the settings page.
func (a *Auth) Status() (AuthStatus, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	st := AuthStatus{Available: a.Available(), State: "none", Error: a.lastErr}
	auth, err := a.Store.CadoraIssueAuth()
	if err != nil {
		return AuthStatus{}, err
	}
	if auth != nil {
		st.State, st.Login, st.ConnectedAt = "connected", auth.Login, auth.ConnectedAt
		st.AccessExpiresAt, st.RefreshExpiresAt = auth.AccessExpires, auth.RefreshExpires
		now := a.now().UnixMilli()
		accessUsable := auth.AccessExpires == 0 || auth.AccessExpires-now >= refreshAhead.Milliseconds()
		refreshUsable := a.hasClientID() && auth.RefreshToken != "" && (auth.RefreshExpires == 0 || auth.RefreshExpires > now)
		st.CanSubmit = !auth.Reauth && auth.AccessToken != "" && (accessUsable || refreshUsable)
		if auth.Reauth {
			st.State = "reauth"
			if st.Error == "" {
				st.Error = auth.ReauthReason
			}
		}
	}
	if sess := a.pending(); sess != nil {
		st.State, st.Error = "pending", ""
		if sess.failures >= pollFailuresShown {
			st.Error = sess.pollErr
		}
		st.Device = &DevicePrompt{UserCode: sess.code.UserCode, VerificationURI: sess.code.VerificationURI, ExpiresAt: sess.expires.UnixMilli()}
	} else if a.session != nil {
		st.Error = expiredMessage
	} else if st.State != "connected" {
		st.PollStopped = a.pollStopped
	}
	return st, nil
}

// credential is an access token and the stored revision it came from.
type credential struct {
	token  string
	connID string
	rev    int64
}

func credentialError(code string) *ghissue.Error {
	if code == codeReauthRequired {
		return &ghissue.Error{Code: code, Message: reauthMessage}
	}
	return &ghissue.Error{Code: code, Message: notConfiguredMessage}
}

// credential returns a token to call GitHub with, refreshed when it is about to expire. Without a usable
// one the error is a *ghissue.Error: NOT_CONFIGURED, REAUTH_REQUIRED or UNREACHABLE.
func (a *Auth) credential(ctx context.Context) (credential, error) {
	return a.obtain(ctx, credential{})
}

// renew replaces a credential GitHub answered 401 to.
func (a *Auth) renew(ctx context.Context, rejected credential) (credential, error) {
	return a.obtain(ctx, rejected)
}

func (a *Auth) obtain(ctx context.Context, rejected credential) (credential, error) {
	failures := a.refreshFailures.Load()
	auth, stale, err := a.selectAuth(rejected)
	if err != nil {
		return credential{}, err
	}
	if !stale {
		return credentialOf(auth), nil
	}
	a.refreshMu.Lock()
	defer a.refreshMu.Unlock()
	// Another request may have refreshed, or the person may have disconnected, while this one waited or
	// refreshed: each round starts from what is stored now.
	for range 3 {
		if auth, stale, err = a.selectAuth(rejected); err != nil {
			return credential{}, err
		}
		if !stale {
			return credentialOf(auth), nil
		}
		err = a.refresh(ctx, auth, failures)
		if err == nil || errors.Is(err, store.ErrCadoraAuthChanged) {
			continue
		}
		var ge *ghissue.Error
		usable := auth.AccessExpires == 0 || a.now().UnixMilli() < auth.AccessExpires
		if errors.As(err, &ge) && ge.Code == "UNREACHABLE" && usable && credentialOf(auth) != rejected {
			return credentialOf(auth), nil
		}
		return credential{}, err
	}
	return credential{}, &ghissue.Error{Code: "UNREACHABLE", Message: "GitHub 授权正在变更，请稍后重试"}
}

func credentialOf(auth *store.CadoraIssueAuth) credential {
	return credential{token: auth.AccessToken, connID: auth.ConnID, rev: auth.Rev}
}

// selectAuth reads the stored authorization and reports whether it must be refreshed before use.
func (a *Auth) selectAuth(rejected credential) (auth *store.CadoraIssueAuth, stale bool, err error) {
	auth, err = a.Store.CadoraIssueAuth()
	if err != nil {
		return nil, false, err
	}
	if auth == nil {
		return nil, false, credentialError(codeNotConfigured)
	}
	if auth.Reauth {
		return nil, false, credentialError(codeReauthRequired)
	}
	stale = credentialOf(auth) == rejected ||
		auth.AccessExpires != 0 && auth.AccessExpires-a.now().UnixMilli() < refreshAhead.Milliseconds()
	if stale && !a.hasClientID() {
		// This build cannot refresh; one with a Client ID still can, so the authorization is not marked.
		return nil, false, credentialError(codeNotConfigured)
	}
	return auth, stale, nil
}

// refresh spends the refresh token and stores the result. The caller holds refreshMu. failures is the
// failure count the caller saw before it waited for the lock.
func (a *Auth) refresh(ctx context.Context, auth *store.CadoraIssueAuth, failures int64) error {
	if ctx.Err() != nil || a.refreshFailures.Load() != failures {
		return &ghissue.Error{Code: "UNREACHABLE", Message: "GitHub 授权续期没有完成，请稍后重试"}
	}
	if auth.RefreshToken == "" {
		return a.markReauth(credentialOf(auth))
	}
	// Once sent, the old refresh token may be spent: a cancelled request must not lose the new one.
	rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), refreshTimeout)
	defer cancel()
	tokens, err := a.Device.Refresh(rctx, auth.RefreshToken)
	if err == nil {
		refreshToken, refreshExpires := tokens.RefreshToken, unixMilli(tokens.RefreshExpiresAt)
		if refreshToken == "" {
			refreshToken, refreshExpires = auth.RefreshToken, auth.RefreshExpires
		}
		err = a.Store.RotateCadoraIssueAuth(auth.ConnID, auth.Rev, tokens.AccessToken, refreshToken, unixMilli(tokens.AccessExpiresAt), refreshExpires)
		if err == nil || errors.Is(err, store.ErrCadoraAuthChanged) {
			return err
		}
		return &ghissue.Error{Code: "GITHUB_ERROR", Message: "GitHub 授权已续期，但保存到本机失败，请稍后重试"}
	}
	var de *ghissue.DeviceError
	if errors.As(err, &de) && de.Code == ghissue.DeviceBadRefresh {
		return a.markReauth(credentialOf(auth))
	}
	a.refreshFailures.Add(1)
	return &ghissue.Error{Code: "UNREACHABLE", Message: err.Error()}
}

// markReauth records that only the person can restore the authorization. It returns REAUTH_REQUIRED, or
// ErrCadoraAuthChanged when the credential is no longer the stored one.
func (a *Auth) markReauth(c credential) error {
	if err := a.Store.MarkCadoraIssueReauth(c.connID, c.rev, reauthMessage); err != nil {
		return err
	}
	log.Print("Cadora feedback: GitHub account needs to be renewed by the user")
	return credentialError(codeReauthRequired)
}

// github sends the requests of one operation. It is the only way this package reaches GitHub.
type github struct {
	baseURL string
	auth    *Auth
	mu      sync.Mutex
	cred    credential
}

// github picks the credential for an operation. The error is a *ghissue.Error when there is none to use.
func (s *Service) github(ctx context.Context) (*github, error) {
	if s.Auth == nil {
		return nil, credentialError(codeNotConfigured)
	}
	g := &github{baseURL: s.BaseURL, auth: s.Auth}
	var err error
	// The record is already saved as being submitted: a closed page must not interrupt it here.
	g.cred, err = s.Auth.credential(context.WithoutCancel(ctx))
	if err != nil {
		return nil, err
	}
	return g, nil
}

// CheckAuthorization checks repository access and fills in a missing account name.
func (s *Service) CheckAuthorization(ctx context.Context) (ghissue.CheckResult, string, error) {
	g, err := s.github(ctx)
	if err != nil {
		return ghissue.CheckResult{}, "", err
	}
	if g.baseURL == "" {
		g.baseURL = s.Auth.APIBaseURL
	}
	var result ghissue.CheckResult
	if err := g.call(ctx, func(c *ghissue.Client) error {
		var err error
		result, err = c.Check(ctx, TargetRepo)
		return err
	}); err != nil {
		return ghissue.CheckResult{}, "", err
	}
	auth, err := s.Store.CadoraIssueAuth()
	if err != nil {
		return ghissue.CheckResult{}, "", err
	}
	if auth == nil {
		return ghissue.CheckResult{}, "", credentialError(codeNotConfigured)
	}
	if auth.ConnID != g.cred.connID {
		return ghissue.CheckResult{}, "", store.ErrCadoraAuthChanged
	}
	if auth.Login != "" {
		return result, auth.Login, nil
	}
	var login string
	if err := g.call(ctx, func(c *ghissue.Client) error {
		var err error
		login, err = c.Login(ctx)
		return err
	}); err != nil && needsManual(err) {
		return ghissue.CheckResult{}, "", err
	}
	if login != "" {
		if err := s.Auth.saveLogin(g.cred.connID, login); err != nil {
			return ghissue.CheckResult{}, "", err
		}
	}
	return result, login, nil
}

// call runs fn. A 401 means that GitHub did nothing, so fn runs once more with a refreshed token; a
// second 401 means that the authorization is gone.
func (g *github) call(ctx context.Context, fn func(*ghissue.Client) error) error {
	g.mu.Lock()
	cred := g.cred
	g.mu.Unlock()
	err := fn(&ghissue.Client{BaseURL: g.baseURL, Token: cred.token})
	if errorCode(err) != "TOKEN_INVALID" {
		return err
	}
	cred, renewErr := g.auth.renew(ctx, cred)
	if renewErr != nil {
		return renewErr
	}
	g.mu.Lock()
	g.cred = cred
	g.mu.Unlock()
	err = fn(&ghissue.Client{BaseURL: g.baseURL, Token: cred.token})
	if errorCode(err) != "TOKEN_INVALID" {
		return err
	}
	if markErr := g.auth.markReauth(cred); !errors.Is(markErr, store.ErrCadoraAuthChanged) {
		return markErr
	}
	return err // reconnected meanwhile: a later retry uses the new authorization
}

func errorCode(err error) string {
	var ge *ghissue.Error
	if errors.As(err, &ge) {
		return ge.Code
	}
	return ""
}

func needsManual(err error) bool {
	code := errorCode(err)
	return code == codeNotConfigured || code == codeReauthRequired
}
