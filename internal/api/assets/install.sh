#!/bin/sh
# Cadora installer, served by a control plane at /install.sh. It downloads the binary for this machine from
# that control plane and, with `space`, joins it and registers a service that starts at boot.
#
#   curl -fsSL __BASE__/install.sh | sh                                     # only install the binary
#   curl -fsSL __BASE__/install.sh | sh -s -- space --invite CODE --name mac # install, join, run as a service
set -eu
BASE="__BASE__"
os=$(uname -s | tr '[:upper:]' '[:lower:]')
arch=$(uname -m)
case "$arch" in
  x86_64 | amd64) arch=amd64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "cadora: unsupported CPU $arch" >&2; exit 1 ;;
esac
case "$os" in
  linux | darwin) ;;
  *) echo "cadora: unsupported system $os" >&2; exit 1 ;;
esac
if [ "$(id -u)" = 0 ]; then bindir=/usr/local/bin; else bindir="$HOME/.local/bin"; fi
mkdir -p "$bindir"
tmp="$bindir/.cadora.download.$$"
echo "downloading cadora for $os/$arch from $BASE"
if ! curl -fsSL "$BASE/download/cadora-$os-$arch" -o "$tmp"; then
  rm -f "$tmp"
  echo "cadora: this control plane has no binary for $os/$arch yet (put it in <data>/releases on the server)" >&2
  exit 1
fi
chmod +x "$tmp"
mv "$tmp" "$bindir/cadora"
echo "installed $bindir/cadora ($("$bindir/cadora" version))"
case ":$PATH:" in *":$bindir:"*) ;; *) echo "note: add $bindir to PATH" ;; esac

if [ "${1:-}" = "space" ]; then
  shift
  "$bindir/cadora" space join "$BASE" "$@"
  "$bindir/cadora" service install space
fi
