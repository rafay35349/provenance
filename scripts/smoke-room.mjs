#!/usr/bin/env node
/**
 * Live smoke test for the room Durable Object loop.
 *
 * Drives two WebSocket clients through join -> ready -> start -> guesses ->
 * reveal -> next round -> game over, and asserts what tsc cannot check:
 *
 *   1. a player receives PLAYER_LOCKED for an opponent's submission, but never
 *      the opponent's coordinates, and never challenge ids beyond the round in
 *      progress;
 *   2. the round closes early when every player has locked, and on the alarm
 *      when they have not;
 *   3. the reveal carries the answer and this round's points, and totals
 *      accumulate across rounds;
 *   4. NEXT_ROUND is host-only and ends the game after the last round.
 *
 * The deck is built from D1 now, so local D1 must hold at least three
 * challenges before this runs: seed the corpus, then start the dev server.
 *
 * Usage: start `wrangler dev --var ROUND_DURATION_MS:4000` in apps/server, then
 *   node scripts/smoke-room.mjs
 * Override the origin with SMOKE_URL if the dev server is elsewhere.
 */

import assert from 'node:assert/strict';

const BASE_URL = process.env['SMOKE_URL'] ?? 'http://127.0.0.1:8787';
const ROOM_ID = `smoke-${Date.now()}`;
const WS_URL = `${BASE_URL.replace(/^http/, 'ws')}/api/rooms/${ROOM_ID}/ws`;

/** Must match the `--var ROUND_DURATION_MS:4000` passed to wrangler dev. */
const ROUND_MS = Number(process.env['SMOKE_ROUND_MS'] ?? 4_000);
const TIMEOUT_MS = ROUND_MS * 3 + 4_000;

/** Player 1's guess — the numbers that must never reach player 2. */
const P1_GUESS = { lat: 40.7128, lon: -74.006, year: 1905 };
const P2_GUESS = { lat: 51.5074, lon: -0.1278, year: 1890 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Client {
  constructor(label) {
    this.label = label;
    this.entries = [];
    this.ws = new WebSocket(WS_URL);
    this.ws.addEventListener('message', (event) => {
      this.entries.push({ at: Date.now(), message: JSON.parse(event.data) });
    });
  }

  get messages() {
    return this.entries.map((entry) => entry.message);
  }

  async open() {
    if (this.ws.readyState === WebSocket.OPEN) {
      return;
    }

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`${this.label}: open timed out`));
      }, TIMEOUT_MS);

      const onOpen = () => {
        cleanup();
        resolve();
      };

      const onError = () => {
        cleanup();
        reject(new Error(`${this.label}: failed to open ${WS_URL}`));
      };

      const cleanup = () => {
        clearTimeout(timer);
        this.ws.removeEventListener('open', onOpen);
        this.ws.removeEventListener('error', onError);
      };

      this.ws.addEventListener('open', onOpen);
      this.ws.addEventListener('error', onError);
    });
  }

  send(message) {
    this.ws.send(JSON.stringify(message));
  }

  count(type) {
    return this.messages.filter((message) => message.type === type).length;
  }

  /** Waits until the `nth` (1-based) message of `type` has arrived. */
  async waitForNth(type, nth, label) {
    const deadline = Date.now() + TIMEOUT_MS;

    while (Date.now() < deadline) {
      const matches = this.entries.filter(
        (entry) => entry.message.type === type,
      );

      if (matches.length >= nth) {
        return matches[nth - 1];
      }

      await sleep(20);
    }

    throw new Error(
      `${this.label}: timed out waiting for ${label}. Received: ${JSON.stringify(this.messages)}`,
    );
  }

  async waitFor(predicate, label) {
    const deadline = Date.now() + TIMEOUT_MS;

    while (Date.now() < deadline) {
      const match = this.entries.find((entry) => predicate(entry.message));

      if (match !== undefined) {
        return match;
      }

      await sleep(20);
    }

    throw new Error(
      `${this.label}: timed out waiting for ${label}. Received: ${JSON.stringify(this.messages)}`,
    );
  }

  /**
   * Like `waitFor`, but ignores anything received before `sinceAt`.
   *
   * Needed once the room has been through the same phase twice: a state that
   * recurs (a lobby, a live round) cannot be identified by shape alone.
   */
  async waitForAfter(sinceAt, predicate, label) {
    const deadline = Date.now() + TIMEOUT_MS;

    while (Date.now() < deadline) {
      const match = this.entries.find(
        (entry) => entry.at >= sinceAt && predicate(entry.message),
      );

      if (match !== undefined) {
        return match;
      }

      await sleep(20);
    }

    throw new Error(
      `${this.label}: timed out waiting for ${label}. Received: ${JSON.stringify(this.messages)}`,
    );
  }

  latest(predicate) {
    return [...this.messages].reverse().find(predicate);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Already closed.
    }
  }
}

