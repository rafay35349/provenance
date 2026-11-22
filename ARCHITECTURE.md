# Architecture

This document is the onboarding contract for anyone — human or AI agent — changing this repository. Read it before writing code. It records not only what the code does but **why the constraints exist**, because most of them are cheap now and expensive to retrofit.

Last updated at the end of Phase 3A.

---

## 1. The Golden Rules

### 1.1 The engine is pure

`packages/game-core` contains **only** pure functions and types. No I/O, no clocks, no randomness, no platform APIs. Given the same inputs it returns the same outputs, and it never mutates what it is given.

Why: the authority, the client and the tests all execute the same rules. If the engine touched the network or the clock, the client could compute a different answer than the server, and every scoring dispute would be a bug hunt.

Practical consequences:

- No `Date.now()`, `new Date()`, `Math.random()`, `crypto.*`. A caller that needs a timestamp or a seed **passes it in** (the Durable Object owns both).
- No `fetch`, no `window`, no `document`, no `node:*`, no `cloudflare:*` imports.
- Rejections return the **same state reference** (`next === previous`), never throw. A late or duplicated message over a flaky socket is normal traffic.
- Everything is `readonly`; new objects are built with spread.

### 1.2 The server is the authority

Scores, timers, the deck order and the answers are decided server-side, inside one Durable Object per room. The client sends intent; it never sends results.

Why: a client that computes its own score is a client that can be edited. Every field the server can derive, it derives — including elapsed time.

Practical consequences:

- `RoomState.guesses` is the record of submitted answers; scores arrive via `REVEAL_ROUND` from the authority, never from a player.
- A challenge's answers (`lat`, `lon`, `year`) must **never** reach a client before the round is locked. The `Challenge` type is server-side only.
- Answer validation is deterministic (distance radius + year tolerance). There is no model, no LLM judge, and no paid API at runtime.

### 1.3 No generic AI-slop UI

The interface is a reading room with a scoreboard, not a dashboard: paper-toned surfaces, hairline rules, one accent colour, a serif for historical voice and a mono face for machine facts (codes, timers, scores).

Banned: gradient soup, rounded shadowed cards, emoji, purple, animated counters, confetti, dark-mode toggles, stock icon sets scattered over every label. See the Phase 2 design direction in the planning document for the full token set.

### 1.4 Content is evidence, not decoration

Every challenge carries at least two citations and a licence from a short allowlist, and the reveal shows the institution, the creator and the reasoning behind the date. Media is served from our own storage with metadata stripped: an unedited Wikimedia URL often contains the place and year in the filename, and EXIF often contains GPS, so hotlinking would leak the answer to anyone opening DevTools.

---

## 2. Monorepo map

```
.
├── packages/
│   ├── game-core/            pure rules, zero I/O
│   │   └── src/
│   │       ├── types.ts      RoomPhase, Player, Challenge, Guess, id aliases
│   │       ├── scoring.ts    haversine, distance/year/time scoring
│   │       ├── room.ts       Action union, RoomState, roomReducer
│   │       └── index.ts      public surface: room + types
│   └── content/              challenge schema and validation
│       └── src/
│           ├── schema.ts     Challenge, ChallengeMedia, ChallengeSource, allowlist
│           ├── validator.ts  validateChallenge(unknown) -> { valid, errors }
│           └── index.ts      public surface: schema + validator
└── apps/
    ├── web/                  React 19 + Vite client            (not started)
    └── server/               Cloudflare Worker + Durable Object (not started)
```

**Dependency direction:** `apps/*` may depend on `packages/*`; packages never depend on apps; `packages/content` does not yet depend on `packages/game-core` (challenge ids are plain strings at this layer). Keep it that way unless there is a concrete need.

**Trap:** the root `workspaces` glob is `packages/*` and `apps/*`. npm resolves the glob at install time and **errors if a matched directory has no `package.json`**, so never create an empty `apps/web/` or `packages/foo/` directory — create the manifest in the same change.

---

## 3. Package contracts

### `packages/game-core`

- `src/scoring.ts` is **deliberately not exported** from `index.ts`. It is internal maths until the round engine needs it. Do not re-export it without deciding on the public contract.
- `src/index.ts` exports `roomReducer`, `Action`, `RoomState` (via `export * from './room'`) and the shared types (via `export type * from './types'`).
- `tsconfig` sets `types: []` and `lib: ["ES2022"]`. That combination is what mechanically prevents DOM or Node globals leaking in. Do not add `"dom"` to `lib` here.

