package space

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Each service has its own port: {{port}} is the first one's, {{port:<name>}} any one's, and commands
// get $PORT_<NAME> / $BASE_URL_<NAME>.
func TestServicesGetTheirOwnPorts(t *testing.T) {
	e := &verifyEnv{port: 4001, baseURL: "http://127.0.0.1:4001", ports: map[string]int{"preview": 4001, "api": 4002, "web-ui": 4003}, names: []string{"preview", "api", "web-ui"}}
	if got := e.expand("a {{port}} b {{port:api}} c {{port:web-ui}}"); got != "a 4001 b 4002 c 4003" {
		t.Fatalf("expand = %q", got)
	}
	vars := e.serviceVars()
	if vars["BASE_URL"] != "http://127.0.0.1:4001" || vars["BASE_URL_API"] != "http://127.0.0.1:4002" || vars["PORT_WEB_UI"] != "4003" {
		t.Fatalf("vars = %v", vars)
	}
	if got := e.url("http://127.0.0.1:{{port:api}}/healthz"); got != "http://127.0.0.1:4002/healthz" {
		t.Fatalf("url = %q", got)
	}
}

// A second service's health check goes to its own port, not the first service's.
func TestSecondServiceHealthUsesItsPort(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) }))
	defer srv.Close()
	port := srv.URL[strings.LastIndex(srv.URL, ":")+1:]
	// The "api" service is already listening (the test server); its start command just stays up.
	r := &Recipe{Services: []Service{
		{Name: "first", Start: "sleep 30", Health: srv.URL + "/", Timeout: 5},
		{Name: "api", Start: "sleep 30", Health: "http://127.0.0.1:" + port + "/healthz", Timeout: 5},
	}}
	env, broken := startEnv(context.Background(), t.TempDir(), r, newReporter(&Node{}, "R-1", func() {}))
	defer env.stop()
	if broken != nil {
		t.Fatalf("broken: %+v", broken)
	}
	if env.ports["first"] == env.ports["api"] || env.ports["first"] != env.port {
		t.Fatalf("ports = %v (first %d)", env.ports, env.port)
	}
}
