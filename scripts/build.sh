#!/bin/sh
# Build the web app, embed it, and build the cadora binary.
#   sh scripts/build.sh [output]        default output: dist/cadora
#   VITE_DATA=mock pnpm --dir web build  builds the standalone demo instead (used for the published demo page)
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-$root/dist/cadora}
version=${VERSION:-$(git -C "$root" describe --tags --always --dirty 2>/dev/null || echo dev)}

cd "$root/web"
[ -d node_modules ] || pnpm install --frozen-lockfile
pnpm build
rm -rf "$root/internal/webui/dist"
cp -R dist "$root/internal/webui/dist"
printf 'Built web app goes here (scripts/build.sh).\n' > "$root/internal/webui/dist/README.txt"

cd "$root"
mkdir -p "$(dirname "$out")"
CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.Version=$version" -o "$out" ./cmd/cadora
echo "built $out ($version)"
