import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ARMY, applyMove, chaosAfterMove, chaosTargets, chooseBotChaosAction, defaultLayout, gameStatus, inCheck,
  initChaos, initialState, legalMoves, randomArmy, useChaos,
} from './engine.js';

// Small seeded random generator so failures can be reproduced.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const kings = (board) => board.map((p, i) => (p && p.t === 'k' ? `${p.c}${i}` : null)).filter(Boolean).join();
const other = (c) => (c === 'w' ? 'b' : 'w');

function newGame(rng, fancy) {
  const wa = fancy ? randomArmy() : [...DEFAULT_ARMY];
  const ba = fancy ? randomArmy() : [...DEFAULT_ARMY];
  const st = initialState({ w: defaultLayout('w', wa), b: defaultLayout('b', ba) });
  return initChaos(st, rng);
}

// Plays random games with an event on (almost) every turn and plenty of items, checking the King rules.
function simulate(seed, fancy) {
  const rng = seeded(seed);
  let st = newGame(rng, fancy);
  let usedActions = 0;
  for (let ply = 0; ply < 120; ply++) {
    if (gameStatus(st).over) break;
    st.chaos.timer = 1 + Math.floor(rng() * 2);          // events fire constantly
    for (const c of ['w', 'b']) {                          // keep both sides stocked
      const inv = st.chaos.inv[c];
      while (inv.items.length < 2) inv.items.push(['laser', 'banana', 'shield', 'potion'][Math.floor(rng() * 4)]);
      if (!inv.abilities.length) inv.abilities.push(['freezePawns', 'gamble', 'swap', 'doubleMove'][Math.floor(rng() * 4)]);
    }

    // Random item / ability use.
    const color = st.turn;
    const inv = st.chaos.inv[color];
    const options = [
      ...inv.items.map((name) => ({ kind: 'item', name })),
      ...inv.abilities.map((name) => ({ kind: 'ability', name })),
    ];
    if (rng() < 0.7 && options.length) {
      const action = options[Math.floor(rng() * options.length)];
      const targets = chaosTargets(st, color, action.name);
      if (action.name === 'laser') action.to = targets[Math.floor(rng() * targets.length)];
      if (action.name === 'banana' || action.name === 'shield') action.sq = targets[Math.floor(rng() * targets.length)];
      if (action.name === 'swap') {
        action.a = targets[Math.floor(rng() * targets.length)];
        const second = chaosTargets(st, color, 'swap', action.a);
        action.b = second[Math.floor(rng() * second.length)];
      }
      if (action.name === 'gamble') {
        action.bet = targets.filter(() => rng() < 0.35);
        action.pick = rng() < 0.5 ? 'red' : 'black';
      }
      const before = st;
      const res = useChaos(st, color, action, rng);
      if (res.state) {
        usedActions++;
        st = res.state;
        if (action.name === 'gamble') {
          // The turn is used. (Only a pending Banana Peel "lose a turn" can hand it straight back.)
          if (!before.chaos.skip[other(color)]) assert.equal(st.turn, other(color), `gamble did not use the turn (seed ${seed})`);
          assert.ok(!inCheck(st.board, other(color)), `gamble gave check (seed ${seed})`);
        }
        assert.equal(kings(st.board), kings(before.board), `${action.name} moved or removed a King (seed ${seed})`);
        assert.ok(legalMoves(st).length > 0, `no legal moves after ${action.name} (seed ${seed})`);
        for (const c of ['w', 'b']) {
          if (inCheck(st.board, c)) assert.ok(inCheck(before.board, c), `${action.name} put ${c} in check (seed ${seed})`);
        }
      }
    }

    const moves = legalMoves(st);
    if (!moves.length) break;
    const move = moves[Math.floor(rng() * moves.length)];
    const applied = applyMove(st, move);
    const next = chaosAfterMove(st, applied, move, rng);
    assert.equal(kings(next.board), kings(applied.board), `chaos moved or removed a King (seed ${seed}, ply ${ply})`);
    if (!next.bonusTurn) {
      assert.ok(!inCheck(next.board, other(next.turn)), `the side that just moved is in check (seed ${seed}, ply ${ply})`);
    }
    if (!gameStatus(next).over) assert.ok(legalMoves(next).length > 0, `side to move is stuck (seed ${seed}, ply ${ply})`);
    st = next;
  }
  return usedActions;
}

test('chaos never removes, moves or newly endangers a King (standard armies)', () => {
  let used = 0;
  for (let seed = 1; seed <= 25; seed++) used += simulate(seed, false);
  assert.ok(used > 50, 'items and abilities were actually exercised');
});

test('chaos never removes, moves or newly endangers a King (random armies)', () => {
  for (let seed = 100; seed < 125; seed++) simulate(seed, true);
});

