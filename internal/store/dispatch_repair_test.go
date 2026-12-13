package store

import "testing"

func TestInvestigationDispatchRecipient(t *testing.T) {
	s, _ := schedSetup(t)
	task, err := s.StartInvestigation("demo", NewInvestigation{Question: "检查群聊"})
	if err != nil {
		t.Fatal(err)
	}
	var to string
	if err := s.db.QueryRow(`SELECT json_extract(body,'$.to') FROM messages
		WHERE kind='dispatch' AND json_extract(body,'$.taskId')=?`, task.ID).Scan(&to); err != nil || to != "" {
		t.Fatalf("initial recipient = %q, err = %v", to, err)
	}
	for id, body := range map[string]string{
		"missing":  `{"note":"发起调查：检查群聊","reassignedTo":"dev"}`,
		"assigned": `{"note":"发起调查：检查群聊","to":"dev"}`,
		"other":    `{"note":"其他派工"}`,
		"invalid":  "bad json",
	} {
		s.testExec(t, `INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES(?,'group:demo','pm','dispatch',1,?)`, id, body)
	}
	for _, want := range []int64{1, 0} {
		r, err := s.db.Exec(schemaV37)
		if err != nil {
			t.Fatal(err)
		}
		if n, err := r.RowsAffected(); err != nil || n != want {
			t.Fatalf("updated %d, want %d: %v", n, want, err)
		}
		if got := s.RawMessageBody("missing"); got != `{"note":"发起调查：检查群聊","reassignedTo":"dev","to":""}` {
			t.Fatal(got)
		}
	}
}
