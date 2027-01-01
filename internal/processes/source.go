package processes

import "embed"

// Source is this package's own source, part of the space build id (internal/spacebuild).
//
//go:embed *.go
var Source embed.FS