### `packages/content`

- `ALLOWED_LICENCE_CODES` is the single source of truth: `LicenceCode` is derived from it and the validator checks against the same array. Adding a licence is one edit in one place.
- `validateChallenge` never throws, always collects every error, and ignores unknown extra fields (so integrity fields such as `verificationStatus` can be added later without breaking the eight existing checks).
- Error strings are a user-facing artefact for whoever curates content, prefixed by field path (`media[0].licenceCode: …`). Do not reword them casually; tests assert them literally.

---

## 4. The purity rule for `packages/game-core` (exact)

Forbidden in this package:

| Forbidden | Why |
| --- | --- |
| `fetch`, `XMLHttpRequest`, `WebSocket` | The engine has no I/O; the authority does the talking |
| `window`, `document`, `localStorage`, any DOM global | Same rules must run in a Durable Object and in Node |
| `node:*` imports | Portability; the engine must run anywhere |
| `cloudflare:*` imports | The DO is an adapter around the engine, not part of it |
| `Date.now()`, `new Date()` | Non-deterministic; the caller supplies time |
| `Math.random()`, `crypto.*` | Non-deterministic; the DO owns the seed |
| `process.env` | Configuration is passed in |

Enforcement today is by construction: `lib: ["ES2022"]` and `types: []` mean the DOM and Node globals simply do not exist in this program, so a violation is a compile error. If the engine ever needs something from the outside world, the answer is a **parameter**, not an import.

---

## 5. Room authority: Cloudflare Durable Objects

Multiplayer is the requirement, so the authority was chosen before the UI was written.

- **One Durable Object instance per room.** All messages for a room are serialised through a single-threaded object, which removes an entire class of race conditions (double submits, timer races, out-of-order answers).
- **The reducer is the rules layer.** `roomReducer(state, action)` decides legality. The DO is a thin adapter that validates untrusted payloads, supplies the clock (`roundEndsAt`), picks the deck with its seeded RNG, persists `RoomState`, and broadcasts the resulting state version.
- **Timers are alarms.** A round deadline is a stored timestamp plus a DO alarm; clients render a countdown from a server-supplied `serverTime`. No per-second ticks and no client heartbeats — WebSocket messages count against the free plan's request budget.
- **Reconnect is a snapshot.** A reconnecting socket receives the full `RoomState` (including the current deadline and its own submitted guess), not a replay of events.
- **Hibernating sockets.** Idle rooms should cost nothing; clients stay connected while the object sleeps.

Free-tier budget to design within: 100k Worker requests/day, 100k Durable Object requests/day (WebSocket messages included), 13,000 GB-s/day, D1 5 GB, R2 10 GB.

---

## 6. State machine contract

```
LOBBY ──START_GAME──► ROUND_ACTIVE ──REVEAL_ROUND──► REVEAL ──NEXT_ROUND──► ROUND_ACTIVE
                            │                            └──── last round ──► FINAL_SCORE
                            └──────────END_GAME──────────────────────────────────► FINAL_SCORE
```

| Action | Allowed from | Effect |
| --- | --- | --- |
| `JOIN` | `LOBBY` only | Adds a player; ignored if the id is already seated |
| `TOGGLE_READY` | `LOBBY` only | Flips `isReady` for a seated player |
| `START_GAME` | `LOBBY` only | Requires ≥1 player and a non-empty deck; sets round index 0, clears guesses |
| `LOCK_IN_GUESS` | `ROUND_ACTIVE` only | First write wins; a second guess for the round is ignored |
| `REVEAL_ROUND` | `ROUND_ACTIVE` only | Moves to `REVEAL`, **adds** the supplied per-round points to each player's total |
| `NEXT_ROUND` | `REVEAL` only | Advances the index and clears guesses, or moves to `FINAL_SCORE` on the last round (index stays truthful) |
| `END_GAME` | anything but `FINAL_SCORE` | Moves to `FINAL_SCORE`; lets a host abandon a room |

Invariants that must survive refactors:

1. Invalid action ⇒ **identical** state object returned.
2. No mutation of the input, ever.
3. `REVEAL_ROUND` scores are additive, and the phase guard makes a repeated reveal a no-op rather than a double score.
4. Players absent from a reveal's `scores` map earn 0 for that round; unknown ids are ignored.

---

## 7. Scoring contract

