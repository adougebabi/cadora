package store

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// Ported from AEL hub/auth.go: PBKDF2 passwords, sessions stored only as hashes, CSRF token per session.

const SessionTTL = 30 * 24 * time.Hour

// PasswordRounds is the PBKDF2 cost for new passwords; tests lower it.
var PasswordRounds = 600_000

var userName = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,62}$`)

func RandomSecret(prefix string) string {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		panic(err)
	}
	return prefix + base64.RawURLEncoding.EncodeToString(raw[:])
}

func secretHash(secret string) []byte {
	sum := sha256.Sum256([]byte(secret))
	return sum[:]
}

// SetPassword creates the user or replaces its password. It is an operator action on the server host.
func (s *Store) SetPassword(name, password string) error {
	name = strings.ToLower(strings.TrimSpace(name))
	if !userName.MatchString(name) {
		return fail(400, "INVALID", "user name must be lowercase letters, digits, dot, dash or underscore")
	}
	if n := utf8.RuneCountInString(password); n < 12 || n > 1024 {
		return fail(400, "INVALID", "password must be 12 to 1024 characters")
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	hash, err := pbkdf2.Key(sha256.New, password, salt, PasswordRounds, 32)
	if err != nil {
		return err
	}
	return s.write(nil, func(tx *sql.Tx) error {
		_, err := tx.Exec(`INSERT INTO users(name,salt,hash,rounds,created) VALUES(?,?,?,?,?)
			ON CONFLICT(name) DO UPDATE SET salt=excluded.salt, hash=excluded.hash, rounds=excluded.rounds`, name, salt, hash, PasswordRounds, s.now())
		if err != nil {
			return err
		}
		// A new password ends that user's existing sessions.
		_, err = tx.Exec("DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE name=?)", name)
		return err
	})
}

// HasUsers reports whether anyone can log in yet.
func (s *Store) HasUsers() (bool, error) {
	var n int
	err := s.db.QueryRow("SELECT COUNT(*) FROM users").Scan(&n)
	return n > 0, err
}

type Session struct {
	Secret string `json:"-"`
	CSRF   string `json:"csrf"`
	User   string `json:"user"`
}

func (s *Store) Login(name, password string) (*Session, error) {
	name = strings.ToLower(strings.TrimSpace(name))
	var id, rounds int
	var salt, want []byte
	err := s.db.QueryRow("SELECT id, salt, hash, rounds FROM users WHERE name=?", name).Scan(&id, &salt, &want, &rounds)
	if errors.Is(err, sql.ErrNoRows) {
		// Spend the same time as a real check so user names cannot be probed.
		pbkdf2.Key(sha256.New, password, make([]byte, 16), PasswordRounds, 32)
		return nil, fail(401, "UNAUTHORIZED", "wrong user name or password")
	}
	if err != nil {
		return nil, err
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, rounds, 32)
	if err != nil {
		return nil, err
	}
	if subtle.ConstantTimeCompare(got, want) != 1 {
		return nil, fail(401, "UNAUTHORIZED", "wrong user name or password")
	}
	ses := &Session{Secret: RandomSecret("ses_"), CSRF: RandomSecret(""), User: name}
	err = s.write(nil, func(tx *sql.Tx) error {
		if _, err := tx.Exec("DELETE FROM sessions WHERE expires < ?", s.now()); err != nil {
			return err
		}
		_, err := tx.Exec("INSERT INTO sessions(secret_hash,user_id,csrf,expires) VALUES(?,?,?,?)", secretHash(ses.Secret), id, ses.CSRF, s.Now().Add(SessionTTL).UnixMilli())
		return err
	})
	return ses, err
}

func (s *Store) Logout(secret string) error {
	return s.write(nil, func(tx *sql.Tx) error {
		_, err := tx.Exec("DELETE FROM sessions WHERE secret_hash=?", secretHash(secret))
		return err
	})
}

// SessionUser returns the user name and CSRF token for a live session.
func (s *Store) SessionUser(secret string) (*Session, error) {
	return s.SessionUserContext(context.Background(), secret, "api.auth")
}

func (s *Store) SessionUserContext(ctx context.Context, secret, operation string) (*Session, error) {
	var ses Session
	var expires int64
	err := s.ReadDB(ctx, operation, "").scan("SELECT u.name, s.csrf, s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.secret_hash=?", []any{secretHash(secret)}, &ses.User, &ses.CSRF, &expires)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && expires <= s.now()) {
		return nil, fail(401, "UNAUTHORIZED", "session expired; log in again")
	}
	if err != nil {
		return nil, err
	}
	return &ses, nil
}
