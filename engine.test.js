import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyMove, armyCost, defaultLayout, findLegalMove, hasDid, inCheck, initialState,
  legalMoves, validateArmy, validateLayout,
} from './engine.js';

test('DID costs 3, fits the pawn row or back rank, and never promotes', () => {
  const army = [...Array(8).fill('p'), 'q', 'd'];
  const layout = defaultLayout('w', army);

  assert.equal(armyCost(['d']), 3);
  assert.equal(validateArmy(army), null);
  assert.equal(validateLayout('w', army, layout), null);
  assert.ok(layout.find(([sq, type]) => type === 'd')[0] >= 56);

  let state = initialState({ w: [[60, 'k'], [56, 'd']], b: [[4, 'k']] });
  assert.ok(legalMoves(state).some((move) => move.from === 56 && move.to === 48));
  assert.ok(!legalMoves(state).some((move) => move.from === 56 && move.to === 40));

  state = initialState({ w: [[60, 'k'], [8, 'd']], b: [[4, 'k']] });
  assert.ok(legalMoves(state).some((move) => move.from === 8 && move.to === 0 && !move.promo));
});

test('JUMP only targets enemy Pawns and each Pawn recharges independently', () => {
  let state = initialState({
    w: [[60, 'k'], [52, 'p'], [53, 'p'], [48, 'd']],
    b: [[4, 'k'], [8, 'p'], [9, 'r']],
  });
  const firstPawnId = state.board[52].id;

  assert.equal(state.board[52].hp, 2);
  assert.equal(state.board[48].hp, 3);
  assert.equal(findLegalMove(state, 52, 8, undefined, false, false, false), null);
  assert.equal(findLegalMove(state, 52, 4, undefined, false, false, true), null);
  assert.equal(findLegalMove(state, 52, 9, undefined, false, false, true), null);
  assert.equal(findLegalMove(state, 52, 53, undefined, false, false, true), null);

  state = applyMove(state, findLegalMove(state, 52, 8, undefined, false, false, true));
  assert.equal(state.board[52].id, firstPawnId);
  assert.equal(state.board[8].hp, 1);
  assert.equal(state.board[52].jumpReadyAt, 3);

  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.ok(!legalMoves(state).some((move) => move.from === 52 && move.jump));
  assert.ok(legalMoves(state).some((move) => move.from === 53 && move.jump));
  state = applyMove(state, findLegalMove(state, 53, 45));
  state = applyMove(state, findLegalMove(state, 5, 4));
  assert.ok(!legalMoves(state).some((move) => move.from === 52 && move.jump));
  assert.ok(legalMoves(state).some((move) => move.from === 45 && move.jump));
  state = applyMove(state, findLegalMove(state, 45, 37));
  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.ok(legalMoves(state).some((move) => move.from === 52 && move.to === 8 && move.jump));
  assert.ok(legalMoves(state).some((move) => move.from === 37 && move.to === 8 && move.jump));
  state = applyMove(state, findLegalMove(state, 37, 8, undefined, false, false, true));
  assert.equal(state.board[8], null);
  assert.equal(state.board[52].id, firstPawnId);
});

test('losing one DID preserves JUMP; losing the last removes it', () => {
  let state = initialState({
    w: [[60, 'k'], [52, 'p'], [24, 'd'], [25, 'd']],
    b: [[4, 'k'], [8, 'a'], [9, 'a'], [10, 'p']],
  });
  state.turn = 'b';
  state.board[24].hp = 1;
  state = applyMove(state, findLegalMove(state, 8, 24));

  assert.equal(state.board[24], null);
  assert.ok(hasDid(state.board, 'w'));
  assert.ok(legalMoves(state).some((move) => move.from === 52 && move.jump));

  state.turn = 'b';
  state.board[25].hp = 1;
  state = applyMove(state, findLegalMove(state, 9, 25));
  assert.equal(state.board[25], null);
  assert.ok(!hasDid(state.board, 'w'));
  assert.ok(!legalMoves(state).some((move) => move.from === 52 && move.jump));
});