All functions live in `packages/game-core/src/scoring.ts`, return **non-negative integers**, and treat unusable parameters as 0 points.

- **Distance** — haversine, Earth radius 6371 km. Returns `NaN` for non-finite coordinates (never 0, which would read as a perfect hit).
- **Location points** — `maxPoints × exp(−distanceKm / scale)`, rounded; `scale` is the per-difficulty knob (distance at which roughly 37% of the points survive).
- **Year points** — full marks within `toleranceYears`, linear decay to zero at `4 × toleranceYears`, then 0. Inclusive at the tolerance edge, zero exactly at the 4× edge.
- **Time bonus** — linear: `maxPoints × (1 − elapsed/duration)`, zero at or past the deadline and for negative elapsed time. Chosen over an exponential curve because it can be explained in one sentence of rules copy.

Round maximum, time-bonus share, and per-difficulty `scale`/`tolerance` are **caller configuration**, not constants in the engine.

---

## 8. Content integrity rules

- Licences accepted today: `PD`, `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`. Anything else is rejected; there is no "ask a human" path in code.
- At least two citations per challenge — one for the media record, one for the date or place.
- No empty or whitespace-only strings anywhere, including nested media and source items.
- Coordinates must be real (`lat` ±90, `lon` ±180), `toleranceYears ≥ 0`, `placePrecisionKm > 0`.
- Sourcing tiers: bulk-safe institutional open access (e.g. The Met Open Access, CC0) first; Wikimedia Commons only with licence metadata confirmed against the institution's own record; no unclear provenance.
- Media pipeline (Phase 8): download, resize, **strip EXIF/XMP/IPTC**, re-encode, store under an opaque key (`challenges/{id}/primary.webp`), serve from our own route, and show the exact `displayCredit` string with any modification disclosed.

---

## 9. Phase status

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Product discovery and technical planning | done |
| 1 | Workspace scaffold: workspaces, strict TS, CI, `game-core` types | done |
| 2A | Scoring maths: distance, year, time bonus | done |
| 2B | Room state machine (`roomReducer`) | done |
| 3A | Content schema and validator | done |
| 3B | Offline content importer + first curated corpus | next |
| 4 | Round engine end-to-end, server-authoritative, solo (a 1-seat room) | not started |
| 5 | Rooms and lobby: codes, seats, readiness, host role | not started |
| 6 | Synchronised rounds, timers, reveal, results | not started |
| 7 | Resilience: reconnect snapshots, host migration, rate limits | not started |
| 8 | Media pipeline and content at scale | not started |
| 9 | Polish and documentation | not started |
| 10 | Public release | not started |

Current test count: **145** (62 in `game-core`, 83 in `content`).

---

## 10. Quality gates and conventions

- `npm run verify` (typecheck across workspaces + all tests) must pass before a change is committed. CI runs it on every pull request.
- Conventional commit subjects (`feat(scope): …`, `chore: …`, `docs: …`). One phase per commit; do not mix unrelated work.
- No suppressions to make a check pass: no `@ts-ignore`, no `any` escape hatches, no skipped tests. Fix the cause.
- Dependencies are added reluctantly and justified in the commit message: no ORM, no state library, no validation library, no maths library, no component kit, no Tailwind yet.
- Type-level tests (`expectTypeOf`) are the mechanism that keeps the shared contract honest; keep them in step with the types.

---

## 11. Known deliberate gaps (do not "fix" these by surprise)

1. **`ROUND_LOCKED` is unreachable.** No action produces it, because `LOCK_IN_GUESS` never changes phase and `REVEAL_ROUND` requires `ROUND_ACTIVE`. When the DO needs "all players locked, awaiting reveal", change both rules in one commit.
2. **`scoring.ts` is not exported** from the `game-core` entry point.
3. **`year` is not required to fall inside `[yearEarliest, yearLatest]`.** Obvious next integrity rule; it belongs with the schema's integrity fields.
4. **The reducer does not validate coordinate ranges, seat numbers or the 8-player cap.** That is the socket boundary's job. A malformed guess reaching the engine scores 0 rather than throwing, so the failure is safe but silent — validate at the edge.
5. **No `apps/*` yet.** The client and the server arrive in Phases 4–6; the reducer and the scoring maths are already shaped for them.
6. **Node 25 is unsupported** by Vitest 5 (it allows `^22.12 || ^24 || >=26`). Use Node 24 via `.nvmrc`; the `EBADENGINE` warning is expected on other versions.
