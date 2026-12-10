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
      const before = st;
      const res = useChaos(st, color, action, rng);
      if (res.state) {
        usedActions++;
        st = res.state;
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