test('JUMP cooldown only locks the attacking team', () => {
  let state = initialState({
    w: [[60, 'k'], [48, 'd'], [52, 'p']],
    b: [[4, 'k'], [15, 'd'], [11, 'p'], [8, 'p']],
  });
  state = applyMove(state, findLegalMove(state, 52, 8, undefined, false, false, true));
  assert.ok(findLegalMove(state, 11, 52, undefined, false, false, true));
  assert.equal(state.board[52].jumpReadyAt, 3);
  assert.equal(state.board[11].jumpReadyAt, undefined);
});

test('two Pawns retain separate JUMP cooldowns after moving', () => {
  let state = initialState({
    w: [[60, 'k'], [48, 'd'], [52, 'p'], [53, 'p']],
    b: [[4, 'k'], [8, 'p'], [9, 'p']],
  });
  state = applyMove(state, findLegalMove(state, 52, 8, undefined, false, false, true));
  state = applyMove(state, findLegalMove(state, 4, 5));
  state = applyMove(state, findLegalMove(state, 53, 9, undefined, false, false, true));
  state = applyMove(state, findLegalMove(state, 5, 4));
  state = applyMove(state, findLegalMove(state, 52, 44));
  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.ok(findLegalMove(state, 44, 8, undefined, false, false, true));
  assert.equal(findLegalMove(state, 53, 8, undefined, false, false, true), null);
});

test('Gojo recharges after using Hollow Purple', () => {
  let state = initialState({ w: [[60, 'k'], [35, 'j']], b: [[4, 'k'], [16, 'p'], [39, 'n']] });
  state = applyMove(state, findLegalMove(state, 35, 36));
  state = applyMove(state, findLegalMove(state, 16, 24));
  state = applyMove(state, findLegalMove(state, 36, 35));
  assert.equal(state.gojo.w, 2);
  state = applyMove(state, findLegalMove(state, 24, 32));
  const purple = findLegalMove(state, 35, 39, undefined, false, true);
  assert.ok(purple);
  state = applyMove(state, purple);
  assert.equal(state.gojo.w, 0);
  assert.equal(state.board[39], null);
  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.ok(!legalMoves(state).some((move) => move.from === 35 && move.hp));
  state = applyMove(state, findLegalMove(state, 35, 36));
  assert.equal(state.gojo.w, 1);
  state = applyMove(state, findLegalMove(state, 5, 4));
  state = applyMove(state, findLegalMove(state, 36, 35));
  assert.equal(state.gojo.w, 2);
});

test('Demon possesses enemies, reserves its origin, and leaves after a turn', () => {
  let state = initialState({
    w: [[60, 'k'], [48, 'm'], [49, 'p']],
    b: [[4, 'k'], [17, 'r'], [11, 'p']],
  });
  assert.equal(armyCost(['m']), 3);
  assert.equal(findLegalMove(state, 48, 4, undefined, false, false, false, true), null);
  assert.equal(findLegalMove(state, 48, 49, undefined, false, false, false, true), null);
  const possession = findLegalMove(state, 48, 17, undefined, false, false, false, true);
  assert.ok(possession);
  state = applyMove(state, possession);
  assert.equal(state.turn, 'b');
  assert.equal(state.board[48].t, 'x');
  assert.equal(state.board[17].c, 'w');
  assert.equal(state.board[17].t, 'r');
  assert.ok(state.board[17].demon);
  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.ok(findLegalMove(state, 17, 16), 'possessed rook moves like a rook');
  assert.equal(findLegalMove(state, 17, 10), null, 'possessed rook cannot move diagonally like a pawn');
  assert.equal(findLegalMove(state, 49, 48), null, 'reserved shadow cannot be occupied');
  state = applyMove(state, findLegalMove(state, 17, 16));
  state = applyMove(state, findLegalMove(state, 5, 4));
  const leave = findLegalMove(state, 16, 48, undefined, false, false, false, false, true);
  assert.ok(leave);
  state = applyMove(state, leave);
  assert.equal(state.board[48].t, 'm');
  assert.equal(state.board[16].c, 'b');
  assert.equal(state.board[16].demon, undefined);
  assert.equal(state.turn, 'b');
});