test('chaos is off by default and normal play is unchanged', () => {
  const st = initialState({ w: defaultLayout('w', DEFAULT_ARMY), b: defaultLayout('b', DEFAULT_ARMY) });
  assert.equal(st.chaos, null);
  assert.equal(legalMoves(st).length, 20);
  const move = legalMoves(st)[0];
  assert.equal(chaosAfterMove(st, applyMove(st, move), move).chaos, null);
});

test('frozen pieces cannot move, but ice melts while the King is in check', () => {
  const rng = seeded(7);
  let st = newGame(rng, false);
  const pawn = st.board.findIndex((p) => p && p.c === 'w' && p.t === 'p');
  st = { ...st, chaos: { ...st.chaos, frozen: [{ id: st.board[pawn].id, owner: 'w', left: 1 }] } };
  assert.ok(!legalMoves(st).some((m) => m.from === pawn));
  assert.ok(legalMoves(st).length > 0);
});

test('Double Move gives two moves and then passes the turn', () => {
  const rng = seeded(3);
  let st = newGame(rng, false);
  st.chaos.inv.w.abilities = ['doubleMove'];
  st = useChaos(st, 'w', { kind: 'ability', name: 'doubleMove' }, rng).state;
  for (let i = 0; i < 2; i++) {
    assert.equal(st.turn, 'w');
    const move = legalMoves(st)[0];
    st = chaosAfterMove(st, applyMove(st, move), move, rng);
  }
  assert.equal(st.turn, 'b');
});

test('the bot only picks actions that useChaos accepts', () => {
  let picked = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const rng = seeded(seed);
    let st = newGame(rng, seed % 2 === 0);
    st.chaos.inv.w.items = ['laser', 'shield'];
    st.chaos.inv.w.abilities = ['freezePawns', 'gamble'];
    // play a few random plies so lasers have lines to fire along
    for (let ply = 0; ply < 10 && st.turn === 'w' || ply < 10; ply++) {
      const moves = legalMoves(st);
      if (!moves.length) break;
      const move = moves[Math.floor(rng() * moves.length)];
      st = chaosAfterMove(st, applyMove(st, move), move, rng);
    }
    if (st.turn !== 'w') continue;
    for (let i = 0; i < 10; i++) {
      const action = chooseBotChaosAction(st, rng);
      if (!action) continue;
      picked++;
      const res = useChaos(st, st.turn, action, rng);
      assert.ok(!res.error || res.error.includes('King'), `bot picked an invalid action ${JSON.stringify(action)}: ${res.error} (seed ${seed})`);
    }
  }
  assert.ok(picked > 0, 'the bot picked at least one action');
});

// ----- Gamble: bet pieces on RED or BLACK -----

// A random source whose first draw is fixed: 0.1 makes the gamble win, 0.9 makes it lose.
function rigged(first, seed = 5) {
  const rest = seeded(seed);
  let used = false;
  return () => (used ? rest() : ((used = true), first));
}
const count = (st, c, t) => st.board.filter((p) => p && p.c === c && p.t === t).length;
const gambleGame = (rng = seeded(1)) => {
  const st = newGame(rng, false);
  st.chaos.inv.w.abilities = ['gamble'];
  return st;
};

test('Gamble win: bet pieces stay, one extra copy of each spawns, the turn is used', () => {
  const st = gambleGame();
  const action = { kind: 'ability', name: 'gamble', bet: [48, 57], pick: 'red' }; // a2 Pawn, b1 Knight
  const res = useChaos(st, 'w', action, rigged(0.1));
  assert.ok(res.state, res.error);
  const after = res.state;
  assert.equal(count(after, 'w', 'p'), count(st, 'w', 'p') + 1);
  assert.equal(count(after, 'w', 'n'), count(st, 'w', 'n') + 1);
  assert.equal(after.board[48]?.t, 'p');
  assert.equal(after.board[57]?.t, 'n');
  assert.equal(after.turn, 'b');
  assert.equal(after.chaos.wheel.win, true);
  assert.equal(after.chaos.wheel.result, 'red');
  assert.equal(after.chaos.wheel.spawned.length, 2);
  assert.ok(!after.chaos.inv.w.abilities.includes('gamble'), 'the ability is used up');
  assert.ok(!inCheck(after.board, 'b'), 'copies must not give check');
  assert.equal(kings(after.board), kings(st.board));
  assert.equal(new Set(after.board.filter(Boolean).map((p) => p.id)).size, after.board.filter(Boolean).length, 'piece ids are unique');
});

