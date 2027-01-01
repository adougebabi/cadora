package space

import "embed"

// Source is this package's own source, part of the space build id (internal/spacebuild).
//
//go:embed *.go *.cjs
var Source embed.FS