test('destroying a possessed piece also destroys Demon and removes its shadow', () => {
  let state = initialState({
    w: [[60, 'k'], [48, 'm']],
    b: [[4, 'k'], [17, 'r'], [1, 'a']],
  });
  state = applyMove(state, findLegalMove(state, 48, 17, undefined, false, false, false, true));
  state.board[17] = { ...state.board[17], hp: 1 };
  const shot = findLegalMove(state, 1, 17);
  assert.ok(shot?.shot);
  state = applyMove(state, shot);
  assert.equal(state.board[17], null);
  assert.equal(state.board[48], null);
});

test('switching possession restores the old host and does not copy DID passive', () => {
  let state = initialState({
    w: [[60, 'k'], [48, 'm'], [52, 'p']],
    b: [[4, 'k'], [10, 'd'], [11, 'p']],
  });
  state = applyMove(state, findLegalMove(state, 48, 10, undefined, false, false, false, true));
  assert.equal(hasDid(state.board, 'w'), false);
  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.ok(!legalMoves(state).some((move) => move.jump));
  const switchHost = findLegalMove(state, 10, 11, undefined, false, false, false, true);
  assert.ok(switchHost);
  state = applyMove(state, switchHost);
  assert.equal(state.board[10].c, 'b');
  assert.equal(state.board[10].demon, undefined);
  assert.equal(state.board[11].c, 'w');
  assert.ok(state.board[11].demon);
  assert.equal(state.board[48].t, 'x');
  assert.equal(hasDid(state.board, 'b'), true);
});

test('Demon retains a possessed Catapult shot and movement', () => {
  let state = initialState({
    w: [[60, 'k'], [48, 'm']],
    b: [[4, 'k'], [17, 'a'], [1, 'r']],
  });
  state = applyMove(state, findLegalMove(state, 48, 17, undefined, false, false, false, true));
  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.ok(findLegalMove(state, 17, 9));
  assert.ok(findLegalMove(state, 17, 19));
  assert.equal(findLegalMove(state, 17, 10), null);
  const shot = findLegalMove(state, 17, 1);
  assert.ok(shot?.shot);
  state = applyMove(state, shot);
  assert.equal(state.board[1].hp, 2);
  assert.ok(state.board[17].demon);
});

test('possessed vessels use their normal move and attack rules', () => {
  for (const type of ['p', 'd', 'n', 'b', 'r', 'q', 'h', 'c', 'e', 'a', 'j', 't', 'u']) {
    const state = initialState({ w: [[60, 'k'], [27, type]], b: [[4, 'k'], [11, 'p']] });
    state.board[48] = { t: 'x', c: 'w', shadowId: 99 };
    state.gojo.w = 2;
    const plain = { ...state, board: state.board.slice() };
    state.board[27] = { ...state.board[27], demon: { id: 99, c: 'w', hp: 3, origin: 48, hostColor: 'b', gojo: 2 } };
    const moves = (position) => legalMoves(position)
      .filter((move) => move.from === 27 && !move.possess && !move.leave)
      .map((move) => JSON.stringify(move)).sort();
    assert.deepEqual(moves(state), moves(plain), `movement mismatch for ${type}`);
  }
  const state = initialState({ w: [[60, 'k'], [17, 'r']], b: [[1, 'k']] });
  state.board[17] = { ...state.board[17], demon: { id: 99, c: 'w', hp: 3, origin: 48, hostColor: 'b' } };
  state.board[48] = { t: 'x', c: 'w', shadowId: 99 };
  assert.equal(inCheck(state.board, 'b'), true, 'possessed rook checks along its file');
});

test('a possessed Pawn can promote and keeps Demon with the promoted vessel', () => {
  const state = initialState({ w: [[60, 'k'], [8, 'p']], b: [[7, 'k']] });
  state.board[8] = { ...state.board[8], demon: { id: 99, c: 'w', hp: 3, origin: 48, hostColor: 'b' } };
  state.board[48] = { t: 'x', c: 'w', shadowId: 99 };
  const move = findLegalMove(state, 8, 0, 'n');
  assert.ok(move);
  const next = applyMove(state, move);
  assert.equal(next.board[0].t, 'n');
  assert.equal(next.board[0].demon.id, 99);
});

