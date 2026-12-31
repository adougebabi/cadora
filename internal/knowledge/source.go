package knowledge

import "embed"

// Source is this package's own source and the packs it ships, part of the space build id (internal/spacebuild).
//
//go:embed *.go packs
var Source embed.FS
