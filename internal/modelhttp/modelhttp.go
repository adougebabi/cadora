// Package modelhttp holds the one connection pool every model API request goes through (the API engine and
// the PM/inbox chat model), so repeated calls to the same endpoint reuse an open TCP+TLS connection instead of
// paying a new handshake each time.
package modelhttp

import (
	"net/http"
	"time"
)

// Transport is shared by all model API clients. Go's default keeps only 2 idle connections per host, so with
// several bots calling the same HTTP/1.1 endpoint (typical of OpenAI-compatible relays) the rest were closed
// after each request and re-dialed on the next. HTTP/2 endpoints multiplex on one connection either way.
var Transport = newTransport()

func newTransport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone() // keeps proxy-from-environment and dial timeouts
	t.MaxIdleConns = 128
	t.MaxIdleConnsPerHost = 32
	t.IdleConnTimeout = 90 * time.Second
	t.ForceAttemptHTTP2 = true
	return t
}

// Client returns a client on the shared pool; timeout 0 means none (the request's context bounds it).
func Client(timeout time.Duration) *http.Client {
	return &http.Client{Transport: Transport, Timeout: timeout}
}
