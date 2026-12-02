# Architecture

This document is the onboarding contract for anyone — human or AI agent — changing this repository. Read it before writing code. It records not only what the code does but **why the constraints exist**, because most of them are cheap now and expensive to retrofit.

Last updated at the end of Phase 6: the full game loop, pause and difficulty, the media pipeline and the Workers deployment are in place.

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
│   │       ├── difficulty.ts easy/normal/hard: duration and year tolerance
│   │       ├── protocol.ts   wire unions: ClientMessage, ServerMessage
│   │       └── index.ts      public surface: room, scoring, protocol, types
│   └── content/              challenge schema and validation
│       └── src/
│           ├── schema.ts     Challenge, ChallengeMedia, ChallengeSource, allowlist
│           ├── validator.ts  validateChallenge(unknown) -> { valid, errors }
│           └── index.ts      public surface: schema + validator
└── apps/
    ├── web/                  React 19 + Vite + Tailwind v4 client
    │   ├── public/media/         metadata-stripped WebP plates, shipped as static assets
    │   └── src/
    │       ├── App.tsx           screen switch, room code, when the dust layer mounts
    │       ├── components/       register, call slip, round, case file, final score
    │       ├── hooks/            useGameSocket: one socket, state from the authority
    │       ├── lib/              room codes, session id, frame validation, MapLibre style
    │       └── index.css         @theme tokens, the grain tile, the dust container
    └── server/               Cloudflare Worker + Durable Object
        └── src/
            ├── index.ts          Worker routes: health, room socket upgrade
            ├── room-do.ts        room authority: state, clock, sockets
            ├── message-guard.ts  untrusted payload validation
            ├── env.ts            bindings shared by Worker and DO
            └── *.test.ts         boundary tests (vitest)