test('a possessed non-Pawn moving two squares does not create en passant', () => {
  const state = initialState({ w: [[60, 'k'], [27, 'r']], b: [[4, 'k']] });
  state.board[27] = { ...state.board[27], demon: { id: 99, c: 'w', hp: 3, origin: 48, hostColor: 'b' } };
  state.board[48] = { t: 'x', c: 'w', shadowId: 99 };
  const move = findLegalMove(state, 27, 43);
  assert.ok(move);
  assert.equal(applyMove(state, move).ep, null);
});

test('Demon charges and resets a possessed Gojo technique independently', () => {
  let state = initialState({
    w: [[60, 'k'], [48, 'm']],
    b: [[4, 'k'], [18, 'j'], [16, 'n']],
  });
  state = applyMove(state, findLegalMove(state, 48, 18, undefined, false, false, false, true));
  state = applyMove(state, findLegalMove(state, 4, 5));
  state = applyMove(state, findLegalMove(state, 18, 10));
  state = applyMove(state, findLegalMove(state, 5, 4));
  state = applyMove(state, findLegalMove(state, 10, 2));
  assert.equal(state.board[2].demon.gojo, 2);
  state = applyMove(state, findLegalMove(state, 4, 5));
  const purple = findLegalMove(state, 2, 16, undefined, false, true);
  assert.ok(purple);
  state = applyMove(state, purple);
  assert.equal(state.board[16], null);
  assert.equal(state.board[2].demon.gojo, 0);
});

test('Hulk evolves after allied deaths and occupies four distinct squares', () => {
  let state = initialState({
    w: [[60, 'k'], [27, 'u'], [48, 'p'], [49, 'p'], [50, 'p'], [51, 'p']],
    b: [[4, 'k'], [40, 'r'], [41, 'r'], [42, 'r'], [43, 'r']],
  });
  assert.equal(armyCost(['u']), 4);
  for (let i = 0; i < 4; i++) {
    state.turn = 'b';
    const move = findLegalMove(state, 40 + i, 48 + i);
    assert.ok(move);
    state = applyMove(state, move);
    const hulk = state.board.find((piece) => piece?.t === 'u');
    assert.equal(hulk.losses, i + 1);
    assert.equal(hulk.form, i < 1 ? 0 : i < 3 ? 1 : 2);
  }
  const hulk = state.board.find((piece) => piece?.t === 'u');
  assert.equal(state.board.filter((piece) => piece?.id === hulk.id).length, 4);
});

test('final Hulk jumps independently of Pawn JUMP and respects board edges', () => {
  const state = initialState({
    w: [[60, 'k'], [26, 'u']],
    b: [[4, 'k'], [30, 'r'], [24, 'n']],
  });
  const hulk = { ...state.board[26], form: 2, losses: 4 };
  state.board[26] = hulk;
  for (const sq of [27, 34, 35]) state.board[sq] = { t: 'v', c: 'w', id: hulk.id, anchor: 26 };
  assert.equal(findLegalMove(state, 26, 30, undefined, false, false, true), null);
  const jump = findLegalMove(state, 26, 30, undefined, false, false, false, false, false, 'jump');
  assert.ok(jump);
  const next = applyMove(state, jump);
  assert.ok(next.last.effects.some((effect) => effect.type === 'hulkJump'));
  assert.ok(next.last.effects.some((effect) => effect.type === 'push' && effect.from === 30 && effect.to === 31));
  assert.equal(next.board[31]?.hp, 1, 'jump target is not damaged twice by the same action');
  assert.equal(next.board.filter((piece) => piece?.id === hulk.id).length, 4);
  const edge = initialState({ w: [[60, 'k'], [26, 'u']], b: [[4, 'k'], [31, 'r']] });
  edge.board[26] = { ...edge.board[26], form: 2, losses: 4 };
  for (const sq of [27, 34, 35]) edge.board[sq] = { t: 'v', c: 'w', id: edge.board[26].id, anchor: 26 };
  assert.equal(findLegalMove(edge, 26, 31, undefined, false, false, false, false, false, 'jump'), null);
  edge.board[31] = { ...edge.board[31], t: 'p', hp: 2 };
  assert.equal(findLegalMove(edge, 26, 31, undefined, false, false, false, false, false, 'jump'), null);
});

