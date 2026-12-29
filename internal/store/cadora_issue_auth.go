package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
)

const cadoraIssueAuthConfigKey = "cadora_issues_github"

// ErrCadoraAuthChanged indicates that the authorization was replaced,
// disconnected, or already rotated.
var ErrCadoraAuthChanged = errors.New("GitHub 授权已变更，请重新读取授权状态")

// CadoraIssueAuth is the locally stored authorization. Times are Unix
// milliseconds. Zero expiration times mean the tokens do not expire.
type CadoraIssueAuth struct {
	ConnID         string `json:"conn_id"`
	Rev            int64  `json:"rev"`
	AccessToken    string `json:"access_token"`
	RefreshToken   string `json:"refresh_token"`
	AccessExpires  int64  `json:"access_expires"`
	RefreshExpires int64  `json:"refresh_expires"`
	Login          string `json:"login"`
	ConnectedAt    int64  `json:"connected_at"`
	Updated        int64  `json:"updated"`
	Reauth         bool   `json:"reauth"`
	ReauthReason   string `json:"reauth_reason"`
}

func (s *Store) CadoraIssueAuth() (*CadoraIssueAuth, error) {
	return readCadoraIssueAuth(s.db)
}

func readCadoraIssueAuth(q dbq) (*CadoraIssueAuth, error) {
	var raw string
	err := q.QueryRow("SELECT value FROM config WHERE key=?", cadoraIssueAuthConfigKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var auth *CadoraIssueAuth
	if err := json.Unmarshal([]byte(raw), &auth); err != nil || auth == nil {
		return nil, errors.New("本地 GitHub 授权记录无法读取")
	}
	return auth, nil
}

func (s *Store) ConnectCadoraIssueAuth(auth CadoraIssueAuth) error {
	return s.write([]string{TopicIssues}, func(tx *sql.Tx) error {
		auth.ConnID = rand.Text()
		auth.Rev = 1
		auth.ConnectedAt = s.now()
		auth.Updated = auth.ConnectedAt
		return saveCadoraIssueAuth(tx, auth)
	})
}

func (s *Store) RotateCadoraIssueAuth(connID string, rev int64, accessToken, refreshToken string, accessExpires, refreshExpires int64) error {
	return s.updateCadoraIssueAuth(connID, &rev, func(auth *CadoraIssueAuth) {
		auth.AccessToken = accessToken
		auth.RefreshToken = refreshToken
		auth.AccessExpires = accessExpires
		auth.RefreshExpires = refreshExpires
		auth.Rev++
		auth.Reauth = false
		auth.ReauthReason = ""
	})
}

func (s *Store) SetCadoraIssueLogin(connID, login string) error {
	return s.updateCadoraIssueAuth(connID, nil, func(auth *CadoraIssueAuth) {
		auth.Login = login
	})
}

func (s *Store) MarkCadoraIssueReauth(connID string, rev int64, reason string) error {
	return s.updateCadoraIssueAuth(connID, &rev, func(auth *CadoraIssueAuth) {
		auth.Reauth = true
		auth.ReauthReason = reason
	})
}

// DropLegacyCadoraIssueToken removes the retired feedback setting during startup.
func (s *Store) DropLegacyCadoraIssueToken() (bool, error) {
	err := s.write([]string{"config"}, func(tx *sql.Tx) error {
		var found int
		if err := tx.QueryRow("SELECT 1 FROM config WHERE key=?", cadoraIssuesConfigKey).Scan(&found); err != nil {
			return err
		}
		log.Print("旧的反馈令牌已停用并会从本机删除，请到 GitHub 撤销它。")
		_, err := tx.Exec("DELETE FROM config WHERE key=?", cadoraIssuesConfigKey)
		return err
	})
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

func (s *Store) DisconnectCadoraIssueAuth() error {
	return s.write([]string{TopicIssues}, func(tx *sql.Tx) error {
		_, err := tx.Exec("DELETE FROM config WHERE key IN (?,?)", cadoraIssueAuthConfigKey, cadoraIssuesConfigKey)
		return err
	})
}

func (s *Store) updateCadoraIssueAuth(connID string, rev *int64, update func(*CadoraIssueAuth)) error {
	return s.write([]string{TopicIssues}, func(tx *sql.Tx) error {
		auth, err := readCadoraIssueAuth(tx)
		if err != nil {
			return err
		}
		if auth == nil || auth.ConnID != connID || (rev != nil && auth.Rev != *rev) {
			return ErrCadoraAuthChanged
		}
		update(auth)
		auth.Updated = s.now()
		return saveCadoraIssueAuth(tx, *auth)
	})
}

func saveCadoraIssueAuth(tx *sql.Tx, auth CadoraIssueAuth) error {
	raw, err := json.Marshal(auth)
	if err != nil {
		return err
	}
	_, err = tx.Exec("INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
		cadoraIssueAuthConfigKey, string(raw))
	return err
}
