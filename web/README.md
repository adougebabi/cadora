# Cadora web

React + Vite PWA. Rules: [docs/frontend-spec.md](../docs/frontend-spec.md) (stack, tokens, states) and [docs/ui-spec.md](../docs/ui-spec.md) (visual and interaction rules, checklist).

The current build is a demo on mock data (`src/mock/`); the query hooks in `src/lib/queries.ts` stay the same when the real API replaces it.

```sh
pnpm install
pnpm dev          # local dev server
pnpm build        # type-check and build to dist/
pnpm preview --port 4917
node e2e/screens.mjs http://localhost:4917 <out-dir>   # screenshots: 375/1280 × light/dark, flags horizontal overflow
node e2e/flow.mjs http://localhost:4917 <out-dir>      # walks request → progress → group → bot rename
```
