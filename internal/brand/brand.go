// Package brand is the only place the product name appears in code (scope §16 "名字可以替换").
// Data formats, API paths, table names and protocol methods never use it.
package brand

const (
	// Name is the product name shown to people.
	Name = "Cadora"
	// Binary is the executable name used in help text and install commands.
	Binary = "cadora"
	// EnvPrefix prefixes environment variables, e.g. CADORA_DATA.
	EnvPrefix = "CADORA_"
	// DataDir is the default data directory name under the user's home.
	DataDir = ".cadora"
	// RepoDir is the knowledge directory inside a project repository.
	RepoDir = ".cadora"
	// BranchPrefix starts the name of each task branch in a project repository (e.g. cadora/T-12).
	BranchPrefix = "cadora/"
	// SessionCookie names the browser session cookie.
	SessionCookie = "cadora_session"
	// IssueRepo is the public repository that receives Cadora issue reports.
	IssueRepo = "adougebabi/cadora"
	// IssueRepoID scopes GitHub App user tokens to IssueRepo.
	IssueRepoID = 1491056183
	// GitHubAppClientID is the public client ID of the feedback app.
	GitHubAppClientID = ""
)

// RepoDirAliases are older names still read for a project's knowledge directory after a rename.
var RepoDirAliases = []string{}