test('Hulk smash destroys its target and damages and pushes pieces on both sides', () => {
  const state = initialState({
    w: [[60, 'k'], [26, 'u'], [25, 'r']],
    b: [[4, 'k'], [28, 'r'], [29, 'n']],
  });
  const hulk = { ...state.board[26], form: 2, losses: 4 };
  state.board[26] = hulk;
  for (const sq of [27, 34, 35]) state.board[sq] = { t: 'v', c: 'w', id: hulk.id, anchor: 26 };
  const smash = findLegalMove(state, 26, 29, undefined, false, false, false, false, false, 'smash');
  assert.ok(smash);
  const next = applyMove(state, smash);
  assert.equal(next.board[29], null);
  assert.equal(next.board[24]?.hp, 1);
  assert.equal(next.board[30]?.hp, 1);
  assert.ok(next.last.effects.some((effect) => effect.type === 'smash'));
  assert.equal(next.last.effects.filter((effect) => effect.type === 'damage').length, 2);
});

test('Hulk damages only the four squares directly beside its two sides', () => {
  const state = initialState({
    w: [[63, 'k'], [26, 'u'], [33, 'r'], [41, 'r'], [51, 'r']],
    b: [[0, 'k'], [36, 'r'], [44, 'r'], [50, 'r'], [49, 'q']],
  });
  const hulk = { ...state.board[26], form: 2, losses: 4 };
  state.board[26] = hulk;
  for (const sq of [27, 34, 35]) state.board[sq] = { t: 'v', c: 'w', id: hulk.id, anchor: 26 };
  state.halfmove = 99;
  const move = findLegalMove(state, 26, 34);
  assert.ok(move);
  const next = applyMove(state, move);
  for (const sq of [33, 36, 41, 44]) assert.equal(next.board[sq].hp, 1);
  for (const sq of [49, 50, 51]) assert.equal(next.board[sq].hp, 3);
  assert.equal(next.last.effects.filter((effect) => effect.type === 'damage').length, 4);
  assert.equal(next.halfmove, 0);
});

test('a blocked side piece takes damage only once during Hulk smash', () => {
  const state = initialState({
    w: [[60, 'k'], [26, 'u'], [25, 'r'], [24, 'n']],
    b: [[4, 'k'], [29, 'n']],
  });
  const hulk = { ...state.board[26], form: 2, losses: 4 };
  state.board[26] = hulk;
  for (const sq of [27, 34, 35]) state.board[sq] = { t: 'v', c: 'w', id: hulk.id, anchor: 26 };
  const smash = findLegalMove(state, 26, 29, undefined, false, false, false, false, false, 'smash');
  assert.ok(smash);
  const next = applyMove(state, smash);
  assert.equal(next.board[25]?.hp, 1);
  assert.equal(next.board[24]?.hp, 3);
});

test('Hulk retries a blocked evolution when space becomes available', () => {
  let state = initialState({ w: [[60, 'k'], [0, 'u'], [48, 'p']], b: [[4, 'k']] });
  state.board[0] = { ...state.board[0], form: 1, losses: 4 };
  state.board[9] = { t: 'x', c: 'b', shadowId: 99 };
  state = applyMove(state, findLegalMove(state, 48, 40));
  assert.equal(state.board[0].form, 1);
  state.board[9] = null;
  state = applyMove(state, findLegalMove(state, 4, 5));
  assert.equal(state.board[0].form, 2);
  assert.equal(state.board.filter((piece) => piece?.id === state.board[0].id).length, 4);
});

