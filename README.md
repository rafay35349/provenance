# Historical Exploration Game

A synchronous multiplayer game about historical archives. Players in a private room are shown a piece of authentic historical material — a photograph, an engraving, an archival document, an old map — and must commit to a guess: roughly **where** it is from and roughly **when** it is from. Each round then resolves by revealing the truth *and the evidence*: the institution holding the item, its catalogue record, the reasoning behind the date, the licence, and the photographer when known.

The premise is that the reveal is the product, not the guess. The game is built to feel like an interactive archive with a competitive layer on top, rather than a quiz with pictures.

## Status

Early development, built in small verified phases. The rules engine and content tooling exist and are tested; the client and the multiplayer server are not written yet.

| Area | What exists |
| --- | --- |
| `packages/game-core` | Shared types, scoring mathematics, room state machine (62 tests) |
| `packages/content` | Challenge schema and validator with a licence allowlist (83 tests) |
| `apps/web` | Not started — React client |
| `apps/server` | Not started — Cloudflare Worker + Durable Object room authority |

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the rules of this codebase and the phase roadmap.

## Tech stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Language | TypeScript 7, strict | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` from day one |
| Monorepo | npm workspaces | `packages/*` and `apps/*` |
| Frontend | React 19 + Vite | Planned; static output is free to host |
| Backend | Cloudflare Workers + Durable Objects | Planned; one Durable Object per room is the server authority |
| Storage | Cloudflare D1 + R2 | Planned; D1 for durable records, R2 for answer-safe media |
| Testing | Vitest 5 | Pure functions tested in milliseconds, no browser needed |
| CI | GitHub Actions | Typecheck and tests on every pull request |

No paid services and no paid AI APIs are required at runtime. Answer validation is deterministic rule-based maths, not a model.

## Requirements

- Node **24** (LTS). The range is `^24.0.0 || >=26.0.0`; `.nvmrc` pins 24 and CI uses it.
- npm 10+ (the lockfile is committed, and CI runs `npm ci`).

## Getting started

```bash
npm install     # installs every workspace
npm test        # runs the Vitest suites in all workspaces
```

Other useful commands:

```bash
npm run typecheck   # tsc --noEmit in every workspace
npm run verify      # typecheck + tests; the gate CI enforces
```

## Repository layout

```
packages/game-core/   pure rules: types, scoring, room reducer  (no I/O, ever)
packages/content/     challenge schema, validators, and later the offline importer
apps/web/             React client                                  (not started)
apps/server/          Cloudflare Worker + Durable Object authority    (not started)
```

## Content and licensing

Every challenge must have a traceable source and a licence from a short allowlist (`PD`, `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`), plus at least two citations. The validator enforces this at build time. Media is served from the project's own storage with metadata stripped, so that an image can never leak its own answer through a filename, URL or EXIF tag.

## Contributing

Read [ARCHITECTURE.md](./ARCHITECTURE.md) first — it documents the non-negotiable rules (purity of the engine, server authority, content licensing) and the current phase. Changes are expected to pass `npm run verify` and to stay inside the approved phase scope.
