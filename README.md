# Provenance

**A multiplayer game of time and place.**

**[Play it live →](https://historical-exploration-game.historical-exploration-game.workers.dev)**

A room of players is shown a real historical object — a coin, a medal, a print — with no caption,
no date and no place. Everyone pins a location on the map and commits to a year. Then the archive
opens: the institution, the catalogue record, the reasoning behind the date, the licence, the maker.

The reveal is the product. The guess is how you get there.

---

## Features

- **Real-time multiplayer via WebSockets** — one Durable Object per room carries seats, readiness,
  guesses, pause and reveal over a single socket; joins, dropouts and reconnects are handled, not
  hoped for.
- **Server-authoritative scoring (anti-cheat)** — the answer's coordinates and year never leave the
  Worker before the reveal; room state is projected per recipient, and every point is arithmetic the
  server does.
- **Historical archive aesthetic with custom CSS tokens** — a hand-built palette (paper, ink, rule,
  stamp red), letterpress typography and a hand-written MapLibre style. No component library, no
  stock dashboard.
- **Zero-budget deployment on Cloudflare** — Workers, Durable Objects and D1 all on the free tier;
  the client ships as static assets beside the Worker, with no bucket and no vendor key.
- **A pure, deterministic engine** — the rules are a reducer with no clock and no I/O, which is why
  the awkward paths (pause, late guesses, reconnects, a host leaving mid-freeze) are actually
  tested.
- **120 licensed plates, metadata stripped** — the pipeline re-encodes every image and drops EXIF,
  GPS and filenames, so a plate cannot leak its own answer.
- **Pause without desync** — the host freezes the room's clock and every seat sees the same frozen
  second; nobody can guess while it holds.
- **Accessibility by default** — focus-trapped dialogs, live regions, a real radiogroup for
  difficulty, and a dust layer that is not mounted at all under `prefers-reduced-motion`.

## How to Play

1. **Host a room.** Sign the register with a display name, pick a difficulty, and share the
   six-character code. Everyone who joins plays the same rounds on the same clock.
2. **Pin your guess on the map and enter a year.** Click the coastline, city or border you believe
   in, then type the year the plate was made.
3. **Lock in and see the evidence.** The case file opens: the true place and date, your distance and
   date delta, the score, and the catalogue record — institution, maker, dating argument and licence
   — that settles it.

---

## Screenshots

![Welcome screen](./assets/welcome.png)

*The register: sign a name, host a room or join one with a six-character code.*

![Lobby](./assets/lobby.png)

*The call slip: room code, seats, readiness, and the difficulty the host will start at.*

![Case File Reveal](./assets/reveal.png)

*The case file: your guess against the truth, with the evidence that settles it.*

---

## What is Provenance?

**1. A room, not a queue.** The host mints a room code and picks a difficulty. Everyone else joins
with that code; up to five rounds are played in the same room, on the same clock.

| Difficulty | Round length | Full marks within |
| --- | --- | --- |
| Easy | 120 s | ±10 years |
| Normal | 90 s | ±5 years |
| Hard | 60 s | ±3 years |

**2. The plate.** A round opens with the object and nothing else. The image carries no filename and
no metadata that could betray it — that is enforced in the pipeline, not by discipline.

**3. Two commitments.** Click the map to place a guess, type a year, lock it in. Distance and date
are scored separately: geography on a shared 2,000 km scale, the year on a linear decay from the
round's tolerance, so a near-miss still pays.

**4. The reveal.** The truth, and the evidence for it: the collection it came from, the catalogue
record, the dating argument, the credit line and licence. Scores settle, then the host advances.

**5. Pause, without desync.** The host can freeze the clock for the room — for a dropped connection,
a doorbell, a disagreement about a coastline. Everyone sees the same frozen second, and nobody can
guess while it holds.

---

## Tech stack

| Layer | Choice | Why |
| --- | --- | --- |
| Language | **TypeScript 7**, `strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` | The wire protocol is types, not documentation |
| Monorepo | **npm workspaces** | `packages/*` for the engine, `apps/*` for the deployables |
| Client | **React 19**, **Vite 8** | Fast dev loop; the build ships as static assets beside the Worker |
| Styling | **Tailwind CSS v4** | A hand-built archive token set (paper, ink, rule, stamp red) with no component library |
| Server | **Cloudflare Workers** + **Durable Objects** | One object per room *is* the room: state, sockets, timers |
| Storage | **Cloudflare D1** | 120-challenge corpus; media is static, the answers are in SQL |
| Maps | **MapLibre GL JS** with a hand-written Natural Earth style | No raster tiles, no vendor key, colours that belong to the paper palette |
| Atmosphere | **tsParticles** (MIT) | Dust motes on the paper screens only |
| Tests | **Vitest 5** | Pure functions in milliseconds; no browser, no mocks-for-the-sake-of-it |
| CI | **GitHub Actions** | `typecheck` + `test` on every push and pull request |

No paid services and no AI APIs at runtime. Scoring is arithmetic, not a model.

---

## Architecture (the "why")

### A pure engine, so the rules can be argued with

`packages/game-core` is a deterministic state machine. It imports nothing, touches nothing, and
reads no clock: time and randomness are arguments, not ambient facts. A reducer call is
`(state, action) → state`, and the protocol types live beside it, so the client and the room
authority cannot drift apart without the compiler objecting.

The payoff is testability in the literal sense. All 97 engine tests are ordinary function calls
that finish in milliseconds — pause and resume, late guesses, reconnects mid-round, a host leaving
while the room is frozen. There is no server to boot and no socket to fake, which is why the
awkward paths are actually covered.

### The server is the authority

`apps/server` runs one Durable Object per room. It owns the deck, the clock, the answers and every
score:

- **Answers never leave the server before the reveal.** Room state is projected per recipient
  before it is sent; the challenge's coordinates and year are not in the payload until the round is
  over. A client cannot cheat by reading memory it was never given.
- **Timers survive eviction.** Rounds close on `storage.setAlarm`, never `setTimeout`. A room that
  hibernates for an hour still ends its round on time.
- **Pause is a stored fact.** Freezing measures the alarm, deletes it, and stores the remainder;
  resuming re-arms `now + remaining` and re-broadcasts the deadline. A reconnect during a pause is
  told the room is frozen; a host who leaves mid-pause releases the room rather than stranding it.
- **Every boundary is guarded.** 17 message types, validated on the way in *and* on the way out. A
  frame that does not match a known shape is dropped, not cast.

### The image pipeline

`npm run process:images` runs on a developer machine and treats the source CDN as hostile:

- A non-image `Content-Type` aborts the run. The Met CDN answers unknown agents with a bot-check
  page under `200 OK`; a downloader that trusts the status code would happily strip an HTML page.
- **`sharp` re-encodes every plate to WebP with all metadata dropped** — IPTC, XMP, ICC and GPS.
  `--self-test` proves it against a real GPS payload instead of trusting a default.
- Files land in `apps/web/public/media/<id>.webp` and the corpus is rewritten to relative
  `/media/...` URLs, so an image can never leak its own answer through a filename, a hostname or an
  EXIF tag.

**On R2:** today the 120 plates ship as Worker static assets, and that is deliberate — it keeps the
whole deployment on the free tier with no bucket to provision, no key to rotate and nothing to
misconfigure. R2 is the obvious upgrade the day the library outgrows a bundle: swap the output
directory for an upload and point the URLs at the bucket. The pipeline already writes opaque keys,
so that migration is a storage change, not a content rewrite.

---

## How to run locally

**Requirements:** Node 24 (`^24 || >=26`; `.nvmrc` pins 24), npm 10+.

```bash
# 1. Install every workspace
npm install

# 2. Create the local D1 database and its schema
cd apps/server
npx wrangler d1 migrations apply DB --local
cd ../..

# 3. Build the seed SQL from the corpus and load it into local D1
npm run seed:d1 -- --apply

# 4. Run the room authority (http://127.0.0.1:8787)
npm run dev -w @heg/server

# 5. In a second terminal, run the client (http://127.0.0.1:5173)
npm run dev -w @heg/web
```

Vite proxies `/api/*` to the Worker on 8787, so the app needs no base URL and the WebSocket upgrade
works on the same origin as the page.

**Checks:**

```bash
npm run typecheck   # tsc --noEmit in every workspace and scripts/
npm test            # 253 tests: 97 engine, 83 content, 73 server
npm run verify      # both — the gate CI enforces
```

**Deploying** (requires a Cloudflare account and `wrangler login`):

```bash
npm run build -w @heg/web
cd apps/server && npx wrangler deploy
```

The Worker serves `apps/web/dist` as assets and routes `/api/*` to itself first, so the SPA fallback
never swallows a WebSocket upgrade.

---

## Project phases

| Phase | Scope | What it produced |
| --- | --- | --- |
| **0 — Planning** | Product discovery and technical plan | The premise that the reveal is the product; the archive aesthetic and the rules that protect it |
| **1 — Scaffold** | Workspaces, strict TypeScript, CI, shared types | A repo where a type error fails the build before it fails a player |
| **2 — Game engine** | Scoring maths and the room state machine | A pure reducer: seats, rounds, guesses, pause, reveal, end — tested without a server |
| **3 — Durable Objects** | Worker shell, wire protocol, room authority | Server-authoritative rooms with alarms, hibernation and per-recipient redaction |
| **4 — Data pipeline** | Offline importers, validation, media processing | 120 licensed Rijksmuseum plates, metadata stripped, seeded into D1 |
| **5 — React UI** | Register, call slip, round, case file, final score | The game as it plays: map, year input, verdict, evidence, invite links, audio cues |
| **6 — Deployment & polish** | Workers deploy, atmosphere, accessibility | Live on Cloudflare; dust motes, warm parchment palette, keyboard-trapped dialogs, reduced-motion respect |

---

## Repository layout

```
packages/game-core/   pure rules: types, protocol, scoring, room reducer   (no I/O, ever)
packages/content/     challenge schema and validator (licence allowlist, citations)
apps/web/             React client, Tailwind tokens, MapLibre style, static media
apps/server/          Cloudflare Worker + one Durable Object per room
scripts/              importers, image pipeline, D1 seed generator, smoke harness
```

---

## Content and licensing

Every challenge carries a traceable source and a licence from a short allowlist (`PD`, `CC0-1.0`,
`CC-BY-4.0`, `CC-BY-SA-4.0`) plus at least two citations — one for the media record, one for the date
or place. The same validator runs in the importer, the seed generator and CI, so a plate cannot enter
the catalogue by a side door. Credits are shown verbatim in the reveal, with modification disclosed.

The shipped corpus is public-domain Rijksmuseum material.

---

## Accessibility

Focus is never lost: dialogs trap Tab, Escape closes them and focus returns where it came from;
difficulty is a real radiogroup; status changes are announced with `role="status"` and
`aria-live`; the dust layer is `aria-hidden`, `pointer-events: none`, and is not mounted at all
under `prefers-reduced-motion`.

---

## Further reading

[ARCHITECTURE.md](./ARCHITECTURE.md) holds the rules this codebase is held to — engine purity,
server authority, content integrity, and the conventions that keep the archive from turning into a
generic dashboard.
