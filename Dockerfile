# syntax=docker/dockerfile:1.7
# Cadora control plane. Multi-arch (linux/amd64, linux/arm64) without emulation: the web app and every
# binary are built on the build machine and cross-compiled; the final stage only copies files.
#
#   docker build --build-arg VERSION=v0.1.0 -t cadora .
#   docker run -d -p 8740:8740 -v cadora-data:/data cadora

ARG GO_VERSION=1.26.11
ARG NODE_VERSION=24

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS web
WORKDIR /src/web
RUN npm install -g pnpm@12.28.0
COPY web/package.json web/pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm build

FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-bookworm AS build
WORKDIR /src
ENV CGO_ENABLED=0 GOTOOLCHAIN=local
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web /src/web/dist/ ./internal/webui/dist/
ARG VERSION=dev
# Every platform's binary: the server's /install.sh hands them to machines joining as spaces (a Mac, a VPS).
# This step does not depend on the target platform, so a multi-arch build runs it once. The four builds run
# in parallel, and the Go build cache lives in a cache mount rather than in the layer: kept in the layer it
# was hundreds of MB that every CI run exported to the build cache again.
RUN --mount=type=cache,id=gobuild,target=/root/.cache/go-build \
    set -eu; mkdir -p /out/releases /out/data; pids=; \
    for t in linux/amd64 linux/arm64 darwin/amd64 darwin/arm64; do \
      GOOS=${t%/*} GOARCH=${t#*/} go build -trimpath -ldflags "-s -w -X main.Version=${VERSION}" \
        -o /out/releases/cadora-${t%/*}-${t#*/} ./cmd/cadora & pids="$pids $!"; \
    done; \
    fail=0; for p in $pids; do wait "$p" || fail=1; done; [ "$fail" = 0 ]
ARG TARGETOS TARGETARCH
RUN cp /out/releases/cadora-${TARGETOS}-${TARGETARCH} /out/cadora

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/cadora /usr/local/bin/cadora
COPY --from=build /out/releases/ /usr/share/cadora/releases/
COPY --from=build --chown=65532:65532 /out/data /data
ENV CADORA_DATA=/data CADORA_RELEASES=/usr/share/cadora/releases
VOLUME /data
EXPOSE 8740
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["/usr/local/bin/cadora", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/cadora"]
CMD ["server", "--addr", "0.0.0.0:8740"]