```

**Dependency direction:** `apps/*` may depend on `packages/*`; packages never depend on apps; `packages/content` does not yet depend on `packages/game-core` (challenge ids are plain strings at this layer). Keep it that way unless there is a concrete need. `apps/web` imports `@heg/game-core` with `import type` only, so no rules code is bundled into the client — it holds the wire contract, not a second copy of the rules.

**Trap:** the root `workspaces` glob is `packages/*` and `apps/*`. npm resolves the glob at install time and **errors if a matched directory has no `package.json`**, so never create an empty `apps/web/` or `packages/foo/` directory — create the manifest in the same change.

---

## 3. Package contracts

### `packages/game-core`

- `src/scoring.ts` **is** exported (Phase 3E). The room authority scores each round with `calculateDistanceKm`, `calculateDistanceScore` and `calculateYearScore`; `calculateTimeBonus` is exported but unused, because guesses do not carry a server timestamp yet.
- `src/index.ts` exports `roomReducer`, `Action`, `RoomState` (via `export * from './room'`), the scoring functions (via `export * from './scoring'`), the wire protocol types (via `export type * from './protocol'`) and the shared types.
- `src/protocol.ts` is **types only** — no runtime values, no platform imports — because the client and the authority both import it. Both unions are pinned by `expectTypeOf` tests, so changing either without updating the tests fails to compile.
- `tsconfig` sets `types: []` and `lib: ["ES2022"]`. That combination is what mechanically prevents DOM or Node globals leaking in. Do not add `"dom"` to `lib` here.

### `packages/content`

- `ALLOWED_LICENCE_CODES` is the single source of truth: `LicenceCode` is derived from it and the validator checks against the same array. Adding a licence is one edit in one place.
- `validateChallenge` never throws, always collects every error, and ignores unknown extra fields (so integrity fields such as `verificationStatus` can be added later without breaking the eight existing checks).
- Error strings are a user-facing artefact for whoever curates content, prefixed by field path (`media[0].licenceCode: …`). Do not reword them casually; tests assert them literally.

### `apps/web`

- **Presentation only.** The client sends intent and renders the authority's state; it never computes a score, a readiness rule or a host flag. `Lobby` derives only what the UI must show (seat order, whether the Start button is enabled) from state the server already decided.
- **Difficulty is a lobby choice with a server twin.** The numbers the lobby prints (`120 s · ±10 years`, `90 s · ±5`, `60 s · ±3`) come from `DIFFICULTY_SETTINGS` in `game-core`, the same table the room authority reads for round length and year tolerance. A lobby that advertises different numbers than the room enforces would be worse than no setting at all.
- **Pause is host-only and server-owned.** `RoundView` sends `PAUSE`/`RESUME` and disables the map and the year field while `pausedRemainingMs` is set; the overlay is a real dialog portalled to `body`, so the dust layer at `z-30` stays behind it.
- `src/lib/server-message.ts` is the mirror of `apps/server/src/message-guard.ts`: a frame that does not match a known shape is dropped, and every field the UI renders is checked before React sees it. Extend both sides together.
- `useGameSocket` is the only owner of the socket. There is no store: state replacement on `ROOM_SNAPSHOT`/`ROOM_CHANGED` is the whole data flow, which is why a reconnect is just another snapshot.
- `src/index.css` clears the `--color-*` and `--font-*` namespaces, so Tailwind's default palette does not exist in this build. Use the `archive-*` tokens; `bg-red-500` will not compile into anything.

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
- **The reducer is the rules layer.** `roomReducer(state, action)` decides legality. The DO is a thin adapter that validates untrusted payloads, supplies the clock, picks the deck, persists `RoomState`, and broadcasts the resulting state version. The deadline is deliberately **not** part of `RoomState`: it lives in `ROUND_STARTED` and in the stored alarm, so there is exactly one copy and no chance of two clocks disagreeing.
- **Timers are alarms.** A round deadline is `Date.now() + duration` handed to `ctx.storage.setAlarm`, and clients render a countdown from the `endsAt` epoch-ms in `ROUND_STARTED`. No per-second ticks and no client heartbeats — WebSocket messages count against the free plan's request budget.
- **Reconnect is a snapshot.** A reconnecting socket receives the full `RoomState`, projected for that viewer, and never a replay of events. The deadline rides along: `ROUND_STARTED` carries `endsAt` and is re-sent with `resumed: true` when a socket rejoins mid-round, and a frozen room sends `ROUND_PAUSED` with the remaining milliseconds instead.
- **Pause is a stored fact, not a stopped timer.** `PAUSE_ROUND` reads the pending alarm, deletes it and records `pausedAt` / `pausedRemainingMs` in `RoomState`; `RESUME_ROUND` re-arms `now + remaining` and broadcasts the new deadline. Guesses are rejected while frozen, and a host who disconnects during a pause releases the room rather than stranding it.
- **Hibernating sockets.** Idle rooms should cost nothing; clients stay connected while the object sleeps.

Free-tier budget to design within: 100k Worker requests/day, 100k Durable Object requests/day (WebSocket messages included), 13,000 GB-s/day, D1 5 GB, R2 10 GB.

### The round loop, as implemented (Phase 3E)

```
START_GAME → SUBMIT_GUESS → (everyone locked | alarm) → REVEAL_ROUND → NEXT_ROUND → GAME_ENDED
                 ↕ PAUSE / RESUME   (host only, ROUND_ACTIVE only)
```

- `START_GAME` (host only) builds the deck, persists the `ROUND_ACTIVE` state, then `enterActiveRound()` computes `endsAt = Date.now() + duration` **once** and uses it for both `storage.setAlarm(endsAt)` and the broadcast `ROUND_STARTED`, so the countdown and the server cut-off cannot drift.
- `SUBMIT_GUESS` applies `LOCK_IN_GUESS`, echoes the submitter's own projection, and sends `PLAYER_LOCKED` (id only, never coordinates) to everyone else. When the number of guesses reaches the number of players, the authority calls `storage.setAlarm(Date.now())`: the past-dated alarm replaces the scheduled deadline and fires immediately, closing the round early without any extra state or message.
- `alarm()` is idempotent by phase. From `ROUND_ACTIVE` it calls `revealRound()`; from anything else it only clears itself. `revealRound()` scores, applies `REVEAL_ROUND`, deletes the alarm, and sends `ROUND_REVEALED` **per socket** with that viewer's projection, the answer, and this round's points. Deleting the alarm here is what stops a stale deadline from re-firing, and the phase guard makes a second reveal a no-op.
- `NEXT_ROUND` is host-only and accepted only in `REVEAL` (`not_host` / `round_not_allowed` otherwise). It advances the state and either opens the next round through `enterActiveRound()` or sends `GAME_ENDED` in `FINAL_SCORE`.
- Scoring lives in `scoreRound()` in `room-do.ts` for now: it assembles one entry per player who locked in and delegates all arithmetic to `game-core`. A player with no guess is absent from the map, which `REVEAL_ROUND` already treats as zero — the same rule as a disconnected player.
- `PAUSE` (host only) is legal only in `ROUND_ACTIVE`: it reads the stored alarm, deletes it, and records `pausedAt` with the remaining milliseconds. `RESUME` re-arms `Date.now() + pausedRemainingMs` and sends `ROUND_RESUMED { endsAt }`. Because the remaining time is measured rather than re-derived, a pause cannot quietly lengthen or shorten the round.
- Round length comes from `difficultySettings(state.difficulty).durationMs`. `ROUND_DURATION_MS` overrides it through `env` (clamped to 1s–10min) so the smoke harness can run 4-second rounds.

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
| `PAUSE_ROUND` | `ROUND_ACTIVE`, host only | Freezes the room and records the remaining milliseconds |
| `RESUME_ROUND` | `ROUND_ACTIVE` while paused, host only | Clears the pause; the authority re-arms the alarm |
| `END_GAME` | anything but `FINAL_SCORE` | Moves to `FINAL_SCORE`; lets a host abandon a room |

Invariants that must survive refactors:

1. Invalid action ⇒ **identical** state object returned.
2. No mutation of the input, ever.
3. `REVEAL_ROUND` scores are additive, and the phase guard makes a repeated reveal a no-op rather than a double score.
4. Players absent from a reveal's `scores` map earn 0 for that round; unknown ids are ignored.
5. A frozen room accepts no guesses, and a second `PAUSE_ROUND` returns the identical state, so the held time can never be measured twice.

---

## 7. Scoring contract

All functions live in `packages/game-core/src/scoring.ts`, return **non-negative integers**, and treat unusable parameters as 0 points.

- **Distance** — haversine, Earth radius 6371 km. Returns `NaN` for non-finite coordinates (never 0, which would read as a perfect hit).
- **Location points** — `maxPoints × exp(−distanceKm / scale)`, rounded. `scale` is a constant 2,000 km for every difficulty: the level changes the clock and the date tolerance, never the map, so two players can compare a pin.
- **Year points** — full marks within `toleranceYears` (taken from `DIFFICULTY_SETTINGS`: 10 / 5 / 3 years), linear decay to zero at `4 × toleranceYears`, then 0. Inclusive at the tolerance edge, zero exactly at the 4× edge.
- **Time bonus** — linear: `maxPoints × (1 − elapsed/duration)`. Exported but unused: a guess carries no server timestamp yet, so there is no elapsed time to score.

Round maximum, time-bonus share, and per-difficulty `scale`/`tolerance` are **caller configuration**, not constants in the engine.

---

## 8. Content integrity rules

- Licences accepted today: `PD`, `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`. Anything else is rejected; there is no "ask a human" path in code.
- At least two citations per challenge — one for the media record, one for the date or place.
- No empty or whitespace-only strings anywhere, including nested media and source items.
- Coordinates must be real (`lat` ±90, `lon` ±180), `toleranceYears ≥ 0`, `placePrecisionKm > 0`.
- Sourcing tiers: bulk-safe institutional open access (e.g. The Met Open Access, CC0) first; Wikimedia Commons only with licence metadata confirmed against the institution's own record; no unclear provenance.
- Media pipeline (implemented): `npm run process:images` downloads each plate, aborts on a non-image response, resizes it, **strips EXIF/XMP/IPTC/GPS** with `sharp`, re-encodes to WebP and writes `apps/web/public/media/<id>.webp`, rewriting the corpus to relative `/media/...` URLs. `--self-test` proves the strip against a real GPS payload. Plates ship as Worker static assets (no R2 binding; the keys are already opaque, so moving to a bucket later is a storage change), and the exact `displayCredit` string is shown with any modification disclosed.

---

## 9. Phase status

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Product discovery and technical planning | done |
| 1 | Workspace scaffold: workspaces, strict TS, CI, `game-core` types | done |
| 2A | Scoring maths: distance, year, time bonus | done |
| 2B | Room state machine (`roomReducer`) | done |
| 3A | Content schema and validator | done |
| 3B | Server Worker shell: health route, room socket upgrade, DO binding | done |
| 3C | Wire protocol: client/server message unions, type-tested | done |
| 3D | Room Durable Object: hibernation, persistence, per-recipient redaction | done |
| 3E | Round loop: alarms, reveal scoring, next-round flow | done |
| 4 | Offline importers: Met Open Access and Rijksmuseum → validated, place-balanced corpus | done |
| 5A | Client scaffold: Vite + React 19, Tailwind v4 archive tokens | done |
| 5B | Lobby UI and WebSocket client | done |
| 5C | Client game loop: map, year input, reveal and results | done |
| 5D | Pause/resume and per-room difficulty, protocol through UI | done |
| 6 | Room codes, join-by-code and invite links | done |
| 7 | Resilience: reconnect snapshots, presence, rate limits | partial — snapshots and presence done, rate limits outstanding |
| 8 | Media pipeline, offline importer and content at scale | done — 120 plates, metadata stripped, shipped as static assets |
| 9 | Polish and documentation | done |
| 10 | Public release | not started — repository finalised, publication pending |

Current test count: **253** (97 in `game-core`, 83 in `content`, 73 in `server`), plus a live smoke harness run against `wrangler dev`. The client has no test setup of its own; the rules it renders are covered in the packages that own them.

**Client status:** the loop is complete — register, call slip with a difficulty choice, round (map pin, year, host pause), case file with the evidence, and a final score with rematch. The dust layer mounts only on the paper screens, so the plate and the dossier stay still to read.

---

## 10. Quality gates and conventions

- `npm run verify` (typecheck across workspaces + all tests) must pass before a change is committed. CI runs it on every pull request.
- Conventional commit subjects (`feat(scope): …`, `chore: …`, `docs: …`). One phase per commit; do not mix unrelated work.
- No suppressions to make a check pass: no `@ts-ignore`, no `any` escape hatches, no skipped tests. Fix the cause.
- Dependencies are added reluctantly and justified in the commit message: no ORM, no state library, no validation library, no maths library, no component kit, no icon set. Tailwind v4 is installed and limited to the `archive-*` tokens; adding a colour outside `@theme` is the review flag.
- Type-level tests (`expectTypeOf`) are the mechanism that keeps the shared contract honest; keep them in step with the types.

---

## 11. Known deliberate gaps (do not "fix" these by surprise)

1. **`ROUND_LOCKED` is unreachable.** No action produces it, because `LOCK_IN_GUESS` never changes phase and `REVEAL_ROUND` requires `ROUND_ACTIVE`. Early close is now handled without it: the authority sets an alarm for `Date.now()` when the last player locks, and the alarm reveals through the normal path. Keep it that way unless the reveal needs a separate "awaiting" beat.
2. **The corpus is small.** The deck is dealt from the 120 plates in D1, and a requested round count is clamped to what the table can supply. There is no per-room history, so two simultaneous rooms can draw the same plate.
3. **`year` is not required to fall inside `[yearEarliest, yearLatest]`.** Obvious next integrity rule; it belongs with the schema's integrity fields.
4. **The reducer does not validate coordinate ranges, seat numbers or the 8-player cap.** That is the socket boundary's job (`message-guard.ts` covers ranges and shapes today; the seat cap and rate limits do not exist yet). A malformed guess reaching the engine scores 0 rather than throwing, so the failure is safe but silent — validate at the edge.
5. **`wrangler dev` persists Durable Object state.** Rooms live in `apps/server/.wrangler/state` and survive a restart, so a demo can open a room that is already mid-round, where every join is refused with `join_rejected` and Start fails with `start_rejected`. **Wipe it before a demo**: `rm -rf apps/server/.wrangler/state`. The client now uses real room codes, so a stale code can be typed in; the harness avoids this with a fresh id per run.
6. **Presence is best-effort and unpaced.** `isConnected` is cleared when a socket closes and set again on reconnect, so a brief drop reads as away for its duration; there is no grace period. Rate limits on joins, guesses and pauses are still outstanding (the rest of Phase 7).
7. **Node 25 is unsupported** by Vitest 5 (it allows `^22.12 || ^24 || >=26`). Use Node 24 via `.nvmrc`; the `EBADENGINE` warning is expected on other versions.
