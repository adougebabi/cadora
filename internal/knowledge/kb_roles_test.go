package knowledge

import "testing"

func TestRolesAndEnforcedValidation(t *testing.T) {
	if _, err := Parse(RulesDir+"/a.md", []byte("---\nroles: [dev, pm]\n---\n# 甲\n")); err != nil {
		t.Fatalf("valid roles rejected: %v", err)
	}
	if _, err := Parse(RulesDir+"/b.md", []byte("---\nroles: [developer]\n---\n# 乙\n")); err == nil || err.(Issue).Code != "UNKNOWN_ROLE" {
		t.Fatalf("unknown role accepted: %v", err)
	}
	if _, err := Parse(RulesDir+"/c.md", []byte("---\nenforced_by: internal/x.go\n---\n# 丙\n")); err == nil || err.(Issue).Code != "ENFORCED_WITHOUT_PATHS" {
		t.Fatalf("enforced rule without paths accepted: %v", err)
	}
	d, _ := Parse(RulesDir+"/d.md", []byte("---\nroles: [design]\n---\n# 丁\n"))
	if d.For(RoleDev) || !d.For(RoleDesign) {
		t.Fatal("For ignores roles")
	}
	if e, _ := Parse(RulesDir+"/e.md", []byte("# 戊\n")); !e.For(RolePM) {
		t.Fatal("a rule without roles is for everyone")
	}
}