const isSnapshot = (message) => message.type === 'ROOM_SNAPSHOT';
const isChanged = (message) => message.type === 'ROOM_CHANGED';
const isPhase = (phase) => (message) =>
  isChanged(message) && message.state.phase === phase;

function check(label, condition) {
  assert.ok(condition, label);
  console.log(`  PASS  ${label}`);
}

async function main() {
  console.log(`Room under test: ${ROOM_ID}`);
  console.log(`WebSocket URL:   ${WS_URL}`);
  console.log(`Round duration:  ${ROUND_MS} ms\n`);

  const p1 = new Client('p1');
  const p2 = new Client('p2');

  try {
    await p1.open();
    await p2.open();
    console.log('both clients connected\n');

    // --- Join -------------------------------------------------------------
    p1.send({ type: 'JOIN', displayName: 'Ada', sessionId: 'p1' });
    const p1Snapshot = await p1.waitForNth('ROOM_SNAPSHOT', 1, 'p1 snapshot');

    check(
      'p1 is the host on first join',
      p1Snapshot.message.state.players['p1']?.isHost === true,
    );

    p2.send({ type: 'JOIN', displayName: 'Bea', sessionId: 'p2' });
    const p2Snapshot = await p2.waitForNth('ROOM_SNAPSHOT', 1, 'p2 snapshot');

    check(
      'p2 sees two players',
      Object.keys(p2Snapshot.message.state.players).length === 2,
    );
    check(
      'p2 is not the host',
      p2Snapshot.message.state.players['p2']?.isHost === false,
    );
    check(
      'seats are deterministic',
      p2Snapshot.message.state.players['p1']?.seat === 0 &&
        p2Snapshot.message.state.players['p2']?.seat === 1,
    );

    // --- Ready ------------------------------------------------------------
    p1.send({ type: 'TOGGLE_READY' });
    p2.send({ type: 'TOGGLE_READY' });

    await p1.waitFor(
      (m) =>
        isChanged(m) &&
        m.state.players['p1']?.isReady === true &&
        m.state.players['p2']?.isReady === true,
      'both players ready',
    );

    check('both players reported ready', true);

    // --- Round 0 starts ---------------------------------------------------
    p1.send({ type: 'START_GAME', config: { roundCount: 3 } });

    const started0 = await p2.waitForNth('ROUND_STARTED', 1, 'ROUND_STARTED');
    const started0ReceivedAt = started0.at;

    check('round started at index 0', started0.message.roundIndex === 0);
    check(
      'ROUND_STARTED carries a server deadline',
      typeof started0.message.endsAt === 'number' &&
        started0.message.endsAt > started0ReceivedAt,
    );
    check(
      'the deadline matches the configured round length',
      started0.message.endsAt - started0ReceivedAt <= ROUND_MS &&
        started0.message.endsAt - started0ReceivedAt > ROUND_MS / 2,
    );

    const activeState0 = p2.latest(isPhase('ROUND_ACTIVE'));

    check('phase is ROUND_ACTIVE', activeState0 !== undefined);
    check(
      'deck is truncated to the round in progress',
      Array.isArray(activeState0.state.deck) && activeState0.state.deck.length === 1,
    );
    check(
      'the started round is the first id the deck was built from',
      activeState0.state.deck[0] === started0.message.challengeId,
    );

    // --- Rejections while the round is live -------------------------------
    p2.send({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: P2_GUESS });

    const p2OwnState = await p2.waitFor(
      (m) => isChanged(m) && m.state.guesses['p2'] !== undefined,
      "p2's own submitted guess",
    );

    check(
      'p2 receives its own guess back',
      p2OwnState.message.state.guesses['p2'].lat === P2_GUESS.lat,
    );

    p2.send({ type: 'SUBMIT_GUESS', roundIndex: 7, guess: P2_GUESS });
    const stale = await p2.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'stale_round',
      'stale round rejection',
    );

    check('a guess for the wrong round is rejected', stale.message.message === 'stale_round');

    p2.send({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: { lat: 1, lon: 1, year: 1 } });
    const duplicate = await p2.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'guess_already_locked',
      'duplicate guess rejection',
    );

    check(
      'a second guess is rejected',
      duplicate.message.message === 'guess_already_locked',
    );

    p2.ws.send('not json at all');
    const malformed = await p2.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'invalid_json',
      'malformed message rejection',
    );

    check('malformed JSON is rejected', malformed.message.message === 'invalid_json');

    // --- p1 locks in: the redaction assertion -----------------------------
    const p1GuessSentAt = Date.now();
    p1.send({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: P1_GUESS });

    const lockEvent = await p2.waitFor(
      (m) => m.type === 'PLAYER_LOCKED' && m.playerId === 'p1',
      'PLAYER_LOCKED for p1 on p2',
    );

    check('p2 receives PLAYER_LOCKED for p1', lockEvent.message.playerId === 'p1');

    const p1OwnState = await p1.waitFor(
      (m) => isChanged(m) && m.state.guesses['p1'] !== undefined,
      "p1's own submitted guess",
    );

    check(
      'p1 receives its own guess back',
      p1OwnState.message.state.guesses['p1'].lat === P1_GUESS.lat,
    );
    check(
      "p1 does not see p2's guess either",
      p1OwnState.message.state.guesses['p2'] === undefined,
    );

    // --- Early close: everyone is in --------------------------------------
    const reveal0 = await p2.waitForNth('ROUND_REVEALED', 1, 'round 0 reveal');
    const earlyCloseMs = reveal0.at - p1GuessSentAt;

    check(
      'the round closes as soon as the last player locks',
      earlyCloseMs < ROUND_MS - 500,
    );
    check(
      'round 0 reveal reports the reveal phase',
      reveal0.message.state.phase === 'REVEAL',
    );
    check(
      'the reveal carries the answer',
      typeof reveal0.message.answer?.lat === 'number' &&
        typeof reveal0.message.answer?.year === 'number',
    );
    // The dossier must come from the corpus row, not from a constant here.
    check(
      'the reveal carries the curated dossier',
      typeof reveal0.message.evidence?.title === 'string' &&
        reveal0.message.evidence.title.length > 0 &&
        typeof reveal0.message.evidence.dateReasoning === 'string' &&
        reveal0.message.evidence.dateReasoning.length > 0,
    );

    const p1Reveal0 = await p1.waitForNth('ROUND_REVEALED', 1, 'round 0 reveal');
    const scores0 = p1Reveal0.message.scores;

    check(
      'the reveal scores both players',
      typeof scores0['p1'] === 'number' && typeof scores0['p2'] === 'number',
    );
    // Deliberately content-neutral: which guess is closer depends on the row
    // the deck served, so this checks the shape of the points, not an ordering
    // that only held for the old fixed mock answer.
    check(
      'both guesses earn a finite, non-negative score',
      Number.isFinite(scores0['p1']) &&
        Number.isFinite(scores0['p2']) &&
        scores0['p1'] >= 0 &&
        scores0['p2'] >= 0,
    );
    check(
      'round points are added to the running totals',
      p1Reveal0.message.state.players['p1'].score === scores0['p1'] &&
        p1Reveal0.message.state.players['p2'].score === scores0['p2'],
    );

    // Leak check after the round is over: p2 may now see both guesses, but the
    // wire log from the live round must still have been clean.
    const liveLog = JSON.stringify(
      p2.entries
        .filter((entry) => entry.message.type !== 'ROUND_REVEALED')
        .map((entry) => entry.message),
    );

    check(
      "p2's live log contained no p1 latitude",
      !liveLog.includes(String(P1_GUESS.lat)),
    );
    check(
      "p2's live log contained no p1 longitude",
      !liveLog.includes(String(P1_GUESS.lon)),
    );

    const p2LiveGuesses = p2.entries
      .filter((entry) => isChanged(entry.message))
      .filter((entry) => entry.message.state.phase === 'ROUND_ACTIVE')
      .flatMap((entry) => Object.keys(entry.message.state.guesses));

    check(
      'p2 only ever saw its own key in guesses while playing',
      p2LiveGuesses.every((key) => key === 'p2'),
    );

    // --- NEXT_ROUND is host-only ------------------------------------------
    p2.send({ type: 'NEXT_ROUND' });
    const notHost = await p2.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'not_host',
      'not_host rejection',
    );

    check('a non-host cannot advance the round', notHost.message.message === 'not_host');

    // --- Round 1: nobody guesses, so the alarm closes it ------------------
    p1.send({ type: 'NEXT_ROUND' });

    const started1 = await p2.waitForNth('ROUND_STARTED', 2, 'round 1 started');

    check('the host advances to round 1', started1.message.roundIndex === 1);
    check(
      'round 1 opens a fresh deadline',
      started1.message.endsAt > started0.message.endsAt,
    );
    check(
      'the deck now reveals two challenge ids',
      p2.latest((m) => isChanged(m) && m.state.phase === 'ROUND_ACTIVE')?.state
        .deck.length === 2,
    );

    const reveal1 = await p2.waitForNth('ROUND_REVEALED', 2, 'round 1 reveal');
    const timerMs = reveal1.at - started1.at;

    check(
      'an idle round runs to the deadline',
      timerMs >= ROUND_MS - 500 && timerMs < ROUND_MS + 3_000,
    );
    check(
      'nobody guessing means nobody scores',
      Object.keys(reveal1.message.scores).length === 0,
    );
    check(
      'totals are unchanged after an idle round',
      reveal1.message.state.players['p1'].score === scores0['p1'] &&
        reveal1.message.state.players['p2'].score === scores0['p2'],
    );

    // --- Round 2: one player guesses, the timer closes it -----------------
    p1.send({ type: 'NEXT_ROUND' });

    const started2 = await p2.waitForNth('ROUND_STARTED', 3, 'round 2 started');

    check('the host advances to round 2', started2.message.roundIndex === 2);

    p1.send({ type: 'SUBMIT_GUESS', roundIndex: 2, guess: P1_GUESS });

    // Even the host cannot skip a live round: the reveal is a shared beat.
    p1.send({ type: 'NEXT_ROUND' });
    const notYet = await p1.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'round_not_allowed',
      'round_not_allowed rejection',
    );

    check(
      'NEXT_ROUND is refused while a round is live',
      notYet.message.message === 'round_not_allowed',
    );

    const reveal2 = await p1.waitForNth('ROUND_REVEALED', 3, 'round 2 reveal');
    const scores2 = reveal2.message.scores;

    check(
      'only the player who locked in scores',
      typeof scores2['p1'] === 'number' &&
        scores2['p1'] >= 0 &&
        scores2['p2'] === undefined,
    );
    check(
      'totals accumulate across rounds',
      reveal2.message.state.players['p1'].score === scores0['p1'] + scores2['p1'],
    );

    // --- Game over --------------------------------------------------------
    p1.send({ type: 'NEXT_ROUND' });

    const ended = await p2.waitForNth('GAME_ENDED', 1, 'GAME_ENDED');

    check('the game ends after the last round', ended.message.state.phase === 'FINAL_SCORE');
    check(
      'the final index stays on the round that just ended',
      ended.message.state.currentRoundIndex === 2,
    );
    check('the final deck holds all three rounds', ended.message.state.deck.length === 3);
    check(
      'the final totals are the sum of the reveals',
      ended.message.state.players['p1'].score === scores0['p1'] + scores2['p1'] &&
        ended.message.state.players['p2'].score === scores0['p2'],
    );

    // --- Reset: a rematch, not a reload -----------------------------
    const finalP1 = ended.message.state.players['p1'].score;
    const finalP2 = ended.message.state.players['p2'].score;

    // A guest cannot reset the room, even with the game over.
    p2.send({ type: 'RESET_ROOM' });
    const resetNotHost = await p2.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'not_host',
      'not_host rejection for RESET_ROOM',
    );

    check(
      'a non-host cannot reset the room',
      resetNotHost.message.message === 'not_host',
    );

    const resetSentAt = Date.now();
    p1.send({ type: 'RESET_ROOM' });

    const resetState = await p2.waitForAfter(
      resetSentAt,
      (m) => isChanged(m) && m.state.phase === 'LOBBY',
      'room reset to the lobby',
    );
    const resetRoom = resetState.message.state;

    check('the room returns to the lobby', resetRoom.phase === 'LOBBY');
    check('the deck is cleared', resetRoom.deck.length === 0);
    check('the round index is back to zero', resetRoom.currentRoundIndex === 0);
    check(
      'every guess is cleared',
      Object.keys(resetRoom.guesses).length === 0,
    );
    check(
      'both seats survive the reset',
      Object.keys(resetRoom.players).length === 2 &&
        resetRoom.players['p1']?.isHost === true,
    );
    check(
      'the final totals survive the reset',
      resetRoom.players['p1'].score === finalP1 &&
        resetRoom.players['p2'].score === finalP2,
    );
    check(
      'readiness is cleared for everyone',
      resetRoom.players['p1'].isReady === false &&
        resetRoom.players['p2'].isReady === false,
    );

    // --- Rematch starts from zero ----------------------------------
    p1.send({ type: 'TOGGLE_READY' });
    p2.send({ type: 'TOGGLE_READY' });

    await p2.waitForAfter(
      resetSentAt,
      (m) =>
        isChanged(m) &&
        m.state.players['p1']?.isReady === true &&
        m.state.players['p2']?.isReady === true,
      'both players ready again',
    );

    const rematchSentAt = Date.now();
    p1.send({ type: 'START_GAME', config: { roundCount: 1 } });

    const rematchStart = await p2.waitForNth('ROUND_STARTED', 4, 'rematch started');

    check(
      'the host can start a fresh game after the reset',
      rematchStart.message.roundIndex === 0 &&
        typeof rematchStart.message.challengeId === 'string' &&
        rematchStart.message.challengeId.length > 0,
    );

    const rematchState = await p2.waitForAfter(
      rematchSentAt,
      (m) => isChanged(m) && m.state.phase === 'ROUND_ACTIVE',
      'rematch round active',
    );

    check(
      'a rematch starts from zero, not from the previous totals',
      rematchState.message.state.players['p1'].score === 0 &&
        rematchState.message.state.players['p2'].score === 0,
    );

    console.log('\nRESULT: all smoke assertions passed');
  } finally {
    p1.close();
    p2.close();
  }
}

main().then(
  () => {
    setTimeout(() => process.exit(0), 100);
  },
  (error) => {
    console.error(
      `\nRESULT: FAILED — ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  },
);