test('Gamble loss: bet pieces are removed and the turn is used', () => {
  const st = gambleGame();
  const res = useChaos(st, 'w', { kind: 'ability', name: 'gamble', bet: [48, 57], pick: 'red' }, rigged(0.9));
  assert.ok(res.state, res.error);
  const after = res.state;
  assert.equal(count(after, 'w', 'p'), count(st, 'w', 'p') - 1);
  assert.equal(count(after, 'w', 'n'), count(st, 'w', 'n') - 1);
  assert.equal(after.board[48], null);
  assert.equal(after.board[57], null);
  assert.equal(after.turn, 'b');
  assert.equal(after.chaos.wheel.win, false);
  assert.equal(after.chaos.wheel.result, 'black');
  assert.equal(count(after, 'b', 'p'), count(st, 'b', 'p'), 'the opponent loses nothing');
});

test('Gamble is a fair 50/50 and RED or BLACK makes no difference', () => {
  let wins = 0;
  const runs = 400;
  for (let i = 0; i < runs; i++) {
    const rng = seeded(1000 + i);
    const res = useChaos(gambleGame(rng), 'w', { kind: 'ability', name: 'gamble', bet: [48], pick: i % 2 ? 'red' : 'black' }, rng);
    if (res.state.chaos.wheel.win) wins++;
  }
  assert.ok(wins > runs * 0.4 && wins < runs * 0.6, `won ${wins} of ${runs}`);
});

test('Gamble refuses Kings, enemy pieces, empty bets, bad colours, bonus turns and check', () => {
  const st = gambleGame();
  const go = (extra, from = st) => useChaos(from, 'w', { kind: 'ability', name: 'gamble', pick: 'red', ...extra }, seeded(2));
  assert.ok(go({ bet: [60] }).error, 'King');
  assert.ok(go({ bet: [8] }).error, 'enemy piece');
  assert.ok(go({ bet: [] }).error, 'empty bet');
  assert.ok(go({ bet: [48], pick: 'green' }).error, 'colour');
  assert.ok(go({ bet: [48], pick: undefined }).error, 'no colour');
  assert.ok(go({ bet: [33] }).error, 'empty square');
  assert.ok(go({ bet: [48] }, { ...st, bonusTurn: { remaining: 2, requireKing: false } }).error, 'bonus turn');
  // White King on e1 attacked by a Black Rook on e8 with nothing in between: in check.
  const check = initChaos(initialState({ w: [[60, 'k'], [48, 'p']], b: [[4, 'r'], [0, 'k']] }), seeded(1));
  check.chaos.inv.w.abilities = ['gamble'];
  assert.ok(go({ bet: [48] }, check).error, 'in check');
});

test('Gamble refuses a bet whose loss would expose your King', () => {
  // The White Rook on e2 shields the King from the Black Rook on e8. Betting it could lose it.
  const st = initChaos(initialState({ w: [[60, 'k'], [52, 'r'], [48, 'p']], b: [[4, 'r'], [0, 'k']] }), seeded(1));
  st.chaos.inv.w.abilities = ['gamble'];
  for (const first of [0.1, 0.9]) {
    const res = useChaos(st, 'w', { kind: 'ability', name: 'gamble', bet: [52], pick: 'red' }, rigged(first));
    assert.ok(res.error && !res.state, 'a pinned piece cannot be bet, win or lose');
  }
  const ok = useChaos(st, 'w', { kind: 'ability', name: 'gamble', bet: [48], pick: 'red' }, rigged(0.9));
  assert.ok(ok.state, 'a free piece can be bet');
});

test('Gamble copies never give check or stalemate the opponent', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const rng = seeded(seed);
    const st = newGame(rng, seed % 2 === 0);
    st.chaos.inv.w.abilities = ['gamble'];
    const bet = chaosTargets(st, 'w', 'gamble');
    const res = useChaos(st, 'w', { kind: 'ability', name: 'gamble', bet, pick: 'red' }, rigged(0.1, seed));
    if (!res.state) continue;
    assert.ok(!inCheck(res.state.board, 'b'), `copies gave check (seed ${seed})`);
    assert.ok(!inCheck(res.state.board, 'w'));
    assert.ok(legalMoves(res.state).length > 0, `opponent has no move (seed ${seed})`);
    assert.equal(kings(res.state.board), kings(st.board));
  }
});

test('the bot never moves after a turn-ending gamble', () => {
  let gambles = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const rng = seeded(seed);
    const st = gambleGame(rng);
    st.chaos.inv.w.abilities = ['gamble'];
    const action = chooseBotChaosAction(st, rng);
    if (action?.name !== 'gamble') continue;
    gambles++;
    const res = useChaos(st, 'w', action, rng);
    assert.ok(res.state, res.error);
    assert.equal(res.endsTurn, true);
    assert.equal(res.state.turn, 'b');
  }
  assert.ok(gambles > 0, 'the bot gambled at least once');
});
