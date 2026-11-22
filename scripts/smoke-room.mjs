#!/usr/bin/env node
/**
 * Live smoke test for the room Durable Object.
 *
 * Drives two WebSocket clients through join -> ready -> start -> guesses and
 * asserts the two properties that matter most and cannot be checked by tsc:
 *
 *   1. a player receives PLAYER_LOCKED for an opponent's submission;
 *   2. a player never receives the opponent's guess coordinates, and never sees
 *      challenge ids beyond the round in progress.
 *
 * Usage: start `wrangler dev` in apps/server, then
 *   node scripts/smoke-room.mjs
 * Override the origin with SMOKE_URL if the dev server is elsewhere.
 */

import assert from 'node:assert/strict';

const BASE_URL = process.env['SMOKE_URL'] ?? 'http://127.0.0.1:8787';
const ROOM_ID = `smoke-${Date.now()}`;
const WS_URL = `${BASE_URL.replace(/^http/, 'ws')}/api/rooms/${ROOM_ID}/ws`;
const TIMEOUT_MS = 8_000;

/** Player 1's guess — the numbers that must never reach player 2. */
const P1_GUESS = { lat: 40.7128, lon: -74.006, year: 1905 };
const P2_GUESS = { lat: 51.5074, lon: -0.1278, year: 1890 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Client {
  constructor(label) {
    this.label = label;
    this.messages = [];
    this.ws = new WebSocket(WS_URL);
    this.ws.addEventListener('message', (event) => {
      this.messages.push(JSON.parse(event.data));
    });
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

  async waitFor(predicate, label) {
    const deadline = Date.now() + TIMEOUT_MS;

    while (Date.now() < deadline) {
      const match = this.messages.find(predicate);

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
const isPhase = (phase) => (message) => isChanged(message) && message.state.phase === phase;

function check(label, condition) {
  assert.ok(condition, label);
  console.log(`  PASS  ${label}`);
}

async function main() {
  console.log(`Room under test: ${ROOM_ID}`);
  console.log(`WebSocket URL:   ${WS_URL}\n`);

  const p1 = new Client('p1');
  const p2 = new Client('p2');

  try {
    await p1.open();
    await p2.open();
    console.log('both clients connected\n');

    // --- Join -------------------------------------------------------------
    p1.send({ type: 'JOIN', displayName: 'Ada', sessionId: 'p1' });
    const p1Snapshot = await p1.waitFor(isSnapshot, 'p1 ROOM_SNAPSHOT');

    check(
      'p1 is the host on first join',
      p1Snapshot.state.players['p1']?.isHost === true,
    );

    p2.send({ type: 'JOIN', displayName: 'Bea', sessionId: 'p2' });
    const p2Snapshot = await p2.waitFor(isSnapshot, 'p2 ROOM_SNAPSHOT');

    check('p2 sees two players', Object.keys(p2Snapshot.state.players).length === 2);
    check('p2 is not the host', p2Snapshot.state.players['p2']?.isHost === false);
    check(
      'seats are deterministic',
      p2Snapshot.state.players['p1']?.seat === 0 &&
        p2Snapshot.state.players['p2']?.seat === 1,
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

    // --- Start ------------------------------------------------------------
    p1.send({ type: 'START_GAME', config: { roundCount: 3 } });

    const started = await p2.waitFor(
      (m) => m.type === 'ROUND_STARTED',
      'ROUND_STARTED on p2',
    );

    check('round started at index 0', started.roundIndex === 0);
    check('ROUND_STARTED carries a deadline', typeof started.endsAt === 'number');

    const activeState = p2.latest((m) => isPhase('ROUND_ACTIVE')(m));

    check('phase is ROUND_ACTIVE', activeState !== undefined);
    check(
      'deck is truncated to the round in progress',
      Array.isArray(activeState.state.deck) && activeState.state.deck.length === 1,
    );

    // --- p2 guesses first -------------------------------------------------
    p2.send({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: P2_GUESS });

    const p2OwnState = await p2.waitFor(
      (m) => isChanged(m) && m.state.guesses['p2'] !== undefined,
      "p2's own submitted guess",
    );

    check(
      'p2 receives its own guess back',
      p2OwnState.state.guesses['p2'].lat === P2_GUESS.lat,
    );

    // --- p1 guesses: the critical assertion -------------------------------
    p1.send({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: P1_GUESS });

    const lockEvent = await p2.waitFor(
      (m) => m.type === 'PLAYER_LOCKED' && m.playerId === 'p1',
      'PLAYER_LOCKED for p1 on p2',
    );

    check('p2 receives PLAYER_LOCKED for p1', lockEvent.playerId === 'p1');

    // Give any (illegally) broadcast message time to arrive before inspecting.
    await sleep(250);

    const p2Wire = JSON.stringify(p2.messages);

    check(
      "p2's wire log contains no p1 latitude",
      !p2Wire.includes(String(P1_GUESS.lat)),
    );
    check(
      "p2's wire log contains no p1 longitude",
      !p2Wire.includes(String(P1_GUESS.lon)),
    );

    const p2Guesses = p2.messages
      .filter(isChanged)
      .map((m) => Object.keys(m.state.guesses))
      .flat();

    check(
      'p2 only ever saw its own key in guesses',
      p2Guesses.every((key) => key === 'p2'),
    );

    const p1OwnState = await p1.waitFor(
      (m) => isChanged(m) && m.state.guesses['p1'] !== undefined,
      "p1's own submitted guess",
    );

    check(
      'p1 receives its own guess back',
      p1OwnState.state.guesses['p1'].lat === P1_GUESS.lat,
    );
    check(
      "p1 does not see p2's guess either",
      p1OwnState.state.guesses['p2'] === undefined,
    );

    // --- Rejections -------------------------------------------------------
    p1.send({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: { lat: 1, lon: 1, year: 1 } });
    const duplicate = await p1.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'guess_already_locked',
      'duplicate guess rejection',
    );

    check('a second guess is rejected', duplicate.message === 'guess_already_locked');

    p1.ws.send('not json at all');
    const malformed = await p1.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'invalid_json',
      'malformed message rejection',
    );

    check('malformed JSON is rejected', malformed.message === 'invalid_json');

    // A guess aimed at a round that is not the current one is rejected before
    // it can reach the reducer.
    p2.send({ type: 'SUBMIT_GUESS', roundIndex: 7, guess: P2_GUESS });
    const stale = await p2.waitFor(
      (m) => m.type === 'ERROR' && m.message === 'stale_round',
      'stale round rejection',
    );

    check('a guess for the wrong round is rejected', stale.message === 'stale_round');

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
    console.error(`\nRESULT: FAILED — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  },
);