test('a King pushed by Hulk receives a two-action turn including a King move', () => {
  let state = initialState({
    w: [[60, 'k'], [26, 'u']],
    b: [[33, 'k'], [7, 'n'], [41, 'p']],
  });
  const hulk = { ...state.board[26], form: 2, losses: 4 };
  state.board[26] = hulk;
  for (const sq of [27, 34, 35]) state.board[sq] = { t: 'v', c: 'w', id: hulk.id, anchor: 26 };
  const move = findLegalMove(state, 26, 34);
  assert.ok(move);
  state = applyMove(state, move);
  assert.equal(state.board[41], null, 'side Pawn is destroyed by 2 damage');
  assert.equal(state.board[32]?.t, 'k');
  assert.equal(state.board[32]?.hp, 3);
  assert.deepEqual(state.bonusTurn, { remaining: 2, requireKing: true });
  const otherMove = legalMoves(state).find((candidate) => state.board[candidate.from].t === 'n');
  assert.ok(otherMove);
  state = applyMove(state, otherMove);
  assert.equal(state.turn, 'b');
  assert.deepEqual(state.bonusTurn, { remaining: 1, requireKing: true });
  assert.ok(legalMoves(state).every((candidate) => state.board[candidate.from].t === 'k'));
  state = applyMove(state, legalMoves(state)[0]);
  assert.equal(state.turn, 'w');
  assert.equal(state.bonusTurn, null);
});

test('Demon can possess a final Hulk without splitting its footprint', () => {
  let state = initialState({ w: [[60, 'k'], [48, 'm']], b: [[4, 'k'], [26, 'u']] });
  const hulk = { ...state.board[26], form: 2, losses: 4 };
  state.board[26] = hulk;
  for (const sq of [27, 34, 35]) state.board[sq] = { t: 'v', c: 'b', id: hulk.id, anchor: 26 };
  const possess = findLegalMove(state, 48, 26, undefined, false, false, false, true);
  assert.ok(possess);
  state = applyMove(state, possess);
  assert.equal(state.board.filter((piece) => piece?.id === hulk.id && piece.c === 'w').length, 4);
  assert.equal(state.board[48].t, 'x');
  assert.ok(state.board[26].demon);
});

test('ordinary captures of any Hulk body square remove its whole footprint', () => {
  const state = initialState({ w: [[60, 'k'], [43, 'r']], b: [[4, 'k'], [26, 'u']] });
  const hulk = { ...state.board[26], form: 2, losses: 4 };
  state.board[26] = hulk;
  for (const sq of [27, 34, 35]) state.board[sq] = { t: 'v', c: 'b', id: hulk.id, anchor: 26 };
  const capture = findLegalMove(state, 43, 35);
  assert.ok(capture);
  const next = applyMove(state, capture);
  assert.equal(next.board[35].t, 'r');
  assert.equal(next.board.filter((piece) => piece?.id === hulk.id).length, 0);
});

test('Catapult shots damage but cannot hit a King; ordinary captures remain instant', () => {
  let state = initialState({
    w: [[60, 'k'], [52, 'p'], [24, 'd']],
    b: [[4, 'k'], [8, 'a']],
  });
  state.turn = 'b';
  state = applyMove(state, findLegalMove(state, 8, 24));
  assert.equal(state.board[24].hp, 2);

  const kingTarget = initialState({ w: [[24, 'k']], b: [[4, 'k'], [8, 'a']] });
  kingTarget.turn = 'b';
  assert.equal(findLegalMove(kingTarget, 8, 24), null);
  assert.equal(inCheck(kingTarget.board, 'w'), false);

  const kingCapture = initialState({ w: [[60, 'k'], [0, 'r']], b: [[4, 'k']] });
  assert.equal(findLegalMove(kingCapture, 0, 4), null);

  const capture = initialState({ w: [[60, 'k'], [0, 'r']], b: [[4, 'k'], [8, 'n']] });
  const captureMove = findLegalMove(capture, 0, 8);
  assert.ok(captureMove);
  const capturedState = applyMove(capture, captureMove);
  assert.equal(capturedState.board[8].hp, 3);
  assert.equal(capturedState.board[0], null);
});

test('classic chess opening move counts remain unchanged', () => {
  const army = [...Array(8).fill('p'), 'n', 'n', 'b', 'b', 'r', 'r', 'q'];
  const state = initialState({ w: defaultLayout('w', army), b: defaultLayout('b', army) });
  const perft = (position, depth) => depth === 0 ? 1
    : legalMoves(position).reduce((sum, move) => sum + perft(applyMove(position, move), depth - 1), 0);

  assert.equal(perft(state, 1), 20);
  assert.equal(perft(state, 2), 400);
  assert.equal(perft(state, 3), 8902);
});
