#!/bin/sh
# Builds release binaries for Linux and macOS (amd64, arm64) into dist/release. Copy the ones for machines
# that will join into <data>/releases on the control plane, so its /install.sh can hand them out.
set -eu
cd "$(dirname "$0")/.."
GO=${GO:-go}
sh scripts/build.sh >/dev/null
VERSION=$(git describe --tags --always --dirty 2>/dev/null || echo dev)
mkdir -p dist/release
for target in linux/amd64 linux/arm64 darwin/amd64 darwin/arm64; do
  os=${target%/*}; arch=${target#*/}
  CGO_ENABLED=0 GOOS=$os GOARCH=$arch $GO build -trimpath -ldflags "-s -w -X main.Version=$VERSION" -o "dist/release/cadora-$os-$arch" ./cmd/cadora
  echo "dist/release/cadora-$os-$arch"
done
